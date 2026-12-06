import math
import multiprocessing
import queue
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from .config import settings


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


def _poll_account_internal(account: dict[str, Any]) -> dict[str, Any]:
    mt5 = _library()
    initialized = False

    try:
        try:
            mt5.shutdown()
        except Exception:
            pass

        kwargs = {
            "login": int(account["login"]),
            "password": str(account["password"]),
            "server": str(account["server"]),
            "timeout": settings.mt5_timeout_ms,
        }

        if settings.mt5_path:
            ok = mt5.initialize(settings.mt5_path, **kwargs)
        else:
            ok = mt5.initialize(**kwargs)

        if not ok:
            raise MT5Unavailable(
                f"MT5 login failed for account "
                f"{account['login']}: {_last_error(mt5)}"
            )

        initialized = True

        info = mt5.account_info()
        terminal = mt5.terminal_info()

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
            deals = []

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
        if initialized:
            try:
                mt5.shutdown()
            except Exception:
                pass


def _worker_process_main(request_queue, response_queue):
    """Runs in a spawned process; MT5 calls execute on this process's main thread."""
    while True:
        request = request_queue.get()

        if request is None:
            break

        request_id = request["request_id"]

        try:
            result = _poll_account_internal(request["account"])
            response_queue.put({
                "request_id": request_id,
                "ok": True,
                "result": result,
            })
        except BaseException as exc:
            response_queue.put({
                "request_id": request_id,
                "ok": False,
                "error": f"{type(exc).__name__}: {exc}",
            })


_process = None
_request_queue = None
_response_queue = None
_manager_lock = threading.RLock()
_request_lock = threading.Lock()


def start_worker():
    """Start the dedicated MT5 process. Call from the FastAPI lifespan."""
    global _process, _request_queue, _response_queue

    with _manager_lock:
        if _process is not None and _process.is_alive():
            return

        context = multiprocessing.get_context("spawn")
        _request_queue = context.Queue()
        _response_queue = context.Queue()
        _process = context.Process(
            target=_worker_process_main,
            args=(_request_queue, _response_queue),
            name="prestige-mt5-worker",
        )
        _process.start()


def stop_worker():
    """Stop the dedicated MT5 process gracefully."""
    global _process, _request_queue, _response_queue

    with _manager_lock:
        process = _process
        request_queue = _request_queue

        if process is None:
            return

        if process.is_alive() and request_queue is not None:
            try:
                request_queue.put(None)
            except Exception:
                pass

        process.join(timeout=10)

        if process.is_alive():
            process.terminate()
            process.join(timeout=5)

        for channel in (_request_queue, _response_queue):
            if channel is not None:
                try:
                    channel.close()
                    channel.cancel_join_thread()
                except Exception:
                    pass

        _process = None
        _request_queue = None
        _response_queue = None


def poll_account(account: dict[str, Any]) -> dict[str, Any]:
    """Send one account poll request to the dedicated MT5 process."""
    with _request_lock:
        if _process is None or not _process.is_alive():
            raise MT5Unavailable(
                "MT5 worker process is not running. Start it from the API lifespan."
            )

        request_id = uuid.uuid4().hex

        try:
            _request_queue.put({
                "request_id": request_id,
                "account": account,
            })

            timeout_seconds = max(
                120,
                settings.mt5_timeout_ms / 1000 + 30,
            )

            response = _response_queue.get(timeout=timeout_seconds)

        except queue.Empty as exc:
            raise MT5Unavailable(
                "MT5 worker timed out waiting for a response."
            ) from exc
        except Exception as exc:
            raise MT5Unavailable(
                f"MT5 worker communication failed: {exc}"
            ) from exc

        if response.get("request_id") != request_id:
            raise MT5Unavailable(
                "MT5 worker returned an unexpected response."
            )

        if not response.get("ok"):
            raise MT5Unavailable(response.get("error", "Unknown MT5 worker error"))

        return response["result"]
