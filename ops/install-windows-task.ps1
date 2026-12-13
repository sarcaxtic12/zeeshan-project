<#
.SYNOPSIS
    Installs or removes a Windows Task Scheduler job for Meridian V2.

.DESCRIPTION
    Registers a lightweight single-process scheduled task that runs
    `node apps/backend/dist/index.js` at user logon (default) or system startup
    with battery-safe 24/7 server settings, V8 heap capping (`--max-old-space-size`),
    and automatic restart on failure.

.PARAMETER TaskName
    Scheduled task name (default: MeridianV2Server).

.PARAMETER Trigger
    When to start Meridian: 'Logon' (default, current user) or 'Startup'
    (requires elevated Administrator PowerShell).

.PARAMETER HostAddress
    Loopback or bind host seeded into .env if missing (default: 127.0.0.1).

.PARAMETER Port
    HTTP/WS port seeded into .env if missing (default: 4100).

.PARAMETER MaxOldSpaceMb
    V8 heap cap passed to Node via --max-old-space-size (default: 256).

.PARAMETER RepoPath
    Absolute path to the Meridian repository root (defaults to parent of ops/).

.PARAMETER Build
    Force building @meridian/shared, @meridian/backend, and @meridian/web before
    registering the scheduled task.

.PARAMETER StartNow
    Start the scheduled task immediately after registration.

.PARAMETER Uninstall
    Stop and remove the scheduled task if installed.

.EXAMPLE
    .\ops\install-windows-task.ps1 -Build -StartNow

.EXAMPLE
    .\ops\install-windows-task.ps1 -Trigger Startup -Port 4100

.EXAMPLE
    .\ops\install-windows-task.ps1 -Uninstall
#>

[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$TaskName = 'MeridianV2Server',

    [Parameter()]
    [ValidateSet('Logon', 'Startup')]
    [string]$Trigger = 'Logon',

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$HostAddress = '127.0.0.1',

    [Parameter()]
    [ValidateRange(1, 65535)]
    [int]$Port = 4100,

    [Parameter()]
    [ValidateRange(128, 2048)]
    [int]$MaxOldSpaceMb = 256,

    [Parameter()]
    [string]$RepoPath = (Split-Path -Parent $PSScriptRoot),

    [Parameter()]
    [switch]$Build,

    [Parameter()]
    [switch]$StartNow,

    [Parameter()]
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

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

function Ensure-EnvFile {
    param(
        [string]$RootPath,
        [string]$DefaultHost,
        [int]$DefaultPort
    )

    $envPath = Join-Path $RootPath '.env'
    $examplePath = Join-Path $RootPath '.env.example'

    if (-not (Test-Path -LiteralPath $envPath)) {
        if (Test-Path -LiteralPath $examplePath) {
            Copy-Item -LiteralPath $examplePath -Destination $envPath
            Write-Host "[meridian-task] Seeded .env from .env.example." -ForegroundColor Yellow
        }
        else {
            $defaults = @(
                'NODE_ENV=production',
                "HOST=$DefaultHost",
                "PORT=$DefaultPort",
                'SQLITE_PATH=./data/meridian.db',
                'SERVE_STATIC_WEB=true'
            ) -join [Environment]::NewLine
            Set-Content -LiteralPath $envPath -Value $defaults -Encoding UTF8
            Write-Host "[meridian-task] Created minimal .env with V2 production defaults." -ForegroundColor Yellow
        }
    }

    return (Read-DotEnvMap -FilePath $envPath)
}

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $existing) {
        Write-Host "[meridian-task] Scheduled task '$TaskName' is not installed." -ForegroundColor Yellow
        exit 0
    }

    if ($PSCmdlet.ShouldProcess($TaskName, 'Stop and unregister scheduled task')) {
        if ($existing.State -eq 'Running') {
            Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        }
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "[meridian-task] Removed scheduled task '$TaskName'." -ForegroundColor Green
    }
    exit 0
}

if ($Trigger -eq 'Startup' -and -not (Test-IsAdministrator)) {
    throw "Trigger 'Startup' requires an elevated Administrator PowerShell session. Re-run as Administrator or use '-Trigger Logon'."
}

$resolvedRepoPath = (Resolve-Path -LiteralPath $RepoPath).Path
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    throw 'Node.js (>= 22.0.0) was not found on PATH. Install Node.js 22+ and retry.'
}

$nodeVersion = (& $nodeCmd.Source -v).Trim()
if ($nodeVersion -match '^v(\d+)') {
    $major = [int]$Matches[1]
    if ($major -lt 22) {
        throw "Node.js >= 22.0.0 is required (found $nodeVersion)."
    }
}

$backendEntry = Join-Path $resolvedRepoPath 'apps\backend\dist\index.js'
$webEntry = Join-Path $resolvedRepoPath 'apps\web\dist\index.html'

if ($Build -or -not (Test-Path -LiteralPath $backendEntry) -or -not (Test-Path -LiteralPath $webEntry)) {
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        throw 'npm was not found on PATH; cannot build Meridian production bundles.'
    }

    Push-Location $resolvedRepoPath
    try {
        if (-not (Test-Path -LiteralPath (Join-Path $resolvedRepoPath 'node_modules'))) {
            Write-Host '[meridian-task] Installing workspace dependencies...' -ForegroundColor Cyan
            & npm install
            if ($LASTEXITCODE -ne 0) {
                exit $LASTEXITCODE
            }
        }

        Write-Host '[meridian-task] Building @meridian/shared, @meridian/backend, and @meridian/web...' -ForegroundColor Cyan
        & npm run build -w @meridian/shared
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        & npm run build -w @meridian/backend
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        & npm run build -w @meridian/web
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    finally {
        Pop-Location
    }
}

if (-not (Test-Path -LiteralPath $backendEntry)) {
    throw "Expected compiled entrypoint not found: $backendEntry"
}

$envMap = Ensure-EnvFile -RootPath $resolvedRepoPath -DefaultHost $HostAddress -DefaultPort $Port
$effectiveHost = if ($envMap.ContainsKey('HOST') -and $envMap['HOST']) { $envMap['HOST'] } else { $HostAddress }
$effectivePort = if ($envMap.ContainsKey('PORT') -and $envMap['PORT']) { $envMap['PORT'] } else { [string]$Port }

if ($envMap.ContainsKey('NODE_ENV') -and $envMap['NODE_ENV'] -ne 'production') {
    Write-Warning ".env currently sets NODE_ENV=$($envMap['NODE_ENV']). Set NODE_ENV=production and SERVE_STATIC_WEB=true in .env for single-process PWA serving."
}
if ($effectiveHost -ne $HostAddress -or $effectivePort -ne [string]$Port) {
    Write-Host "[meridian-task] Note: .env specifies HOST=$effectiveHost PORT=$effectivePort (server reads .env on startup)." -ForegroundColor Yellow
}

$nodeArgs = "--max-old-space-size=$MaxOldSpaceMb apps/backend/dist/index.js"
$action = New-ScheduledTaskAction `
    -Execute $nodeCmd.Source `
    -Argument $nodeArgs `
    -WorkingDirectory $resolvedRepoPath

$currentUser = "$env:USERDOMAIN\$env:USERNAME"
if ($Trigger -eq 'Startup') {
    $taskTrigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType S4U -RunLevel Limited
}
else {
    $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
}

# 24/7 server-friendly settings: no 72h execution timeout, battery-safe,
# below-normal priority (7), auto-restart up to 5 times every 1 minute.
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 5 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew `
    -Priority 7

$description = "Meridian V2 single-process personal financial news verification & market-impact PWA (http://${effectiveHost}:${effectivePort})."

if ($PSCmdlet.ShouldProcess($TaskName, "Register Windows Scheduled Task ($Trigger)")) {
    Register-ScheduledTask `
        -TaskName $TaskName `
        -Action $action `
        -Trigger $taskTrigger `
        -Principal $principal `
        -Settings $settings `
        -Description $description `
        -Force | Out-Null

    Write-Host ''
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host "  MERIDIAN V2 WINDOWS TASK INSTALLED: $TaskName" -ForegroundColor Green
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host "  Trigger:         $Trigger ($currentUser)"
    Write-Host "  Command:         `"$($nodeCmd.Source)`" $nodeArgs"
    Write-Host "  Working Dir:     $resolvedRepoPath"
    Write-Host "  Expected URL:    http://${effectiveHost}:${effectivePort}"
    Write-Host "  Tailscale PWA:   tailscale serve --bg --https=8443 http://${effectiveHost}:${effectivePort}"
    Write-Host "  Start Now:       Start-ScheduledTask -TaskName '$TaskName'"
    Write-Host "  Stop Task:       Stop-ScheduledTask -TaskName '$TaskName'"
    Write-Host "  Uninstall:       .\ops\install-windows-task.ps1 -TaskName '$TaskName' -Uninstall"
    Write-Host '======================================================================' -ForegroundColor Cyan

    if ($StartNow) {
        Write-Host "[meridian-task] Starting '$TaskName' now..." -ForegroundColor Cyan
        Start-ScheduledTask -TaskName $TaskName
        Start-Sleep -Seconds 2
        $info = Get-ScheduledTask -TaskName $TaskName
        Write-Host "[meridian-task] Current task state: $($info.State)" -ForegroundColor Green
    }
}
