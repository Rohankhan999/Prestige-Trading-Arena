# Environment variables

Use placeholders below to create `.env` files by hand. Never commit real values.

## Arena (`.env` in the project root)

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | Neon pooled PostgreSQL connection string |
| `DATABASE_URL_UNPOOLED` | yes | Neon direct connection string (used by `prisma migrate deploy`) |
| `AUTH_SECRET` | yes | Random secret, 32+ characters |
| `MT5_CREDENTIALS_KEY` | yes | 64 hex characters (32 random bytes). Never change it once passwords are stored |
| `MT5_WEBHOOK_SECRET` | yes | Random secret, 32+ characters. Same value as `ARENA_WEBHOOK_SECRET` on the bridge |
| `MT5_BRIDGE_URL` | yes | Bridge address, e.g. your Cloudflare tunnel URL |
| `MT5_BRIDGE_API_TOKEN` | yes | Same value as `API_TOKEN` on the bridge |
| `MT5_STALE_MINUTES` | no (5) | Minutes without MT5 data before an account counts as unavailable |
| `MAX_PARTICIPANTS_PER_COMPETITION` | no (30) | Participant cap per competition |
| `EQUITY_SNAPSHOT_INTERVAL_SECONDS` | no (60) | How often an equity point is stored for charts and final results |

On Vercel, set the same variables in Project Settings. If you use a Cloudflare *quick* tunnel, `MT5_BRIDGE_URL` changes every time the tunnel restarts; use a named tunnel with a fixed hostname for production.

## Bridge (`.env` in `prestige-mt5-bridge-windows`)

| Variable | Required | Meaning |
|---|---|---|
| `API_TOKEN` | yes | Bearer token the Arena uses to call the bridge |
| `ARENA_WEBHOOK_URL` | yes | `https://<your-arena-domain>/api/mt5/snapshot` (not 127.0.0.1 when Arena is on Vercel) |
| `ARENA_WEBHOOK_SECRET` | yes | Same value as Arena `MT5_WEBHOOK_SECRET` |
| `MT5_TEMPLATE_PATH` | yes on a new PC | Folder with a clean MT5 install that is copied for every account. Default `D:\Prestige-MT5\Terminal-Test-Backup` |
| `MT5_ACCOUNTS_ROOT` | yes on a new PC | Where per-account terminal copies are created. Default `D:\Prestige-MT5\Accounts` |
| `MT5_PATH` | no | Path to `terminal64.exe` if needed |
| `POLL_INTERVAL_SECONDS` | no (15) | Pause between polling cycles |
| `MT5_MAX_CONCURRENT_POLLS` | no (3) | Accounts polled at the same moment. Lower it on a weak PC |
| `MT5_INIT_STAGGER_SECONDS` | no (8) | Gap between first-time terminal starts, so several terminals do not log in at once |
| `MT5_PROVISION_RETRY_SECONDS` | no (60) | Retry interval for accounts whose terminal could not be built |
| `MT5_TIMEOUT_MS` | no (60000) | MT5 initialize timeout |

## Startup recovery and scheduled maintenance

- Copy `.env.example` to `.env` in the Arena and bridge folders. Replace the placeholders locally.
- To reload accounts automatically after a Windows bridge restart, set `MT5_BRIDGE_RESTORE_ENABLED=true` on Arena and `MT5_RESTORE_ACCOUNTS_ON_STARTUP=true` on the bridge. The bridge uses the HTTPS Arena webhook origin and sends both configured authentication values. Credentials are kept in bridge memory.
- Set `CRON_SECRET` on Arena and use a scheduler to request `GET /api/maintenance` with `Authorization: Bearer <CRON_SECRET>`. Schedule it once per minute if supported, or use an external scheduler at that interval. This runs stale-data checks and settlement even when the bridge and Admin page are idle.
- Configure a Cloudflare named tunnel with a fixed HTTPS hostname and its ingress forwarding to `http://127.0.0.1:8000`. Set `PRESTIGE_TUNNEL_NAME` and `PRESTIGE_TUNNEL_URL` before launching `START-PRESTIGE.ps1`. Set `PRESTIGE_CLOUDFLARED_PATH` when the executable is outside PATH and the standard installation directory. Set Arena's `MT5_BRIDGE_URL` to the named hostname.

## Unfinished terminal copies

Each attempt uses a fresh staging directory. An abandoned directory can be inspected and removed separately after you stop the bridge. Existing final terminal folders are preserved.
