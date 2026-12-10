import math
import hashlib
import multiprocessing
import queue
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from .config import settings
from .terminal_supervisor import launch_owned_terminal, stop_owned_terminal

_IPC_RETRY_DELAYS_SECONDS = (3, 5)
_INITIALIZE_ATTEMPTS = len(_IPC_RETRY_DELAYS_SECONDS) + 1


class MT5Unavailable(RuntimeError):
    pass


def _library():
    try:
        import MetaTrader5 as mt5
    except ImportError as exc:
        raise MT5Unavailable(
            "MetaTrader5 Python package is unavailable."
        ) from exc
    return mt5


def _last_error(mt5) -> str:
    try:
        return str(mt5.last_error())
    except Exception:
        return "Unknown MetaTrader5 error"


def _verify_mt5_session(account: dict[str, Any], mt5) -> None:
    """Fail closed unless the connected terminal matches the requested account."""
    info = mt5.account_info()

    if info is None:
        raise MT5Unavailable(
            f"MT5 account info unavailable: {_last_error(mt5)}"
        )

    if int(info.login) != int(account["login"]):
        raise MT5Unavailable(
            "MT5 returned a different account login; snapshot rejected"
        )

    if str(info.server).strip().lower() != str(
        account["server"]
    ).strip().lower():
        raise MT5Unavailable(
            "MT5 returned a different server; snapshot rejected"
        )

    if account.get("normalTerminal") and getattr(info, "trade_mode", None) != getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", -1):
        raise MT5Unavailable("Normal terminal mode requires an XM MetaTrader 5 demo account.")

    terminal = mt5.terminal_info()

    if terminal is None or not bool(getattr(terminal, "connected", False)):
        raise MT5Unavailable(
            f"MT5 terminal is not connected: {_last_error(mt5)}"
        )


def _initialize_mt5_session(account: dict[str, Any], mt5) -> None:
    """Initialize one account session with bounded retries and diagnostics."""
    try:
        mt5.shutdown()
    except Exception:
        pass

    terminal_path = str(
        account.get("terminalPath") or settings.mt5_path
    ).strip()

    if not terminal_path:
        raise MT5Unavailable(
            "No dedicated MT5 terminal path configured for this account."
        )

    normal_terminal = account.get("normalTerminal", False)
    kwargs = {
        "timeout": settings.mt5_timeout_ms,
        "portable": not normal_terminal and bool(account.get("terminalPath")),
    }
    if not normal_terminal:
        kwargs.update(login=int(account["login"]), password=str(account["password"]), server=str(account["server"]))

    retryable_ipc_codes = {-10005, -10001}
    last_error = None

    for attempt in range(_INITIALIZE_ATTEMPTS):
        started = time.perf_counter()
        print(
            f"[MT5-DIAG] initialize START attempt={attempt + 1}/{_INITIALIZE_ATTEMPTS} "
            f"account={account['login']} server={account['server']}",
            flush=True,
        )

        initialized = mt5.initialize(terminal_path, **kwargs)
        elapsed = round(time.perf_counter() - started, 2)

        if initialized:
            print(
                f"[MT5-DIAG] initialize SUCCESS attempt={attempt + 1} "
                f"elapsed={elapsed}s",
                flush=True,
            )
            try:
                _verify_mt5_session(account, mt5)
                print("[MT5-DIAG] account verification SUCCESS", flush=True)
                return
            except Exception as exc:
                print(
                    f"[MT5-DIAG] account verification FAILED: {exc}",
                    flush=True,
                )
                try:
                    mt5.shutdown()
                except Exception:
                    pass
                raise

        try:
            last_error = mt5.last_error()
        except Exception:
            last_error = None

        error_code = (
            last_error[0]
            if isinstance(last_error, (tuple, list)) and last_error
            else None
        )

        print(
            f"[MT5-DIAG] initialize FAILED attempt={attempt + 1} "
            f"elapsed={elapsed}s error={last_error}",
            flush=True,
        )

        if error_code not in retryable_ipc_codes or attempt == _INITIALIZE_ATTEMPTS - 1:
            raise MT5Unavailable(
                f"MT5 {'IPC attach' if normal_terminal else 'login'} failed for account {account['login']}: "
                f"{last_error}"
            )

        try:
            mt5.shutdown()
        except Exception:
            pass

        time.sleep(_IPC_RETRY_DELAYS_SECONDS[attempt])

    raise MT5Unavailable(
        f"MT5 IPC initialization failed for account "
        f"{account['login']}: {last_error}"
    )


def _poll_account_internal(
    account: dict[str, Any],
    mt5_module=None,
    persistent: bool = False,
) -> dict[str, Any]:
    mt5 = mt5_module or _library()
    initialized_here = False

    try:
        if not persistent:
            _initialize_mt5_session(account, mt5)
            initialized_here = True

        info = mt5.account_info()
        terminal = mt5.terminal_info()

        if info is None:
            raise MT5Unavailable(
                f"MT5 account info unavailable: {_last_error(mt5)}"
            )

        if terminal is None or not bool(
            getattr(terminal, "connected", False)
        ):
            raise MT5Unavailable(
                f"MT5 terminal is not connected: {_last_error(mt5)}"
            )

        if int(info.login) != int(account["login"]):
            raise MT5Unavailable(
                "MT5 returned a different account login; snapshot rejected"
            )

        if str(info.server).strip().lower() != str(
            account["server"]
        ).strip().lower():
            raise MT5Unavailable(
                "MT5 returned a different server; snapshot rejected"
            )

        if account.get("normalTerminal") and getattr(info, "trade_mode", None) != getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", -1):
            raise MT5Unavailable("Normal terminal mode requires an XM MetaTrader 5 demo account.")

        positions = mt5.positions_get()

        if positions is None:
            raise MT5Unavailable(
                f"MT5 positions unavailable: {_last_error(mt5)}"
            )

        position_rows = []

        for position in positions:
            position_rows.append({
                "ticket": str(int(position.ticket)),
                "symbol": str(position.symbol),
                "side": "BUY" if int(position.type) == 0 else "SELL",
                "volume": float(position.volume),
                "openPrice": float(position.price_open),
                "currentPrice": float(position.price_current),
                "profit": float(position.profit),
                "openedAt": datetime.fromtimestamp(
                    int(position.time),
                    tz=timezone.utc,
                ).isoformat(),
            })

        end = datetime.now(timezone.utc)
        deals = mt5.history_deals_get(end - timedelta(days=90), end)

        if deals is None:
            raise MT5Unavailable(
                f"MT5 trade history unavailable: {_last_error(mt5)}"
            )

        close_entries = (
            getattr(mt5, "DEAL_ENTRY_OUT", 1),
            getattr(mt5, "DEAL_ENTRY_OUT_BY", 3),
        )

        close_deals = [
            deal for deal in deals
            if getattr(deal, "entry", None) in close_entries
        ]

        def deal_net(deal):
            return (
                float(getattr(deal, "profit", 0) or 0)
                + float(getattr(deal, "commission", 0) or 0)
                + float(getattr(deal, "swap", 0) or 0)
            )

        closed_profit = sum(deal_net(deal) for deal in close_deals)
        by_position = {}

        for deal in close_deals:
            position_id = str(
                getattr(
                    deal,
                    "position_id",
                    getattr(deal, "ticket", id(deal)),
                )
            )
            by_position[position_id] = (
                by_position.get(position_id, 0.0) + deal_net(deal)
            )

        wins = sum(1 for value in by_position.values() if value > 0)
        entry_in = getattr(mt5, "DEAL_ENTRY_IN", 0)
        type_buy = getattr(mt5, "DEAL_TYPE_BUY", 0)
        type_sell = getattr(mt5, "DEAL_TYPE_SELL", 1)

        opening_by_position = {}
        for deal in deals:
            if getattr(deal, "entry", None) != entry_in:
                continue

            deal_type = getattr(deal, "type", None)
            if deal_type not in (type_buy, type_sell):
                continue

            position_id = str(getattr(deal, "position_id", ""))
            volume = float(getattr(deal, "volume", 0) or 0)
            price = float(getattr(deal, "price", 0) or 0)
            deal_time = int(getattr(deal, "time", 0) or 0)

            if not position_id or volume <= 0 or deal_time <= 0:
                continue
            if not math.isfinite(volume) or not math.isfinite(price):
                continue

            opening_by_position.setdefault(position_id, []).append({
                "type": deal_type,
                "volume": volume,
                "price": price,
                "time": deal_time,
            })

        closed_trade_rows = []
        unmatched_closed_deals = 0

        for deal in close_deals:
            position_id = str(getattr(deal, "position_id", ""))
            openings = opening_by_position.get(position_id, [])

            if not openings:
                unmatched_closed_deals += 1
                continue

            opening_types = {item["type"] for item in openings}
            if len(opening_types) != 1:
                unmatched_closed_deals += 1
                continue

            total_volume = sum(item["volume"] for item in openings)
            if total_volume <= 0:
                unmatched_closed_deals += 1
                continue

            open_price = sum(
                item["price"] * item["volume"] for item in openings
            ) / total_volume

            close_volume = float(getattr(deal, "volume", 0) or 0)
            close_price = float(getattr(deal, "price", 0) or 0)
            close_time = int(getattr(deal, "time", 0) or 0)
            ticket = str(getattr(deal, "ticket", ""))

            values = (close_volume, open_price, close_price, deal_net(deal))
            if (
                not ticket
                or close_volume <= 0
                or close_time <= 0
                or not all(math.isfinite(value) for value in values)
            ):
                unmatched_closed_deals += 1
                continue

            first_open_time = min(item["time"] for item in openings)

            closed_trade_rows.append({
                "ticket": ticket,
                "symbol": str(getattr(deal, "symbol", "")),
                "side": "BUY" if next(iter(opening_types)) == type_buy else "SELL",
                "volume": close_volume,
                "openPrice": open_price,
                "closePrice": close_price,
                "profit": deal_net(deal),
                "openedAt": datetime.fromtimestamp(
                    first_open_time, tz=timezone.utc
                ).isoformat(),
                "closedAt": datetime.fromtimestamp(
                    close_time, tz=timezone.utc
                ).isoformat(),
            })


        return {
            "accountId": str(account["accountId"]),
            "accountLogin": str(int(info.login)),
            "server": str(info.server),
            "balance": float(info.balance),
            "equity": float(info.equity),
            "floatingPnl": float(info.profit),
            "margin": float(info.margin),
            "freeMargin": float(info.margin_free),
            "leverage": int(info.leverage),
            "currency": str(info.currency),
            "company": str(getattr(info, "company", "")),
            "positions": position_rows,
            "closedTrades": closed_trade_rows,
            "unmatchedClosedDeals90d": unmatched_closed_deals,
            "openPositions": len(positions),
            "closedProfit90d": closed_profit,
            "totalTrades90d": len(close_deals),
            "wins90d": wins,
            "terminalConnected": (
                bool(getattr(terminal, "connected", True))
                if terminal else False
            ),
            "capturedAt": datetime.now(timezone.utc).isoformat(),
        }

    finally:
        if initialized_here:
            try:
                mt5.shutdown()
            except Exception:
                pass



_normal_sequential_lock = threading.Lock()


def poll_normal_demo_account(account: dict[str, Any]) -> dict[str, Any]:
    """Read one account at a time through the same installed terminal."""
    with _normal_sequential_lock:
        mt5 = _library()
        try:
            if not mt5.initialize(account["terminalPath"], portable=False, timeout=settings.mt5_timeout_ms):
                raise MT5Unavailable(f"Normal terminal IPC attach failed: {_last_error(mt5)}")

            current = mt5.account_info()
            demo_mode = getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", -1)
            if current is None or getattr(current, "trade_mode", None) != demo_mode:
                raise MT5Unavailable("Sign in to an XM demo account in normal MetaTrader 5 before polling.")

            if (str(current.login) != account["login"]
                    or current.server.strip().casefold() != account["server"].strip().casefold()):
                server = account["server"].strip()
                prefix, _, number = server.rpartition(" ")
                if prefix.casefold() == "xmglobal-mt5" and number.isdecimal():
                    server = f"XMGlobal-MT5 {number}"
                if not mt5.login(int(account["login"]), password=account["password"],
                                 server=server, timeout=settings.mt5_timeout_ms):
                    raise MT5Unavailable(f"XM demo account switch failed: {_last_error(mt5)}")

            _verify_mt5_session(account, mt5)
            snapshot = _poll_account_internal(account, mt5_module=mt5, persistent=True)
            _verify_mt5_session(account, mt5)
            return snapshot
        finally:
            mt5.shutdown()


def _worker_process_main(request_queue, response_queue):
    """One persistent MT5 session and owned portable terminal per account."""
    mt5 = None
    session_fingerprint = None
    terminal_process = None

    try:
        while True:
            request = request_queue.get()

            if request is None:
                break

            request_id = request["request_id"]
            account = request["account"]

            try:
                if mt5 is None:
                    mt5 = _library()

                terminal_path = str(account.get("terminalPath") or "").strip()
                if not terminal_path:
                    raise MT5Unavailable("No dedicated MT5 terminal path configured.")

                # Close the previous owned job before replacing an exited process.
                if terminal_process is not None and terminal_process.poll() is not None:
                    stop_owned_terminal(terminal_process)
                    terminal_process = None

                if terminal_process is None and not account.get("normalTerminal"):
                    terminal_process = launch_owned_terminal(terminal_path)

                requested_fingerprint = _account_fingerprint(account)

                if session_fingerprint != requested_fingerprint:
                    _initialize_mt5_session(account, mt5)
                    session_fingerprint = requested_fingerprint
                else:
                    try:
                        _verify_mt5_session(account, mt5)
                    except Exception:
                        try:
                            mt5.shutdown()
                        except Exception:
                            pass

                        session_fingerprint = None
                        _initialize_mt5_session(account, mt5)
                        session_fingerprint = requested_fingerprint

                result = _poll_account_internal(
                    account,
                    mt5_module=mt5,
                    persistent=True,
                )

                if account.get("normalTerminal"):
                    _verify_mt5_session(account, mt5)

                response_queue.put({
                    "request_id": request_id,
                    "ok": True,
                    "result": result,
                })

            except BaseException as exc:
                try:
                    if mt5 is not None:
                        mt5.shutdown()
                except Exception:
                    pass

                session_fingerprint = None
                error_text = f"{type(exc).__name__}: {exc}"

                # Recover only this worker's terminal after an IPC failure.
                recovery_failed = False

                if any(code in error_text for code in ("-10005", "-10001")):
                    if terminal_process is not None:
                        try:
                            stop_owned_terminal(terminal_process)
                            terminal_process = None
                        except Exception as recovery_exc:
                            error_text += (
                                f"; owned terminal recovery failed: {recovery_exc}"
                            )
                            recovery_failed = True

                response_queue.put({
                    "request_id": request_id,
                    "ok": False,
                    "error": error_text,
                })

                # Never reuse a terminal whose recovery could not be confirmed.
                if recovery_failed:
                    break

    finally:
        if mt5 is not None:
            try:
                mt5.shutdown()
            except Exception:
                pass

        # This handle belongs only to the terminal launched by this worker.
        if terminal_process is not None:
            stop_owned_terminal(terminal_process)


_workers = {}
_manager_lock = threading.RLock()


def _account_fingerprint(account):
    parts = (
        str(account.get("accountId", "")),
        str(account.get("login", "")),
        str(account.get("server", "")),
        str(account.get("terminalPath", "")),
        str(account.get("password", "")),
        str(account.get("normalTerminal", False)),
    )
    return hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()


def _close_worker_record(worker):
    process = worker.get("process")
    request_queue = worker.get("request_queue")
    response_queue = worker.get("response_queue")

    if process is not None:
        if process.is_alive() and request_queue is not None:
            try:
                request_queue.put(None)
            except Exception:
                pass

        try:
            process.join(timeout=5)
        except Exception:
            pass

        if process.is_alive():
            try:
                process.terminate()
                process.join(timeout=5)
            except Exception:
                pass

    for channel in (request_queue, response_queue):
        if channel is not None:
            try:
                channel.close()
                channel.cancel_join_thread()
            except Exception:
                pass


def start_account_worker(account):
    """Create or reuse the independent worker assigned to one account."""
    account_id = str(account["accountId"])
    terminal_path = str(account.get("terminalPath") or "").strip()

    if not terminal_path:
        raise MT5Unavailable(
            f"No dedicated terminal path configured for account {account_id}."
        )

    fingerprint = _account_fingerprint(account)

    with _manager_lock:
        existing = _workers.get(account_id)

    if existing is not None:
        with existing["request_lock"]:
            with _manager_lock:
                still_current = _workers.get(account_id) is existing

                if still_current and (
                    existing["fingerprint"] == fingerprint
                    and existing["process"].is_alive()
                ):
                    return

                if still_current:
                    _workers.pop(account_id, None)

            _close_worker_record(existing)

    context = multiprocessing.get_context("spawn")
    request_queue = context.Queue()
    response_queue = context.Queue()

    process = context.Process(
        target=_worker_process_main,
        args=(request_queue, response_queue),
        name=f"prestige-mt5-{account_id}",
    )

    worker = {
        "process": process,
        "request_queue": request_queue,
        "response_queue": response_queue,
        "request_lock": threading.Lock(),
        "fingerprint": fingerprint,
    }

    try:
        process.start()
    except Exception:
        _close_worker_record(worker)
        raise

    with _manager_lock:
        previous = _workers.get(account_id)

        if previous is not None:
            # Registration is expected to be serialized by the API.
            _close_worker_record(worker)
            raise MT5Unavailable(
                f"Worker registration race detected for account {account_id}."
            )

        _workers[account_id] = worker

    return


def stop_account_worker(account_id):
    account_id = str(account_id)

    with _manager_lock:
        worker = _workers.get(account_id)

    if worker is None:
        return

    with worker["request_lock"]:
        with _manager_lock:
            if _workers.get(account_id) is worker:
                _workers.pop(account_id, None)

        _close_worker_record(worker)


def stop_all_workers():
    with _manager_lock:
        account_ids = list(_workers.keys())

    for account_id in account_ids:
        stop_account_worker(account_id)


def poll_account(account):
    """Poll one account through its own isolated worker process."""
    account_id = str(account["accountId"])
    start_account_worker(account)

    with _manager_lock:
        worker = _workers.get(account_id)

    if worker is None:
        raise MT5Unavailable(
            f"Dedicated worker unavailable for account {account_id}."
        )

    with worker["request_lock"]:
        with _manager_lock:
            if _workers.get(account_id) is not worker:
                raise MT5Unavailable(
                    f"Worker was replaced for account {account_id}; retry poll."
                )

        process = worker["process"]

        if not process.is_alive():
            with _manager_lock:
                if _workers.get(account_id) is worker:
                    _workers.pop(account_id, None)

            _close_worker_record(worker)
            raise MT5Unavailable(
                f"Dedicated worker stopped for account {account_id}."
            )

        request_id = uuid.uuid4().hex

        try:
            worker["request_queue"].put({
                "request_id": request_id,
                "account": account,
            })

            # Give the worker time to return the actual MT5 error after all retries.
            initialize_budget = (
                _INITIALIZE_ATTEMPTS * settings.mt5_timeout_ms / 1000
                + sum(_IPC_RETRY_DELAYS_SECONDS)
            )
            timeout_seconds = max(
                120,
                initialize_budget + 30,
            )

            response = worker["response_queue"].get(
                timeout=timeout_seconds
            )

        except queue.Empty as exc:
            with _manager_lock:
                if _workers.get(account_id) is worker:
                    _workers.pop(account_id, None)

            _close_worker_record(worker)

            raise MT5Unavailable(
                f"Dedicated MT5 worker timed out for account {account_id}."
            ) from exc

        except Exception as exc:
            raise MT5Unavailable(
                f"Worker communication failed for account {account_id}: {exc}"
            ) from exc

        if response.get("request_id") != request_id:
            raise MT5Unavailable(
                f"Unexpected worker response for account {account_id}."
            )

        if not response.get("ok"):
            raise MT5Unavailable(
                response.get("error", "Unknown MT5 worker error")
            )

        return response["result"]
