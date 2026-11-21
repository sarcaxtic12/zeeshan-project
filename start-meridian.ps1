<#
.SYNOPSIS
    Meridian V2 Windows Quick-Launcher (Single-Process Production & Dev Modes).

.DESCRIPTION
    Launches Meridian V2 on Windows with Node.js 22+:
      - `-Mode prod` (default): builds @meridian/shared, @meridian/backend, and
        @meridian/web if missing (or when `-Rebuild` is specified) and runs the
        single-process production server (`node apps/backend/dist/index.js`) on
        http://127.0.0.1:4100 serving REST API + WebSocket + built PWA + Discord Bot.
      - `-Mode dev`: runs the hot-reloading workspace dev servers (`npm run dev`).
      - `-BackfillForce`: executes a forced 5-year real Yahoo Finance OHLCV backfill
        before launching.
      - `-Smoke`: executes the end-to-end verification suite (`scripts/smoke.mjs`).

.EXAMPLE
    .\start-meridian.ps1

.EXAMPLE
    .\start-meridian.ps1 -Mode prod -BackfillForce -Open

.EXAMPLE
    .\start-meridian.ps1 -Mode dev -Open
#>

[CmdletBinding()]
param(
    [Parameter()]
    [ValidateSet('prod', 'dev')]
    [string]$Mode = 'prod',

    [Parameter()]
    [switch]$BackfillForce,

    [Parameter()]
    [switch]$Rebuild,

    [Parameter()]
    [switch]$Open,

    [Parameter()]
    [switch]$Smoke,

    [Parameter()]
    [string]$HostAddress,

    [Parameter()]
    [ValidateRange(1, 65535)]
    [int]$Port
)

$ErrorActionPreference = 'Stop'

function Read-DotEnvMap {
    param([string]$FilePath)
    $map = @{}
    if (-not (Test-Path -LiteralPath $FilePath)) {
        return $map
    }
    foreach ($rawLine in Get-Content -LiteralPath $FilePath) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith('#')) {
            continue
        }
        $eqIdx = $line.IndexOf('=')
        if ($eqIdx -le 0) {
            continue
        }
        $key = $line.Substring(0, $eqIdx).Trim()
        $val = $line.Substring($eqIdx + 1).Trim()
        if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
            $val = $val.Substring(1, $val.Length - 2)
        }
        $map[$key] = $val
    }
    return $map
}

function Invoke-BackfillForce {
    param([string]$RepoRoot)

    Write-Host '[meridian] Running --force 5-year real Yahoo Finance OHLCV backfill...' -ForegroundColor Cyan
    $pkgPath = Join-Path $RepoRoot 'package.json'
    $hasForceScript = $false
    if (Test-Path -LiteralPath $pkgPath) {
        $pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json
        if ($null -ne $pkg.scripts -and ($pkg.scripts.PSObject.Properties.Name -contains 'backfill:force')) {
            $hasForceScript = $true
        }
    }

    if ($hasForceScript) {
        & npm run backfill:force
    }
    else {
        & npm run backfill -w @meridian/backend -- --force
    }
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
}

function Start-BrowserOpenerJob {
    param(
        [string]$ProbeUrl,
        [string]$OpenUrl
    )

    return Start-Job -ScriptBlock {
        param($probe, $target)
        for ($i = 0; $i -lt 30; $i++) {
            try {
                $resp = Invoke-WebRequest -Uri $probe -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop
                if ($resp.StatusCode -lt 500) {
                    Start-Process $target
                    return
                }
            }
            catch {
                Start-Sleep -Milliseconds 500
            }
        }
    } -ArgumentList $ProbeUrl, $OpenUrl
}

$openerJob = $null

Push-Location $PSScriptRoot
try {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        throw 'Node.js (>= 22.0.0) was not found on PATH. Install Node.js 22+ and retry.'
    }

    $nodeVersion = (& node -v).Trim()
    if ($nodeVersion -match '^v(\d+)') {
        $major = [int]$Matches[1]
        if ($major -lt 22) {
            throw "Node.js >= 22.0.0 is required (found $nodeVersion)."
        }
    }

    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        throw 'npm (>= 10.0.0) was not found on PATH.'
    }

    $nodeModulesPath = Join-Path $PSScriptRoot 'node_modules'
    if (-not (Test-Path -LiteralPath $nodeModulesPath)) {
        Write-Host '[meridian] node_modules not found; installing workspace dependencies...' -ForegroundColor Yellow
        & npm install
        if ($LASTEXITCODE -ne 0) {
            exit $LASTEXITCODE
        }
    }

    if ($Smoke) {
        Write-Host '[meridian] Running full Meridian V2 verification smoke suite...' -ForegroundColor Cyan
        & node (Join-Path $PSScriptRoot 'scripts\smoke.mjs')
        exit $LASTEXITCODE
    }

    $envPath = Join-Path $PSScriptRoot '.env'
    $examplePath = Join-Path $PSScriptRoot '.env.example'
    if (-not (Test-Path -LiteralPath $envPath) -and (Test-Path -LiteralPath $examplePath)) {
        Copy-Item -LiteralPath $examplePath -Destination $envPath
        Write-Host '[meridian] Created .env from .env.example — configure GEMINI_API_KEY and DISCORD_BOT_TOKEN as needed.' -ForegroundColor Yellow
    }

    $envMap = Read-DotEnvMap -FilePath $envPath
    $effectiveHost = if ($PSBoundParameters.ContainsKey('HostAddress') -and $HostAddress) {
        $HostAddress
    }
    elseif ($envMap.ContainsKey('HOST') -and $envMap['HOST']) {
        $envMap['HOST']
    }
    else {
        '127.0.0.1'
    }

    $effectivePort = if ($PSBoundParameters.ContainsKey('Port')) {
        $Port
    }
    elseif ($envMap.ContainsKey('PORT') -and ($envMap['PORT'] -match '^\d+$')) {
        [int]$envMap['PORT']
    }
    else {
        4100
    }

    if ($Mode -eq 'dev') {
        if ($BackfillForce) {
            Invoke-BackfillForce -RepoRoot $PSScriptRoot
        }

        Write-Host "[meridian] Starting development mode (npm run dev)..." -ForegroundColor Cyan
        if ($Open) {
            $openerJob = Start-BrowserOpenerJob -ProbeUrl 'http://127.0.0.1:5173' -OpenUrl 'http://localhost:5173'
        }

        & npm run dev
        exit $LASTEXITCODE
    }

    # --- Production Single-Process Mode (-Mode prod) ---
    $sharedDistA = Join-Path $PSScriptRoot 'packages\shared\dist\src\index.js'
    $sharedDistB = Join-Path $PSScriptRoot 'packages\shared\dist\index.js'
    $backendDist = Join-Path $PSScriptRoot 'apps\backend\dist\index.js'
    $webDist = Join-Path $PSScriptRoot 'apps\web\dist\index.html'

    $needsBuild = $Rebuild -or
        (-not ((Test-Path -LiteralPath $sharedDistA) -or (Test-Path -LiteralPath $sharedDistB))) -or
        (-not (Test-Path -LiteralPath $backendDist)) -or
        (-not (Test-Path -LiteralPath $webDist))

    if ($needsBuild) {
        Write-Host '[meridian] Building @meridian/shared, @meridian/backend, and @meridian/web...' -ForegroundColor Cyan
        & npm run build -w @meridian/shared
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        & npm run build -w @meridian/backend
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        & npm run build -w @meridian/web
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    if ($BackfillForce) {
        Invoke-BackfillForce -RepoRoot $PSScriptRoot
    }

    $env:NODE_ENV = 'production'
    $env:HOST = $effectiveHost
    $env:PORT = [string]$effectivePort
    $env:SERVE_STATIC_WEB = 'true'
    if ([string]::IsNullOrWhiteSpace($env:NODE_OPTIONS)) {
        $env:NODE_OPTIONS = '--max-old-space-size=256'
    }

    $appUrl = "http://${effectiveHost}:${effectivePort}"
    $healthUrl = "${appUrl}/api/health"

    Write-Host ''
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host '  MERIDIAN V2 — SINGLE-PROCESS SERVER STARTING' -ForegroundColor Green
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host "  Mode:            prod (API + WS + Built PWA + Discord Sentinel)"
    Write-Host "  Web App & API:   $appUrl"
    Write-Host "  Health Probe:    $healthUrl"
    Write-Host "  Node Heap Cap:   $($env:NODE_OPTIONS)"
    Write-Host "  Tailscale PWA:   tailscale serve --bg --https=8443 $appUrl"
    Write-Host '  Stop Server:     Press Ctrl+C for graceful shutdown'
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host ''

    if ($Open) {
        $openerJob = Start-BrowserOpenerJob -ProbeUrl $healthUrl -OpenUrl $appUrl
    }

    & node (Join-Path $PSScriptRoot 'apps\backend\dist\index.js')
    exit $LASTEXITCODE
}
finally {
    if ($null -ne $openerJob) {
        Stop-Job -Job $openerJob -ErrorAction SilentlyContinue | Out-Null
        Remove-Job -Job $openerJob -Force -ErrorAction SilentlyContinue | Out-Null
    }
    Pop-Location
}
