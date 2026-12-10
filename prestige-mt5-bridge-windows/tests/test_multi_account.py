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
    result = mt5_client._poll_account_internal({"accountId":"db-account-1","login":"12345678","server":"XMGlobal-MT5 9","password":"read-only-secret","terminalPath":r"D:\Mock-MT5\terminal64.exe"})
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
        mt5_client._poll_account_internal({"accountId":"db-account-2","login":"99999999","server":"XMGlobal-MT5 9","password":"read-only-secret","terminalPath":r"D:\Mock-MT5\terminal64.exe"})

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
            "terminalPath": r"D:\Mock-MT5\terminal64.exe",
        })


def test_bridge_registers_multiple_accounts_with_auth(monkeypatch):
    from types import SimpleNamespace
    from fastapi.testclient import TestClient
    from app import main, auth
    settings = SimpleNamespace(api_token="bridge-test-token", arena_webhook_url="http://127.0.0.1:3000/api/mt5/snapshot", arena_webhook_secret="test-secret", poll_interval_seconds=60, mt5_path="", mt5_timeout_ms=1000, max_concurrent_polls=3, init_stagger_seconds=0.0, provision_retry_seconds=60)
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(main, "terminal_path_for_login", lambda login: rf"D:\Mock-MT5\{login}\terminal64.exe")
    monkeypatch.setattr(main, "start_account_worker", lambda account: None)
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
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

        accounts = {
            "account-slow": {"login": "slow", "terminalPath": "fake"},
            "account-fast": {"login": "fast", "terminalPath": "fake"},
        }
        monkeypatch.setattr(main, "_accounts", accounts)
        semaphore = asyncio.Semaphore(2)

        await asyncio.wait_for(
            asyncio.gather(
                main._poll_one_account(
                    "account-slow",
                    accounts["account-slow"],
                    semaphore,
                ),
                main._poll_one_account(
                    "account-fast",
                    accounts["account-fast"],
                    semaphore,
                ),
            ),
            timeout=5,
        )

    asyncio.run(run_test())

    assert completion_order == ["fast", "slow"], (
        f"Expected fast account to finish first; got {completion_order}"
    )


def test_registration_reports_failed_accounts_instead_of_counting_them(monkeypatch):
    from types import SimpleNamespace
    from fastapi.testclient import TestClient
    from app import main, auth
    settings = SimpleNamespace(api_token="bridge-test-token", arena_webhook_url="http://127.0.0.1:3000/api/mt5/snapshot", arena_webhook_secret="test-secret", poll_interval_seconds=60, mt5_path="", mt5_timeout_ms=1000, max_concurrent_polls=3, init_stagger_seconds=0.0, provision_retry_seconds=60)
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(auth, "settings", settings)

    def fake_path(login):
        if login == "87654321":
            raise RuntimeError("unfinished provisioning folder exists")
        return rf"D:\Mock-MT5\{login}\terminal64.exe"

    monkeypatch.setattr(main, "terminal_path_for_login", fake_path)
    monkeypatch.setattr(main, "start_account_worker", lambda account: None)
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
    main._accounts.clear(); main._account_state.clear()
    with TestClient(main.app) as client:
        body = client.post("/api/mt5/accounts/register", headers={"Authorization": "Bearer bridge-test-token"}, json={"accounts": [
            {"accountId": "ok", "login": "12345678", "server": "XMGlobal-MT5 9", "password": "readonly-pass-1"},
            {"accountId": "bad", "login": "87654321", "server": "XMGlobal-MT5 9", "password": "readonly-pass-2"},
        ]}).json()
    assert body["registered"] == 1 and body["total"] == 2
    assert [f["accountId"] for f in body["failed"]] == ["bad"]
    main._accounts.clear(); main._account_state.clear()


def test_failed_provisioning_is_retried_and_recovers(monkeypatch):
    from types import SimpleNamespace
    from app import main
    monkeypatch.setattr(main, "settings", SimpleNamespace(provision_retry_seconds=60))
    main._next_provision_retry.clear()
    calls = {"n": 0}

    def flaky(login):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("template busy")
        return r"D:\Mock-MT5\terminal64.exe"

    started = []
    monkeypatch.setattr(main, "terminal_path_for_login", flaky)
    monkeypatch.setattr(main, "start_account_worker", lambda account: started.append(account["accountId"]))
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
    account = {"accountId": "a1", "login": "12345678", "server": "S", "password": "pw-123456"}
    main._accounts.clear(); main._accounts["a1"] = account
    assert main._retry_provisioning("a1", account) == "template busy"
    assert "terminalPath" not in account
    # not due yet -> no second attempt
    assert main._retry_provisioning("a1", account) is None and calls["n"] == 1
    main._next_provision_retry["a1"] = 0
    assert main._retry_provisioning("a1", account) is None
    assert account["terminalPath"].endswith("terminal64.exe") and started == ["a1"]
    main._accounts.clear(); main._next_provision_retry.clear(); main._account_state.clear()


def test_never_synced_accounts_start_staggered(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from app import main

    starts = []
    async def fake_poll_one(account_id, account, semaphore, start_delay=0.0):
        starts.append((account_id, start_delay))
        main._stop_event.set()

    monkeypatch.setattr(main, "settings", SimpleNamespace(arena_webhook_url="http://x", arena_webhook_secret="s", poll_interval_seconds=5, max_concurrent_polls=3, init_stagger_seconds=8.0, provision_retry_seconds=60))
    monkeypatch.setattr(main, "_poll_one_account", fake_poll_one)
    main._accounts.clear(); main._account_state.clear()
    for i in range(3):
        main._accounts[f"a{i}"] = {"accountId": f"a{i}", "login": str(10000000 + i), "terminalPath": "fake"}
    main._account_state["a1"] = {"lastSyncAt": "2026-01-01T00:00:00Z"}  # already synced -> no delay

    async def run():
        main._stop_event = asyncio.Event()
        await main._poll_loop()
    asyncio.run(run())
    delays = dict(starts)
    assert delays == {"a0": 0.0, "a1": 0.0, "a2": 8.0}
    main._accounts.clear(); main._account_state.clear()


def test_deferred_sync_queues_terminal_without_copying_in_request(monkeypatch):
    from app import main

    settings = SimpleNamespace(
        arena_webhook_url="http://localhost/api/mt5/snapshot",
        arena_webhook_secret="test",
        poll_interval_seconds=15,
        provision_retry_seconds=60,
    )
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(main, "_accounts", {})
    monkeypatch.setattr(main, "_account_state", {})
    monkeypatch.setattr(main, "_next_provision_retry", {})
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
    monkeypatch.setattr(main, "start_account_worker", lambda account: None)
    copied = []
    monkeypatch.setattr(main, "terminal_path_for_login", lambda login: copied.append(login) or "terminal64.exe")

    payload = main.RegisterPayload(deferProvisioning=True, accounts=[
        main.AccountRegistration(accountId="a1", login="12345678", server="demo", password="test-pass")
    ])
    response = main.register_accounts(payload)
    assert (response["registered"], response["queued"], response["total"]) == (0, 1, 1)
    assert copied == []
    assert main._retry_provisioning("a1", main._accounts["a1"]) is None
    assert copied == ["12345678"]
    assert main.register_accounts(payload)["registered"] == 1
    assert copied == ["12345678"]


def test_slow_account_does_not_delay_next_healthy_poll(monkeypatch):
    import asyncio
    from app import main

    settings = SimpleNamespace(
        arena_webhook_url="http://localhost/api/mt5/snapshot",
        arena_webhook_secret="test",
        poll_interval_seconds=0.01,
        max_concurrent_polls=2,
        init_stagger_seconds=0,
    )
    calls = {"slow": 0, "fast": 0}
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(main, "_accounts", {
        "slow": {"terminalPath": "slow"}, "fast": {"terminalPath": "fast"}
    })

    async def fake_poll(account_id, account, semaphore, delay):
        calls[account_id] += 1
        if account_id == "slow":
            await asyncio.sleep(5)
        elif calls["fast"] == 2:
            main._stop_event.set()

    monkeypatch.setattr(main, "_poll_one_account", fake_poll)

    async def run():
        monkeypatch.setattr(main, "_stop_event", asyncio.Event())
        await asyncio.wait_for(main._poll_loop(), timeout=1)

    asyncio.run(run())
    assert calls == {"slow": 1, "fast": 2}


def test_startup_restore_authenticates_and_queues_accounts(monkeypatch):
    import asyncio
    import httpx
    from app import main

    settings = SimpleNamespace(
        arena_webhook_url="https://arena.example/api/mt5/snapshot",
        arena_webhook_secret="webhook-test",
        api_token="bridge-test",
        poll_interval_seconds=15,
    )
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(main, "_accounts", {})
    monkeypatch.setattr(main, "_account_state", {})
    monkeypatch.setattr(main, "_next_provision_retry", {})
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
    client = httpx.AsyncClient

    def handle(request):
        assert str(request.url) == "https://arena.example/api/mt5/accounts"
        assert request.headers["authorization"] == "Bearer bridge-test"
        assert request.headers["x-mt5-bridge-secret"] == "webhook-test"
        return httpx.Response(200, json={"accounts": [
            {"accountId": "a1", "login": "12345678", "server": "demo", "password": "test-pass"}
        ]})

    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: client(transport=httpx.MockTransport(handle), **kwargs))
    assert asyncio.run(main._restore_accounts()) is True
    assert main.accounts_status()["total"] == 1
    assert main.accounts_status()["registered"] == 0


def test_normal_mode_selects_one_account_without_provisioning(monkeypatch, tmp_path):
    from app import main

    exe = tmp_path / "terminal64.exe"
    exe.touch()
    monkeypatch.setattr(main, "settings", SimpleNamespace(
        arena_webhook_url="https://example.test/api/mt5/snapshot",
        arena_webhook_secret="test",
        normal_demo_login="12345678",
        mt5_path=str(exe),
        poll_interval_seconds=15,
    ))
    monkeypatch.setattr(main, "_accounts", {})
    monkeypatch.setattr(main, "_account_state", {})
    monkeypatch.setattr(main, "stop_account_worker", lambda _: None)

    def unexpected(*args, **kwargs):
        raise AssertionError("Normal mode should not provision a portable terminal")

    monkeypatch.setattr(main, "terminal_path_for_login", unexpected)
    payload = main.RegisterPayload(accounts=[
        main.AccountRegistration(accountId="a", login="12345678", server="XMGlobal-MT5 9", password="test-only"),
        main.AccountRegistration(accountId="b", login="87654321", server="XMGlobal-MT5 7", password="test-only"),
    ], deferProvisioning=True)

    result = main.register_accounts(payload)
    assert result["mode"] == "normal_terminal_single_demo"
    assert result["registered"] == 1
    assert result["skipped"] == 1
    assert main._accounts == {"a": {
        "accountId": "a", "login": "12345678", "server": "XMGlobal-MT5 9",
        "terminalPath": str(exe), "normalTerminal": True,
    }}


def test_normal_worker_attaches_without_credentials_and_rejects_live_account(monkeypatch):
    import queue

    class DemoMT5(FakeMT5):
        ACCOUNT_TRADE_MODE_DEMO = 0
        trade_mode = ACCOUNT_TRADE_MODE_DEMO

        def account_info(self):
            info = super().account_info()
            info.trade_mode = self.trade_mode
            return info

    fake = DemoMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)

    def unexpected(*args, **kwargs):
        raise AssertionError("Normal mode must not manage terminal process lifetime")

    monkeypatch.setattr(mt5_client, "launch_owned_terminal", unexpected)
    monkeypatch.setattr(mt5_client, "stop_owned_terminal", unexpected)
    account = {
        "accountId": "normal", "login": "12345678", "server": "XMGLOBAL-MT5 9",
        "terminalPath": r"C:\Program Files\MetaTrader 5\terminal64.exe", "normalTerminal": True,
    }
    requests, responses = queue.Queue(), queue.Queue()
    requests.put({"request_id": "demo", "account": account})
    requests.put(None)
    mt5_client._worker_process_main(requests, responses)
    result = responses.get_nowait()
    assert result["ok"] and result["result"]["accountId"] == "normal"
    assert fake.initialized == [{"timeout": mt5_client.settings.mt5_timeout_ms, "portable": False}]

    fake.trade_mode = 2
    requests.put({"request_id": "live", "account": account})
    requests.put(None)
    mt5_client._worker_process_main(requests, responses)
    error = responses.get_nowait()
    assert not error["ok"]
    assert "requires an XM MetaTrader 5 demo account" in error["error"]


def test_two_normal_demo_accounts_are_polled_and_published_serially(monkeypatch, tmp_path):
    import asyncio
    from app import main

    class SwitchingMT5(FakeMT5):
        ACCOUNT_TRADE_MODE_DEMO = 0

        def __init__(self):
            super().__init__()
            self.active = (12345678, "XMGlobal-MT5 9")
            self.switches = []

        def account_info(self):
            info = super().account_info()
            info.login, info.server = self.active
            info.trade_mode = self.ACCOUNT_TRADE_MODE_DEMO
            info.equity = float(info.login % 10000)
            return info

        def login(self, login, *, password, server, timeout):
            assert password in {"investor-a", "investor-b"}
            assert server.startswith("XMGlobal-MT5 ")
            self.active = (login, server)
            self.switches.append(login)
            return True

    exe = tmp_path / "terminal64.exe"
    exe.touch()
    fake = SwitchingMT5()
    monkeypatch.setattr(mt5_client, "_library", lambda: fake)
    monkeypatch.setattr(main, "settings", SimpleNamespace(
        arena_webhook_url="https://example.test/api/mt5/snapshot",
        arena_webhook_secret="test",
        mt5_path=str(exe), normal_demo_logins=("12345678", "87654321"), normal_demo_login="",
        poll_interval_seconds=0.01, max_concurrent_polls=3, init_stagger_seconds=0,
    ))
    monkeypatch.setattr(main, "_accounts", {})
    monkeypatch.setattr(main, "_account_state", {})
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
    payload = main.RegisterPayload(accounts=[
        main.AccountRegistration(accountId="a", login="12345678", server="XMGLOBAL-MT5 9", password="investor-a"),
        main.AccountRegistration(accountId="b", login="87654321", server="XMGLOBAL-MT5 7", password="investor-b"),
        main.AccountRegistration(accountId="c", login="99999999", server="XMGlobal-MT5 6", password="investor-c"),
    ], deferProvisioning=True)
    registered = main.register_accounts(payload)
    assert (registered["registered"], registered["skipped"]) == (2, 1)
    assert main.capabilities()["account_limit"] == 2

    received = []

    async def send(snapshot):
        received.append((snapshot["accountId"], snapshot["equity"]))
        if len(received) == 4:
            main._stop_event.set()

    async def run():
        monkeypatch.setattr(main, "_stop_event", asyncio.Event())
        await asyncio.wait_for(main._poll_loop(), timeout=2)

    monkeypatch.setattr(main, "_send_snapshot", send)
    asyncio.run(run())
    assert received == [("a", 5678.0), ("b", 4321.0), ("a", 5678.0), ("b", 4321.0)]
    assert fake.switches == [87654321, 12345678, 87654321]
    assert all(kwargs["portable"] is False for kwargs in fake.initialized)


def test_normal_password_prompt_overrides_and_compares_without_logging_password(monkeypatch, tmp_path, caplog):
    import logging
    from app import main

    exe = tmp_path / "terminal64.exe"
    exe.touch()
    monkeypatch.setattr(main, "settings", SimpleNamespace(
        arena_webhook_url="https://example.test/api/mt5/snapshot",
        arena_webhook_secret="test",
        mt5_path=str(exe), normal_demo_logins=("12345678", "87654321"), normal_demo_login="",
        poll_interval_seconds=15,
    ))
    monkeypatch.setattr(main, "_accounts", {})
    monkeypatch.setattr(main, "_account_state", {})
    monkeypatch.setattr(main, "_normal_test_passwords", {"12345678": "correct-local-a", "87654321": "same-investor-b"})
    monkeypatch.setattr(main, "stop_account_worker", lambda account_id: None)
    payload = main.RegisterPayload(accounts=[
        main.AccountRegistration(accountId="a", login="12345678", server="XMGlobal-MT5 9", password="stale-arena-a"),
        main.AccountRegistration(accountId="b", login="87654321", server="XMGlobal-MT5 7", password="same-investor-b"),
    ])
    with caplog.at_level(logging.INFO):
        main.register_accounts(payload)

    assert main._accounts["a"]["password"] == "correct-local-a"
    assert main._accounts["b"]["password"] == "same-investor-b"
    assert "differs from Arena's saved value" in caplog.text
    assert "matches Arena's saved value" in caplog.text
    assert all(secret not in caplog.text for secret in ("correct-local-a", "stale-arena-a", "same-investor-b"))
