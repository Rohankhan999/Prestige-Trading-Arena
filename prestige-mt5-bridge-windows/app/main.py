
import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, Field

from .auth import require_api_token
from .config import settings
from .mt5_client import poll_account, start_worker, stop_worker

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("pta-mt5-bridge")

_accounts: dict[str, dict[str, Any]] = {}
_account_state: dict[str, dict[str, Any]] = {}

_worker: asyncio.Task | None = None
_stop_event: asyncio.Event | None = None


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
        log.warning("Heartbeat failed for %s: %s", account.get("login"), exc)


async def _poll_loop():
    while not _stop_event.is_set():
        accounts = list(_accounts.items())

        if settings.arena_webhook_url and settings.arena_webhook_secret:
            for account_id, account in accounts:
                if _stop_event.is_set():
                    break

                try:
                    # MT5 operations run on the dedicated single worker thread.
                    result = await asyncio.to_thread(poll_account, account)

                    log.info(
                        "Account %s trade diagnostics: closedTrades=%s, unmatched=%s, totalCloseDeals=%s",
                        account.get("login"),
                        len(result.get("closedTrades", [])),
                        result.get("unmatchedClosedDeals90d", "N/A"),
                        result.get("totalTrades90d", "N/A"),
                    )

                    # Only mark connected after Arena accepts the snapshot.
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
    start_worker()
    _worker = asyncio.create_task(_poll_loop())

    log.info("Prestige MT5 bridge polling service started")

    try:
        yield
    finally:
        log.info("Stopping Prestige MT5 bridge polling service")

        _stop_event.set()

        if _worker:
            try:
                await asyncio.wait_for(_worker, timeout=30)
            except asyncio.TimeoutError:
                log.error(
                    "Polling task did not stop within 30 seconds"
                )
                _worker.cancel()

                try:
                    await _worker
                except asyncio.CancelledError:
                    pass

        stop_worker()


app = FastAPI(
    title="Prestige XM MT5 Multi-Account Read-Only Bridge",
    version="1.1.0",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    description=(
        "Sequential multi-account XM MT5 demo polling. "
        "Read-only: no trade execution routes."
    ),
)


@app.get("/health", dependencies=[Depends(require_api_token)])
def health():
    return {
        "status": "ok",
        "service": "prestige-xm-mt5-readonly-bridge",
        "registeredAccounts": len(_accounts),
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

    new_accounts = {}

    for item in payload.accounts:
        new_accounts[item.accountId] = {
            "accountId": item.accountId,
            "login": item.login,
            "server": item.server,
            "password": item.password,
        }

    removed_ids = set(_accounts) - set(new_accounts)

    for account_id in removed_ids:
        _account_state.pop(account_id, None)

    _accounts = new_accounts

    for account_id, account in _accounts.items():
        _account_state.setdefault(
            account_id,
            {
                "connected": False,
                "lastSyncAt": None,
                "login": account["login"],
                "server": account["server"],
                "lastError": "Waiting for first successful poll",
            },
        )

    log.info("Registered %s MT5 accounts", len(_accounts))

    return {
        "registered": len(_accounts),
        "pollIntervalSeconds": settings.poll_interval_seconds,
        "mode": "sequential_read_only_dedicated_worker",
    }


@app.get("/api/mt5/accounts/status", dependencies=[Depends(require_api_token)])
def accounts_status():
    return {
        "registered": len(_accounts),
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
            for account_id, account in _accounts.items()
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
        "polling": "sequential_dedicated_worker",
        "trade_execution": False,
        "account_limit": 500,
    }


