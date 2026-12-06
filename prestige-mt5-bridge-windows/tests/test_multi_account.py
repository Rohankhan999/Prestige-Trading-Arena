from types import SimpleNamespace
from app import mt5_client

class FakeMT5:
    DEAL_ENTRY_OUT = 1
    DEAL_ENTRY_OUT_BY = 3
    def __init__(self): self.initialized = []
    def shutdown(self): return True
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
