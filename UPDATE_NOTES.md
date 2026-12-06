# Final release candidate update

- Added competition status lifecycle, competition-specific participant registration, payment tracking, standardized start balance/leverage checks, starting-equity baseline, return calculations, drawdown qualification, frozen final ranking and history.
- Added required XM Demo MT5 login, exact server and encrypted investor/read-only password on participant creation.
- Added a sequential multi-account Windows MT5 bridge worker with per-account login verification, polling, snapshot delivery, connection heartbeats and open-position details.
- Added live balance, equity, floating P/L, margin, free margin, leverage, open positions, daily/trailing drawdown and sync status to admin/participant views.
- Added manager creation, participant assignments, manager-scoped read-only workspace, first-login password change and admin alert resolution.
- Added mobile-responsive manager and admin monitoring tables and 15-second refresh while monitoring views are open.
- Python bridge tests: 6 passed. Python compileall: passed.
- Next.js install/build could not be run in this build environment because npm registry installation timed out. Real XM terminal multi-account connection must be validated on the target Windows host with XM Demo investor passwords.
