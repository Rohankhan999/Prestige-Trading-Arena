from types import SimpleNamespace
from app import mt5_client

class FakeMT5:
    DEAL_ENTRY_OUT = 1
    DEAL_ENTRY_OUT_BY = 3
    def __init__(self):
        self.initialized = []
        self.shutdown_calls = 0

    def shutdown(self):
        self.shutdown_calls += 1
        return True
    def initialize(self, *args, **kwargs): self.initialized.append(kwargs); return True
    def account_info(self):
        return SimpleNamespace(login=12345678, server="XMGlobal-MT5 9", balance=1000.0, equity=1012.5, profit=12.5, margin=20.0, margin_free=992.5, leverage=1000, currency="USD", company="XM")
    def terminal_info(self): return SimpleNamespace(connected=True)
    def positions_get(self): return []
    def history_deals_get(self, start, end): return [SimpleNamespace(entry=1, profit=12.5, commission=0.0, swap=0.0)]
    def last_error(self): return (0, "ok")

def test_poll_account_logs_into_requested_account(monkeypatch):
    fake = FakeMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)
    result = mt5_client._poll_account_internal({"accountId":"db-account-1","login":"12345678","server":"XMGlobal-MT5 9","password":"read-only-secret"})
    assert fake.initialized[0]["login"] == 12345678
    assert fake.initialized[0]["server"] == "XMGlobal-MT5 9"
    assert result["accountId"] == "db-account-1"
    assert result["balance"] == 1000.0
    assert result["equity"] == 1012.5
    assert result["floatingPnl"] == 12.5
    assert result["leverage"] == 1000
    assert result["openPositions"] == 0
    assert result["totalTrades90d"] == 1

def test_wrong_account_login_is_rejected(monkeypatch):
    fake = FakeMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)
    import pytest
    with pytest.raises(mt5_client.MT5Unavailable, match="different account login"):
        mt5_client._poll_account_internal({"accountId":"db-account-2","login":"99999999","server":"XMGlobal-MT5 9","password":"read-only-secret"})

def test_worker_reuses_persistent_mt5_connection_and_cleans_up(monkeypatch):
    import queue

    from unittest.mock import Mock

    fake = FakeMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)

    fake_terminal = Mock()
    fake_terminal.poll.return_value = None
    monkeypatch.setattr(
        mt5_client, "launch_owned_terminal", lambda path: fake_terminal
    )
    monkeypatch.setattr(mt5_client, "stop_owned_terminal", lambda process: None)

    account = {
        "accountId": "persistent-1",
        "terminalPath": r"D:\\Mock-MT5\\terminal64.exe",
        "login": "12345678",
        "server": "XMGlobal-MT5 9",
        "password": "readonly-secret",
    }

    requests = queue.Queue()
    responses = queue.Queue()

    requests.put({"request_id": "poll-1", "account": account})
    requests.put({"request_id": "poll-2", "account": account})
    requests.put(None)

    mt5_client._worker_process_main(requests, responses)

    first = responses.get_nowait()
    second = responses.get_nowait()

    assert first["ok"] is True
    assert second["ok"] is True
    assert len(fake.initialized) == 1
    assert fake.shutdown_calls == 2


def test_worker_reconnects_after_terminal_disconnect(monkeypatch):
    import queue

    class DisconnectOnceMT5(FakeMT5):
        def __init__(self):
            super().__init__()
            self.terminal_calls = 0

        def terminal_info(self):
            self.terminal_calls += 1
            if self.terminal_calls == 3:
                return SimpleNamespace(connected=False)
            return SimpleNamespace(connected=True)

    from unittest.mock import Mock

    fake = DisconnectOnceMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)

    fake_terminal = Mock()
    fake_terminal.poll.return_value = None
    monkeypatch.setattr(
        mt5_client, "launch_owned_terminal", lambda path: fake_terminal
    )
    monkeypatch.setattr(mt5_client, "stop_owned_terminal", lambda process: None)

    account = {
        "accountId": "reconnect-1",
        "terminalPath": r"D:\\Mock-MT5\\terminal64.exe",
        "login": "12345678",
        "server": "XMGlobal-MT5 9",
        "password": "readonly-secret",
    }

    requests = queue.Queue()
    responses = queue.Queue()

    requests.put({"request_id": "poll-1", "account": account})
    requests.put({"request_id": "poll-2", "account": account})
    requests.put(None)

    mt5_client._worker_process_main(requests, responses)

    first = responses.get_nowait()
    second = responses.get_nowait()

    assert first["ok"] is True
    assert second["ok"] is True
    assert len(fake.initialized) == 2
    assert fake.shutdown_calls >= 4


def test_missing_trade_history_is_not_reported_as_zero_trades(monkeypatch):
    import pytest

    class MissingHistoryMT5(FakeMT5):
        def history_deals_get(self, start, end):
            return None

    fake = MissingHistoryMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)

    with pytest.raises(
        mt5_client.MT5Unavailable,
        match="trade history unavailable",
    ):
        mt5_client._poll_account_internal({
            "accountId": "history-error",
            "login": "12345678",
            "server": "XMGlobal-MT5 9",
            "password": "readonly-secret",
        })


def test_bridge_registers_multiple_accounts_with_auth(monkeypatch):
    from types import SimpleNamespace
    from fastapi.testclient import TestClient
    from app import main, auth
    settings = SimpleNamespace(api_token="bridge-test-token", arena_webhook_url="http://127.0.0.1:3000/api/mt5/snapshot", arena_webhook_secret="test-secret", poll_interval_seconds=60, mt5_path="", mt5_timeout_ms=1000)
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(auth, "settings", settings)
    main._accounts.clear()
    main._account_state.clear()
    with TestClient(main.app) as client:
        response = client.post("/api/mt5/accounts/register", headers={"Authorization":"Bearer bridge-test-token"}, json={"accounts":[
            {"accountId":"pta-1","login":"12345678","server":"XMGlobal-MT5 9","password":"readonly-pass-1"},
            {"accountId":"pta-2","login":"87654321","server":"XMGlobal-MT5 9","password":"readonly-pass-2"},
        ]})
        assert response.status_code == 200
        assert response.json()["registered"] == 2
        status = client.get("/api/mt5/accounts/status", headers={"Authorization":"Bearer bridge-test-token"})
        assert status.status_code == 200
        assert len(status.json()["accounts"]) == 2
    main._accounts.clear()
    main._account_state.clear()

def test_accounts_poll_concurrently_without_blocking_each_other(monkeypatch):
    import asyncio
    import threading
    import time
    from app import main

    slow_started = threading.Event()
    completion_order = []

    def fake_poll_account(account):
        login = account["login"]

        if login == "slow":
            slow_started.set()
            time.sleep(0.6)
            completion_order.append("slow")
        else:
            assert slow_started.wait(timeout=2), "Slow account never started"
            completion_order.append("fast")

        return {"closedTrades": []}

    async def fake_send_snapshot(result):
        return None

    async def fake_send_heartbeat(account_id, account, error):
        return None

    def fake_set_account_state(*args, **kwargs):
        return None

    async def run_test():
        monkeypatch.setattr(main, "_stop_event", asyncio.Event())
        monkeypatch.setattr(main, "poll_account", fake_poll_account)
        monkeypatch.setattr(main, "_send_snapshot", fake_send_snapshot)
        monkeypatch.setattr(main, "_send_heartbeat", fake_send_heartbeat)
        monkeypatch.setattr(main, "_set_account_state", fake_set_account_state)

        semaphore = asyncio.Semaphore(2)

        await asyncio.wait_for(
            asyncio.gather(
                main._poll_one_account(
                    "account-slow",
                    {"login": "slow", "terminalPath": "fake"},
                    semaphore,
                ),
                main._poll_one_account(
                    "account-fast",
                    {"login": "fast", "terminalPath": "fake"},
                    semaphore,
                ),
            ),
            timeout=5,
        )

    asyncio.run(run_test())

    assert completion_order == ["fast", "slow"], (
        f"Expected fast account to finish first; got {completion_order}"
    )
