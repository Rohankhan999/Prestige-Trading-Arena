@echo off
setlocal
if not exist .venv (
  py -3.12 -m venv .venv
  if errorlevel 1 py -3.11 -m venv .venv
  if errorlevel 1 py -3.10 -m venv .venv
  if errorlevel 1 (
    echo Python 3.10, 3.11 or 3.12 64-bit is required. Run: py -0p
    pause
    exit /b 1
  )
)
call .venv\Scripts\activate
python -m pip install --upgrade pip
pip install -r requirements.txt
if errorlevel 1 (
  echo Dependency installation failed. Check Python version and internet access.
  pause
  exit /b 1
)
if not exist .env (
  copy .env.example .env
  echo.
  echo Created .env. Configure API_TOKEN and Arena webhook values, then run run.bat again.
  pause
  exit /b 0
)
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
