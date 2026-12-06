@echo off
cd /d "%~dp0"
if not exist .env (
  echo Missing .env. Copy .env.example to .env and configure it first.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing Node dependencies...
  npm install
)
echo Generating Prisma client...
npx prisma generate
if errorlevel 1 pause & exit /b 1
echo Starting Prestige Trading Arena...
npm run dev
pause
