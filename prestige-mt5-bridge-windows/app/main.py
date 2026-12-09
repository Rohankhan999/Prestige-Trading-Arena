import asyncio
import logging
import threading
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, Field

from .auth import require_api_token
from .config import settings
from .mt5_client import (
    poll_account,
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


class AccountRegistration(BaseModel):
    accountId: str = Field(min_length=1, max_length=100)
    login: str = Field(pattern=r"^\d{5,20}$")
    server: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=6, max_length=128)


class RegisterPayload(BaseModel):
    accounts: list[AccountRegistration] = Field(max_length=500)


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


async def _poll_one_account(account_id, account, semaphore):
    """Poll and report one account without blocking other account tasks."""
    async with semaphore:
        if _stop_event.is_set() or not account.get("terminalPath"):
            return

        try:
            result = await asyncio.to_thread(poll_account, account)

            log.info(
                "Account %s trade diagnostics: closedTrades=%s, unmatched=%s, totalCloseDeals=%s",
                account.get("login"),
                len(result.get("closedTrades", [])),
                result.get("unmatchedClosedDeals90d", "N/A"),
                result.get("totalTrades90d", "N/A"),
            )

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


async def _poll_loop():
    # Keep laptop resource usage controlled; this can be tuned for a VPS later.
    max_concurrent_polls = 5

    while not _stop_event.is_set():
        with _registry_lock:
            accounts = list(_accounts.items())

        if settings.arena_webhook_url and settings.arena_webhook_secret:
            semaphore = asyncio.Semaphore(max_concurrent_polls)

            tasks = [
                asyncio.create_task(
                    _poll_one_account(account_id, account, semaphore)
                )
                for account_id, account in accounts
                if account.get("terminalPath")
            ]

            if tasks:
                await asyncio.gather(*tasks)

        try:
            await asyncio.wait_for(
                _stop_event.wait(),
                timeout=settings.poll_interval_seconds,
            )
        except asyncio.TimeoutError:
            pass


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
        registered = len(_accounts)

    return {
        "status": "ok",
        "service": "prestige-xm-mt5-readonly-bridge",
        "registeredAccounts": registered,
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

    new_accounts = {}
    failures = []
    provisioned = 0

    with _registry_lock:
        old_accounts = dict(_accounts)
        new_ids = set(account_ids)

        for removed_id in set(old_accounts) - new_ids:
            stop_account_worker(removed_id)
            _account_state.pop(removed_id, None)

        for item in payload.accounts:
            account_id = item.accountId
            account = {
                "accountId": account_id,
                "login": item.login,
                "server": item.server,
                "password": item.password,
            }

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
        "registered": len(_accounts),
        "workersReady": provisioned,
        "failed": failures,
        "pollIntervalSeconds": settings.poll_interval_seconds,
        "mode": "per_account_isolated_read_only_workers",
    }


@app.get("/api/mt5/accounts/status", dependencies=[Depends(require_api_token)])
def accounts_status():
    with _registry_lock:
        accounts = list(_accounts.items())

        return {
            "registered": len(accounts),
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
    return {
        "broker_scope": "XM MT5 Demo only",
        "read_only": True,
        "multi_account": True,
        "polling": "bounded_parallel_per_account_workers",
        "terminal_isolation": True,
        "trade_execution": False,
        "account_limit": 500,
    }
