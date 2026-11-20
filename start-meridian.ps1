[CmdletBinding()]
param(
    [switch]$Open,
    [switch]$Smoke
)

$ErrorActionPreference = 'Stop'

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
    if (-not (Test-Path $nodeModulesPath)) {
        Write-Host '[meridian] node_modules not found; installing workspace dependencies...' -ForegroundColor Yellow
        & npm install
        if ($LASTEXITCODE -ne 0) {
            exit $LASTEXITCODE
        }
    }

    if ($Smoke) {
        Write-Host '[meridian] Running full Meridian verification smoke suite...' -ForegroundColor Cyan
        & node (Join-Path $PSScriptRoot 'scripts\smoke.mjs')
        exit $LASTEXITCODE
    }

    $quickstartArgs = @((Join-Path $PSScriptRoot 'scripts\quickstart.mjs'))
    if ($Open) {
        $quickstartArgs += '--open'
    }

    & node @quickstartArgs
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
