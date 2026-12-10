import asyncio
import hmac
import logging
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx
from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, Field

from .auth import require_api_token
from .config import settings
from .mt5_client import (
    poll_account,
    poll_normal_demo_account,
    start_account_worker,
    stop_account_worker,
    stop_all_workers,
)
from .terminal_factory import (
    terminal_path_for_login,
)

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("pta-mt5-bridge")

_accounts: dict[str, dict[str, Any]] = {}
_account_state: dict[str, dict[str, Any]] = {}

_worker: asyncio.Task | None = None
_stop_event: asyncio.Event | None = None
_registry_lock = threading.RLock()
_next_provision_retry: dict[str, float] = {}
_normal_test_passwords: dict[str, str] = {}


class AccountRegistration(BaseModel):
    accountId: str = Field(min_length=1, max_length=100)
    login: str = Field(pattern=r"^\d{5,20}$")
    server: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=6, max_length=128)


class RegisterPayload(BaseModel):
    accounts: list[AccountRegistration] = Field(max_length=500)
    deferProvisioning: bool = False


def _set_account_state(account_id, account, connected, result=None, error=None):
    previous = _account_state.get(account_id, {})

    _account_state[account_id] = {
        "connected": connected,
        "lastSyncAt": (
            result["capturedAt"] if result else previous.get("lastSyncAt")
        ),
        "login": account.get("login"),
        "server": account.get("server"),
        "lastError": error,
    }


async def _send_snapshot(result):
    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.post(
            settings.arena_webhook_url,
            json=result,
            headers={
                "x-mt5-bridge-secret": settings.arena_webhook_secret
            },
        )
        response.raise_for_status()


async def _send_heartbeat(account_id, account, error):
    if not settings.arena_webhook_url:
        return

    heartbeat_url = (
        settings.arena_webhook_url.rsplit("/", 1)[0] + "/heartbeat"
    )

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                heartbeat_url,
                json={
                    "accountId": account_id,
                    "accountLogin": str(account.get("login")),
                    "server": account.get("server"),
                    "error": str(error)[:240],
                },
                headers={
                    "x-mt5-bridge-secret": settings.arena_webhook_secret
                },
            )
            response.raise_for_status()
    except Exception as exc:
        log.warning(
            "Heartbeat failed for account %s: %s",
            account.get("login"),
            exc,
        )


def _retry_provisioning(account_id, account, stop_event=None):
    """Try again to build the terminal of an account whose setup failed earlier.

    Returns None when the account is ready (or not due yet) and the error text
    when it is still failing.
    """
    now = time.monotonic()
    with _registry_lock:
        if (_accounts.get(account_id) is not account or account.get("terminalPath")
                or now < _next_provision_retry.get(account_id, 0)):
            return None
        _next_provision_retry[account_id] = now + settings.provision_retry_seconds

    try:
        terminal_path = terminal_path_for_login(account["login"])
        with _registry_lock:
            if _accounts.get(account_id) is not account or (stop_event and stop_event.is_set()):
                return None
            account["terminalPath"] = terminal_path
            start_account_worker(account)
            _set_account_state(account_id, account, False, error="Waiting for first successful MT5 poll")
        log.info("Account %s terminal provisioned", account.get("login"))
        return None
    except Exception as exc:
        with _registry_lock:
            if _accounts.get(account_id) is not account:
                return None
            stop_account_worker(account_id)
            account.pop("terminalPath", None)
            error = str(exc)[:300]
            _set_account_state(account_id, account, False, error=error)
        log.error("Account %s provisioning failed: %s", account.get("login"), error)
        return error


async def _poll_one_account(account_id, account, semaphore, start_delay=0.0):
    """Poll and report one account without blocking other account tasks."""
    if start_delay > 0:
        await asyncio.sleep(start_delay)

    async with semaphore:
        with _registry_lock:
            if _stop_event.is_set() or _accounts.get(account_id) is not account or not account.get("terminalPath"):
                return

        try:
            if account.get("normalSequential"):
                result = await asyncio.to_thread(poll_normal_demo_account, account)
            else:
                result = await asyncio.to_thread(poll_account, account)

            log.info(
                "Account %s trade diagnostics: closedTrades=%s, unmatched=%s, totalCloseDeals=%s",
                account.get("login"),
                len(result.get("closedTrades", [])),
                result.get("unmatchedClosedDeals90d", "N/A"),
                result.get("totalTrades90d", "N/A"),
            )

            with _registry_lock:
                if _accounts.get(account_id) is not account:
                    return
            await _send_snapshot(result)

            _set_account_state(
                account_id,
                account,
                True,
                result=result,
            )

            log.info(
                "Account %s snapshot delivered successfully",
                account.get("login"),
            )

        except Exception as exc:
            with _registry_lock:
                if _accounts.get(account_id) is not account:
                    return
            error = str(exc)[:300]

            _set_account_state(
                account_id,
                account,
                False,
                error=error,
            )

            log.warning(
                "Account %s poll failed: %s",
                account.get("login"),
                error,
            )

            await _send_heartbeat(account_id, account, error)


async def _restore_accounts():
    url = urlsplit(settings.arena_webhook_url)
    if (url.scheme != "https" or url.username or url.password or not url.hostname
            or not url.path.endswith("/api/mt5/snapshot")):
        log.error("Account restore requires the HTTPS Arena snapshot webhook URL")
        return True

    path = url.path.removesuffix("/snapshot") + "/accounts"
    endpoint = urlunsplit((url.scheme, url.netloc, path, "", ""))
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(endpoint, headers={
                "Authorization": f"Bearer {settings.api_token}",
                "X-MT5-Bridge-Secret": settings.arena_webhook_secret,
            })
            response.raise_for_status()
            payload = RegisterPayload.model_validate(response.json()).model_copy(update={"deferProvisioning": True})

        def restore_if_empty():
            with _registry_lock:
                if not _accounts:
                    register_accounts(payload)

        await asyncio.to_thread(restore_if_empty)
        return True
    except Exception:
        # Validation errors can contain request data. Keep credentials out of logs.
        log.warning("Could not restore MT5 accounts from Arena; will retry")
        return False


async def _poll_loop():
    sequential = bool(getattr(settings, "normal_demo_logins", ()))
    poll_slots = asyncio.Semaphore(1 if sequential else settings.max_concurrent_polls)
    provision_slot = asyncio.Semaphore(1)
    running: dict[str, asyncio.Task] = {}

    async def poll_or_provision(account_id, account, delay):
        if not account.get("terminalPath"):
            async with provision_slot:
                if _stop_event.is_set():
                    return
                error = await asyncio.to_thread(_retry_provisioning, account_id, account, _stop_event)
            if error:
                await _send_heartbeat(account_id, account, error)
        if account.get("terminalPath"):
            await _poll_one_account(account_id, account, poll_slots, delay)

    restore_pending = getattr(settings, "restore_accounts_on_startup", False)
    try:
        while not _stop_event.is_set():
            if restore_pending:
                with _registry_lock:
                    already_registered = bool(_accounts)
                restore_pending = not (already_registered or await _restore_accounts())
            with _registry_lock:
                accounts = list(_accounts.items())

            for account_id, task in list(running.items()):
                if task.done():
                    try:
                        await task
                    except Exception:
                        log.warning("Background poll failed for account %s", account_id)
                    running.pop(account_id)

            if settings.arena_webhook_url and settings.arena_webhook_secret:
                new_account_index = 0
                for account_id, account in accounts:
                    if account_id in running:
                        continue
                    delay = 0.0
                    if not sequential and _account_state.get(account_id, {}).get("lastSyncAt") is None:
                        delay = new_account_index * settings.init_stagger_seconds
                        new_account_index += 1
                    running[account_id] = asyncio.create_task(
                        poll_or_provision(account_id, account, delay)
                    )

            try:
                await asyncio.wait_for(_stop_event.wait(), timeout=settings.poll_interval_seconds)
            except asyncio.TimeoutError:
                pass
    finally:
        for task in running.values():
            if not task.done():
                task.cancel()
        if running:
            await asyncio.gather(*running.values(), return_exceptions=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _worker, _stop_event

    _stop_event = asyncio.Event()
    _worker = asyncio.create_task(_poll_loop())

    log.info("Prestige MT5 per-account polling service started")

    try:
        yield
    finally:
        log.info("Stopping Prestige MT5 bridge polling service")

        _stop_event.set()

        if _worker:
            try:
                await asyncio.wait_for(_worker, timeout=30)
            except asyncio.TimeoutError:
                log.error("Polling task did not stop within 30 seconds")
                _worker.cancel()

                try:
                    await _worker
                except asyncio.CancelledError:
                    pass

        stop_all_workers()


app = FastAPI(
    title="Prestige XM MT5 Multi-Account Read-Only Bridge",
    version="1.2.0",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    description=(
        "XM MT5 demo polling with isolated per-account workers. "
        "Read-only: no trade execution routes."
    ),
)


@app.get("/health", dependencies=[Depends(require_api_token)])
def health():
    with _registry_lock:
        registered = sum(bool(a.get("terminalPath")) for a in _accounts.values())
        total = len(_accounts)

    return {
        "status": "ok",
        "service": "prestige-xm-mt5-readonly-bridge",
        "registeredAccounts": registered,
        "totalAccounts": total,
        "pollIntervalSeconds": settings.poll_interval_seconds,
        "workerRunning": bool(_worker and not _worker.done()),
    }


@app.post(
    "/api/mt5/accounts/register",
    dependencies=[Depends(require_api_token)],
)
def register_accounts(payload: RegisterPayload):
    global _accounts

    if not settings.arena_webhook_url or not settings.arena_webhook_secret:
        raise HTTPException(
            status_code=503,
            detail=(
                "ARENA_WEBHOOK_URL and ARENA_WEBHOOK_SECRET "
                "must be configured on the bridge."
            ),
        )

    logins = [item.login for item in payload.accounts]
    if len(logins) != len(set(logins)):
        raise HTTPException(
            status_code=400,
            detail="Duplicate MT5 logins are not allowed in one registration.",
        )

    account_ids = [item.accountId for item in payload.accounts]
    if len(account_ids) != len(set(account_ids)):
        raise HTTPException(
            status_code=400,
            detail="Duplicate account IDs are not allowed.",
        )

    normal_login = getattr(settings, "normal_demo_login", "")
    sequential_logins = getattr(settings, "normal_demo_logins", ())
    if sequential_logins and (normal_login or len(sequential_logins) != 2 or len(set(sequential_logins)) != 2):
        raise HTTPException(status_code=503, detail="Set exactly two distinct MT5_NORMAL_DEMO_LOGINS and leave MT5_NORMAL_DEMO_LOGIN blank.")
    normal_path = None
    items = payload.accounts
    if normal_login or sequential_logins:
        path = Path(settings.mt5_path)
        if not path.is_absolute() or path.name.lower() != "terminal64.exe" or not path.is_file():
            raise HTTPException(status_code=503, detail="Set MT5_PATH to the installed normal terminal64.exe.")
        by_login = {item.login: item for item in items}
        selected_logins = sequential_logins or (normal_login,)
        if any(login not in by_login for login in selected_logins):
            raise HTTPException(status_code=422, detail="A configured normal terminal demo login is missing from Arena sync.")
        items = [by_login[login] for login in selected_logins]
        normal_path = str(path)

    new_accounts = {}
    failures = []
    provisioned = 0
    queued = 0

    with _registry_lock:
        old_accounts = dict(_accounts)
        new_ids = {item.accountId for item in items}

        for removed_id in set(old_accounts) - new_ids:
            stop_account_worker(removed_id)
            _account_state.pop(removed_id, None)
            _next_provision_retry.pop(removed_id, None)

        for item in items:
            account_id = item.accountId
            account = {
                "accountId": account_id,
                "login": item.login,
                "server": item.server,
            }
            if normal_path:
                account.update(terminalPath=normal_path, normalTerminal=True)
                if sequential_logins:
                    password = _normal_test_passwords.get(item.login, item.password)
                    if item.login in _normal_test_passwords:
                        matches = hmac.compare_digest(password.encode("utf-8"), item.password.encode("utf-8"))
                        log.info("Account %s: locally entered investor password %s Arena's saved value; using local input for this test",
                                 item.login, "matches" if matches else "differs from")
                    account.update(normalSequential=True, password=password)
                previous = old_accounts.get(account_id)
                if previous != account:
                    stop_account_worker(account_id)
                    _account_state.pop(account_id, None)
                    _set_account_state(account_id, account, False, error="Waiting for the manually signed-in demo terminal")
                new_accounts[account_id] = previous if previous == account else account
                provisioned += 1
                continue

            account["password"] = item.password
            if payload.deferProvisioning:
                previous = old_accounts.get(account_id)
                if previous and all(previous.get(key) == value for key, value in account.items()):
                    new_accounts[account_id] = previous
                    if previous.get("terminalPath"):
                        provisioned += 1
                    else:
                        queued += 1
                    continue
                stop_account_worker(account_id)
                _next_provision_retry.pop(account_id, None)
                _account_state.pop(account_id, None)
                _set_account_state(account_id, account, False, error="Terminal provisioning queued")
                new_accounts[account_id] = account
                queued += 1
                continue

            try:
                terminal_path = terminal_path_for_login(item.login)
                account["terminalPath"] = terminal_path

                start_account_worker(account)
                provisioned += 1

                _set_account_state(
                    account_id,
                    account,
                    False,
                    error="Waiting for first successful MT5 poll",
                )

            except Exception as exc:
                stop_account_worker(account_id)

                account.pop("terminalPath", None)
                error = str(exc)[:300]
                _set_account_state(
                    account_id,
                    account,
                    False,
                    error=error,
                )

                failures.append({
                    "accountId": account_id,
                    "login": item.login,
                    "error": error,
                })

                log.error(
                    "Account %s registration setup failed: %s",
                    item.login,
                    error,
                )

            new_accounts[account_id] = account

        _accounts = new_accounts

    log.info(
        "Registered %s MT5 accounts; workers ready=%s; setup failures=%s",
        len(_accounts),
        provisioned,
        len(failures),
    )

    return {
        "registered": provisioned,
        "total": len(_accounts),
        "workersReady": provisioned,
        "queued": queued,
        "failed": failures,
        "pollIntervalSeconds": settings.poll_interval_seconds,
        "mode": ("normal_terminal_sequential_demo" if sequential_logins else
                 "normal_terminal_single_demo" if normal_path else "per_account_isolated_read_only_workers"),
        "skipped": len(payload.accounts) - len(items),
    }


@app.get("/api/mt5/accounts/status", dependencies=[Depends(require_api_token)])
def accounts_status():
    with _registry_lock:
        accounts = list(_accounts.items())

        return {
            "registered": sum(bool(account.get("terminalPath")) for _, account in accounts),
            "total": len(accounts),
            "accounts": [
                {
                    "accountId": account_id,
                    "login": account["login"],
                    "server": account["server"],
                    **_account_state.get(
                        account_id,
                        {
                            "connected": False,
                            "lastSyncAt": None,
                            "lastError": "Waiting for first poll",
                        },
                    ),
                }
                for account_id, account in accounts
            ],
        }


@app.get(
    "/api/capabilities",
    dependencies=[Depends(require_api_token)],
)
def capabilities():
    sequential = bool(settings.normal_demo_logins)
    single = bool(settings.normal_demo_login) and not sequential
    return {
        "broker_scope": "XM MT5 Demo only",
        "read_only": True,
        "multi_account": not single,
        "polling": ("sequential_normal_terminal" if sequential else
                    "single_normal_terminal" if single else "bounded_parallel_per_account_workers"),
        "terminal_isolation": not (single or sequential),
        "trade_execution": False,
        "account_limit": 2 if sequential else 1 if single else 500,
    }
