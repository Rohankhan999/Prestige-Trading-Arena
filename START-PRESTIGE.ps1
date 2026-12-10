$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSCommandPath
$BridgeDir = Join-Path $Root "prestige-mt5-bridge-windows"
$EnvFile = Join-Path $BridgeDir ".env"
$RunBat = Join-Path $BridgeDir "run.bat"

$Cloudflared = $env:PRESTIGE_CLOUDFLARED_PATH
if (!$Cloudflared) {
    $Cloudflared = (Get-Command cloudflared.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
}
if (!$Cloudflared -and ${env:ProgramFiles(x86)}) {
    $Cloudflared = Join-Path ${env:ProgramFiles(x86)} "cloudflared\cloudflared.exe"
}
$namedTunnel = $env:PRESTIGE_TUNNEL_NAME
$namedUrl = $env:PRESTIGE_TUNNEL_URL
if ($namedTunnel -and ($namedTunnel -notmatch '^[A-Za-z0-9_-]+$' -or $namedUrl -notmatch '^https://[A-Za-z0-9.-]+/?$')) {
    throw "Set a valid PRESTIGE_TUNNEL_NAME and PRESTIGE_TUNNEL_URL for the named tunnel."
}

Write-Host "`n=== PRESTIGE LOCAL STARTUP ===" -ForegroundColor Cyan

if (!(Test-Path $EnvFile)) {
    throw "Bridge .env missing. Configure it before startup."
}
if (!(Test-Path $RunBat)) {
    throw "Bridge run.bat missing."
}
if (!$Cloudflared -or !(Test-Path -LiteralPath $Cloudflared -PathType Leaf)) {
    throw "Cloudflared executable not found."
}

# Start local bridge only if port 8000 is free
$listener = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1

if (!$listener) {
    Write-Host "Starting local Python bridge..." -ForegroundColor Yellow

    Start-Process -FilePath "cmd.exe" `
        -ArgumentList "/k `"`"$RunBat`"`"" `
        -WorkingDirectory $BridgeDir

    $bridgeReady = $false

    for ($i = 0; $i -lt 90; $i++) {
        Start-Sleep -Seconds 1

        $listener = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue |
            Select-Object -First 1

        if ($listener) {
            $bridgeReady = $true
            break
        }
    }

    if (!$bridgeReady) {
        throw "Bridge did not start. Check its command window."
    }
}
else {
    Write-Host "Port 8000 already has a listener. Not starting another bridge." -ForegroundColor Yellow
    Write-Host "Listener PID: $($listener.OwningProcess)"
}

# State and log files
$stateDir = Join-Path $env:LOCALAPPDATA "PrestigeTradingArena"
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

$pidFile = Join-Path $stateDir "cloudflared.pid"
$outLog = Join-Path $stateDir "cloudflared-out.log"
$errLog = Join-Path $stateDir "cloudflared-err.log"

# Stop only the previous tunnel recorded by this script
if (Test-Path $pidFile) {
    $oldPid = Get-Content $pidFile -ErrorAction SilentlyContinue

    if ($oldPid -match '^\d+$') {
        $oldProcess = Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue

        if ($oldProcess -and $oldProcess.ProcessName -eq "cloudflared") {
            Write-Host "Stopping previous managed Cloudflare tunnel..."
            Stop-Process -Id ([int]$oldPid) -Force
            Start-Sleep -Seconds 2
        }
    }
}

Remove-Item $outLog, $errLog -Force -ErrorAction SilentlyContinue

$tunnelArguments = @("tunnel", "--url", "http://127.0.0.1:8000")
if ($namedTunnel) {
    $tunnelArguments = @("tunnel", "run", $namedTunnel)
}
Write-Host "Starting Cloudflare tunnel..." -ForegroundColor Yellow

$tunnelProcess = Start-Process -FilePath $Cloudflared `
    -ArgumentList $tunnelArguments `
    -RedirectStandardOutput $outLog `
    -RedirectStandardError $errLog `
    -PassThru

Set-Content -Path $pidFile -Value $tunnelProcess.Id

$tunnelUrl = $null

for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1

    if ($tunnelProcess.HasExited) {
        throw "Cloudflare tunnel exited. Check logs in $stateDir"
    }

    $logs = ""

    if (Test-Path $outLog) {
        $logs += Get-Content $outLog -Raw -ErrorAction SilentlyContinue
    }

    if (Test-Path $errLog) {
        $logs += Get-Content $errLog -Raw -ErrorAction SilentlyContinue
    }

    if ($namedTunnel -and $logs -match 'Registered tunnel connection') {
        $tunnelUrl = $namedUrl
        break
    }

    $match = [regex]::Match(
        $logs,
        'https://[a-z0-9-]+\.trycloudflare\.com',
        'IgnoreCase'
    )

    if (!$namedTunnel -and $match.Success) {
        $tunnelUrl = $match.Value
        break
    }
}

if (!$tunnelUrl) {
    throw "Tunnel URL not detected. Check logs in $stateDir"
}

Write-Host "`nLOCAL BRIDGE AND TUNNEL STARTED." -ForegroundColor Green
Write-Host "Bridge: http://127.0.0.1:8000"
Write-Host "Cloudflare URL: $tunnelUrl" -ForegroundColor Cyan
Write-Host "Tunnel PID: $($tunnelProcess.Id)"
Write-Host "`nVercel was NOT modified."
Write-Host "No production deployment was triggered."
Write-Host "No normal MT5 terminal was launched."
Write-Host "Keep this laptop ON and connected to the internet."
Write-Host "Logs: $stateDir"
