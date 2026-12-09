from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]

def test_no_trade_execution_api_route():
    source = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    client = (ROOT / "app" / "mt5_client.py").read_text(encoding="utf-8")
    assert "order_send" not in source + client
    assert "/trade" not in source
    assert "/execute" not in source

def test_multi_account_registration_and_status_routes_exist():
    source = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    assert '"/api/mt5/accounts/register"' in source or '@app.post("/api/mt5/accounts/register"' in source
    assert '@app.get("/api/mt5/accounts/status"' in source
    assert 'Depends(require_api_token)' in source

def test_parallel_polling_contract_exists():
    source = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    client = (ROOT / "app" / "mt5_client.py").read_text(encoding="utf-8")
    assert "_poll_loop" in source
    assert "_poll_one_account" in source
    assert "asyncio.gather" in source
    assert "asyncio.Semaphore" in source
    assert "asyncio.to_thread(poll_account" in source
    assert "mt5.shutdown()" in client
    assert "mt5.initialize" in client
