# Prestige XM MT5 Multi-Account Read-Only Bridge (Windows)

This bridge polls multiple **XM MT5 Demo** accounts using the official MetaTrader5 Python package and a separate Windows portable terminal for each account. It is read-only: no order placement, modification, or close endpoints exist.

## Requirements
- Windows 10/11 or Windows Server (Windows VPS), 64-bit
- XM MT5 terminal installed; use a dedicated Windows machine/VPS that stays on
- Python 3.10–3.12, 64-bit
- Investor/read-only password for every demo account
- The Arena Next.js server reachable from this bridge for snapshot webhooks

## Setup
1. Extract this folder on the Windows machine that has XM MT5 installed.
2. Double-click `run.bat`. First run creates `.venv`, installs requirements, and copies `.env.example` to `.env`.
3. Edit `.env`:
   - `API_TOKEN`: long random secret; copy the same value into Arena `.env` as `MT5_BRIDGE_API_TOKEN`.
   - `MT5_PATH`: full path to `terminal64.exe` for the XM MT5 installation.
   - `ARENA_WEBHOOK_URL`: Arena endpoint reachable FROM this bridge, ending in `/api/mt5/snapshot`.
   - `ARENA_WEBHOOK_SECRET`: exactly the same value as `MT5_WEBHOOK_SECRET` in Arena `.env`.
   - `POLL_INTERVAL_SECONDS`: delay after a full polling cycle (minimum 5 seconds).
4. Run `run.bat` again. Uvicorn listens on `127.0.0.1:8000` by default.
5. In Arena admin, open **XM MT5 Monitor** and click **Sync all accounts to bridge**. This sends all registered XM Demo logins to the bridge. It stores the active polling list in bridge memory; after a restart, sync again unless [automatic account restoration](../ENVIRONMENT.md) is enabled.
6. Keep Uvicorn and the Windows machine running. The bridge logs per-account connection errors without exposing investor passwords.

## Multi-account behavior
- Accounts are polled one at a time, switching the MT5 terminal login for each account.
- One polling cycle duration depends on the number of accounts, terminal login time, and network response. A 15-second interval is the wait after the cycle, not a guarantee that every account updates every 15 seconds.
- Investor password must be accepted by the broker and have read-only access.
- Account snapshots include balance, equity, floating P/L, margin, free margin, leverage, currency, open position count, and 90-day closed-deal totals.
- Each account has a persistent session in its own terminal. Keep the bridge-owned terminals dedicated to monitoring.
- The bridge keeps account credentials in memory and can reload them from Arena on startup when explicitly enabled.

## Security
- Do not expose port 8000 directly to the public internet.
- For separate machines, use a private VPN or TLS reverse proxy with firewall allow-listing; configure URLs accordingly.
- Protect both `.env` files and the Windows host. Arena encrypts investor passwords at rest using AES-256-GCM; credentials are sent only from the authenticated Arena server to the bridge during registration.
- Do not send passwords, `.env` files, or API tokens in chat.

## Checks
- `GET /health` only confirms the process is alive.
- `GET /api/capabilities` requires Bearer token and reports multi-account/read-only mode.
- `GET /api/mt5/accounts/status` requires Bearer token and shows per-account poll status.
- Real connection is only verified after the Arena dashboard receives a fresh snapshot for each registered login.

No historical account snapshots are fabricated. If the terminal is unavailable, account status is set to DATA_UNAVAILABLE.

## One-account fallback for Windows portable IPC failures

If the installed (non-portable) terminal can connect to Python, set `MT5_PATH` to its
`terminal64.exe` and `MT5_NORMAL_DEMO_LOGIN` to the single XM demo login to monitor.
Open that terminal and sign in manually with the demo investor password, start the
bridge, then sync in Arena. The bridge validates login, server and demo mode before
reporting data. Leave `MT5_NORMAL_DEMO_LOGIN` blank to use the isolated portable mode.

For the opt-in two-account test, leave `MT5_NORMAL_DEMO_LOGIN` blank and set
`MT5_NORMAL_DEMO_LOGINS` to two comma-separated XM Demo logins registered in Arena.
Open the normal terminal on a demo account before starting the bridge. It polls
the selected accounts serially using the registered investor credentials. Each
snapshot is checked against the expected account number, server and demo mode.
Keep this terminal dedicated to monitoring while the test runs.

If the sequential test reports authorization failure even though a manual
A → B → A check passes, run `python run_normal_demo_test.py` with the same test
settings. Enter both known-working demo investor passwords at its hidden local
prompts. The bridge uses them for that process only. Its sync log reports whether
each entered password matches Arena's saved value without displaying either value.
