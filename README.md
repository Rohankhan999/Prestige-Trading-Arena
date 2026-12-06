# Prestige Trading Arena — Admin + XM MT5 Multi-Account Release Candidate

This is a local-first Next.js / Prisma Arena application plus a Windows Python MT5 bridge. The bridge is read-only and polls multiple XM MT5 Demo accounts sequentially. No order placement, modification, or close API exists.

## Included modules

- Admin overview, competition creation/status controls, participant creation, offline payments, manager accounts and scoped participant assignments, MT5 monitoring, and system alerts.
- Participant registration requires XM Demo MT5 login, exact server, and investor/read-only password. The investor password is encrypted at rest using AES-256-GCM and is never returned in API responses.
- Manager workspaces show only participants assigned to that manager. Manager and participant temporary passwords must be changed on first login.
- Competition registration is competition-specific. Participants can only be added while a competition is DRAFT; registrations are locked after activation.
- Weekly competition activation requires a 7-day date range, at least one registered participant, a connected MT5 account for every participant, the configured starting balance, and the configured leverage.
- Activation captures a per-competition starting equity baseline and resets drawdown tracking. The snapshot receiver updates balance, equity, floating P/L, margin, free margin, leverage, currency, open positions, drawdown, and return. Disqualified accounts are excluded from the active leaderboard.
- Completing a competition freezes final equity, return and rank. Completed competitions remain in the history archive.
- Public leaderboard is competition-scoped; it does not rank users globally across unrelated competitions.
- Responsive Prestige black/teal UI, mobile layouts, tables with horizontal overflow, and 15-second dashboard refresh while monitoring views are open.

## Important deployment boundary

This package is a **local integration release candidate**, not a claim of public production certification. Automated polling requires a Windows machine/VPS with the XM MT5 terminal and Python MetaTrader5 package installed, the bridge process kept running, valid investor passwords, and a reachable Arena webhook. The actual XM terminal login and multi-account cycle cannot be certified without running it on your Windows host with your broker demo accounts. Never use live-account credentials; this platform is configured for XM Demo only.

## Arena setup (Windows)

1. Extract the ZIP into a NEW folder. Stop the old Next.js server with `Ctrl+C` before switching folders.
2. Copy your existing `.env` into the new project folder. **Preserve the exact existing `MT5_CREDENTIALS_KEY`** if any encrypted MT5 passwords already exist; changing or losing it makes those saved passwords unreadable.
3. Back up the old `prisma/dev.db`, then copy that file into the new project's `prisma` folder, replacing the bundled empty database. Do not overwrite the old database.
4. Add or confirm these values in the new `.env`:
   - `AUTH_SECRET`: random secret, at least 32 characters.
   - `MT5_WEBHOOK_SECRET`: random secret, at least 32 characters.
   - `MT5_CREDENTIALS_KEY`: 64 hexadecimal characters (32 random bytes).
   - `MT5_BRIDGE_URL="http://127.0.0.1:8000"` when Arena and bridge run on the same PC.
   - `MT5_BRIDGE_API_TOKEN`: same value as `API_TOKEN` in the bridge `.env`.
5. If a credential encryption key has not yet been created, generate one in PowerShell:

   ```powershell
   [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
   ```

6. Run these commands in the Arena project folder:

   ```powershell
   npm install
   npx prisma generate
   npx prisma db push
   npm run dev
   ```

   Run `npm run db:seed` only if you need to create the first Admin user and the database does not already contain one. The seed does not overwrite an existing admin password.
7. Open `http://localhost:3000`.

The SQLite database is `prisma/dev.db` (the `file:./dev.db` URL is resolved relative to `prisma/schema.prisma`). Keep backups outside the project folder.

## Windows MT5 bridge setup

1. Open the `prestige-mt5-bridge-windows` folder included in this ZIP. It must run on the Windows machine with XM MT5 installed.
2. Double-click `run.bat`. First run installs Python dependencies and creates `.env`; edit it before the second run.
3. Set in bridge `.env`:
   - `API_TOKEN`: same as Arena's `MT5_BRIDGE_API_TOKEN`.
   - `MT5_PATH`: full path to XM `terminal64.exe`.
   - `ARENA_WEBHOOK_URL`: `http://127.0.0.1:3000/api/mt5/snapshot` when Arena runs on the same PC.
   - `ARENA_WEBHOOK_SECRET`: exactly the same value as Arena's `MT5_WEBHOOK_SECRET`.
   - `POLL_INTERVAL_SECONDS=15` (this is the pause after each full polling cycle, not a guaranteed 15-second per-account refresh).
4. Run `run.bat` again and leave its window open. Uvicorn listens on `127.0.0.1:8000`.
5. In Arena Admin → **XM MT5 Monitor**, click **Sync all accounts to bridge**. This registers all participant XM Demo accounts with the bridge. After restarting Uvicorn, click this button again because the bridge's active account list is held in memory.
6. Wait for the sequential poll to complete. The first successful snapshot changes account status to CONNECTED. If login, server, investor password, terminal, or webhook is wrong, the account remains DATA_UNAVAILABLE and an alert is raised.

## Multi-account behavior and limits

- The Windows bridge switches MT5 terminal login and polls each account sequentially, using the supplied investor password. It verifies the returned login and server before publishing a snapshot.
- Per-account snapshots contain balance, equity, floating P/L, margin, free margin, leverage, currency, open position details, and closed-deal totals for the recent 90-day history.
- The terminal is switched between accounts. Do not use the same MT5 terminal for manual trading while the bridge is running.
- Total cycle duration depends on account count, terminal initialization time and broker/network response. Increase the interval for a large participant list.
- The bridge keeps the registered credential list in memory and does not persist it to a plaintext file. Re-register after a bridge restart.
- Investor password must be accepted for read-only login by XM. If XM does not permit the provided password/server combination, the account will not connect.

## Competition rules

- Competition duration is exactly 7 days.
- Default daily drawdown and trailing maximum drawdown are set per competition in its form (current UI defaults: 5% daily, 10% max); rules are not silently changed by the bridge.
- At activation, all participant accounts must be connected and have the same configured starting balance and leverage. The application captures actual starting equity per participant.
- Only one active competition per participant is permitted to prevent overlapping rule baselines.
- Participants cannot be added after activation. Complete the competition from Admin to freeze ending equity and rankings.
- Offline entry-fee payment status is recorded by Admin; there is no online payment gateway.

## Security notes

- Do not send `.env`, MT5 investor passwords, or API tokens in chat.
- Arena encrypts stored investor passwords using AES-256-GCM. Back up the 64-character `MT5_CREDENTIALS_KEY` securely and keep it stable.
- The bridge binds to localhost by default. Do not expose port 8000 directly to the public internet. If Arena and bridge are on separate machines, use a private VPN or TLS reverse proxy with firewall allow-listing and change the URLs accordingly.
- HTTPS, PostgreSQL, server-side rate limiting, formal audit logging, encrypted backups, monitoring, restore drills, load testing, and a security review remain required before public multi-user production deployment.

## Tests performed for this source package

- Python bridge unit/contract tests: `6 passed`.
- Python bytecode compilation: passed.
- A real XM MT5 multi-account login/poll was not run in this build environment because it requires the user's Windows terminal and broker credentials.
- The Next.js dependency install/build could not be completed in this environment because the npm registry install timed out. Run the Arena setup commands above on the Windows PC; report any exact error for a targeted fix.
