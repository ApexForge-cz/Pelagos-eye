[CmdletBinding()]
param(
    [ValidateSet('Start', 'Stop', 'SyncFeeds', 'Status', 'Logs')][string]$Action = 'Start',
    [switch]$NoBrowser,
    [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$runtimeDir = Join-Path $repoRoot '.oceanscope-runtime'
$apiPort = 8010
$webPort = 5173
$pgContainer = 'oceanscope-preview-pg'
$redisContainer = 'oceanscope-preview-redis'
$pgPort = 15434
$redisPort = 16380
$pgPassword = if ($env:OCEANSCOPE_LOCAL_PG_PASSWORD) { $env:OCEANSCOPE_LOCAL_PG_PASSWORD } else { 'local_preview_pw' }
$dbUrl = "postgresql+psycopg://oceanscope:${pgPassword}@127.0.0.1:$pgPort/oceanscope"
$redisUrl = "redis://127.0.0.1:$redisPort/0"
$repoRootEscaped = $repoRoot.Replace("'", "''")
$dbUrlEscaped = $dbUrl.Replace("'", "''")
$redisUrlEscaped = $redisUrl.Replace("'", "''")

function Write-Banner {
    Write-Host ''
    Write-Host '=========================================================================' -ForegroundColor DarkYellow
    Write-Host '  OceanScope Maritime Intelligence  |  One-Click Control Launcher' -ForegroundColor White
    Write-Host '=========================================================================' -ForegroundColor DarkYellow
    Write-Host "  Project : $repoRoot" -ForegroundColor Gray
    Write-Host "  Action  : $Action" -ForegroundColor Gray
    Write-Host ''
}

function Write-Step([string]$Tag, [string]$Message) {
    Write-Host "[$Tag] $Message" -ForegroundColor Cyan
}

function Invoke-NativeQuiet([string]$Exe, [string[]]$ArgsList) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & $Exe @ArgsList 2>&1 | Out-String
        return @{ Code = $LASTEXITCODE; Output = $out.Trim() }
    } catch {
        return @{ Code = 1; Output = $_.Exception.Message }
    } finally {
        $ErrorActionPreference = $prev
    }
}

function Test-DockerReady {
    $res = Invoke-NativeQuiet 'docker' @('info', '--format', '{{.ServerVersion}}')
    return ($res.Code -eq 0)
}

function Ensure-DockerRunning {
    Write-Step '1/6' 'Checking Docker Engine...'
    if (Test-DockerReady) {
        Write-Host '      [OK] Docker Engine is running.' -ForegroundColor Green
        return
    }
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Docker\Docker Desktop.exe')
    )
    $dockerExe = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
    if ($dockerExe) {
        Write-Host '      [WAIT] Starting Docker Desktop automatically...' -ForegroundColor Yellow
        Start-Process -FilePath $dockerExe
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Seconds 3
            if (Test-DockerReady) {
                Write-Host '      [OK] Docker Desktop is now ready.' -ForegroundColor Green
                return
            }
        }
        throw 'Docker Desktop did not finish starting within 180s. Wait for Engine running and retry.'
    }
    throw 'Docker Desktop is not running or not installed.'
}

function Wait-PostgresReady {
    for ($i = 0; $i -lt 30; $i++) {
        $ready = Invoke-NativeQuiet 'docker' @('exec', $pgContainer, 'pg_isready', '-U', 'oceanscope', '-d', 'oceanscope')
        if ($ready.Code -eq 0) { return }
        Start-Sleep -Seconds 1
    }
    throw "PostGIS container '$pgContainer' did not become ready within 30s."
}

function Ensure-DataInfra {
    Write-Step '2/6' 'Ensuring PostGIS & Redis containers (preserving existing data)...'
    $pgState = Invoke-NativeQuiet 'docker' @('inspect', '-f', '{{.State.Running}}', $pgContainer)
    if ($pgState.Code -ne 0) {
        $pgRun = Invoke-NativeQuiet 'docker' @(
            'run', '-d', '--name', $pgContainer,
            '-p', "127.0.0.1:${pgPort}:5432",
            '-v', 'oceanscope_preview_pgdata:/var/lib/postgresql/data',
            '-e', 'POSTGRES_USER=oceanscope',
            '-e', "POSTGRES_PASSWORD=$pgPassword",
            '-e', 'POSTGRES_DB=oceanscope',
            'postgis/postgis:17-3.5-alpine'
        )
        if ($pgRun.Code -ne 0) { throw "Failed to create PostGIS container: $($pgRun.Output)" }
        Wait-PostgresReady
        # Seed from existing compose DB if present (non-destructive read-only dump)
        $origPg = Invoke-NativeQuiet 'docker' @('inspect', '-f', '{{.State.Running}}', 'oceanscope-postgres-1')
        if ($origPg.Code -eq 0 -and $origPg.Output -eq 'true') {
            Write-Host '      [INFO] Cloning existing real datasets from oceanscope-postgres-1...' -ForegroundColor DarkCyan
            cmd /c "docker exec oceanscope-postgres-1 pg_dump -U oceanscope -d oceanscope --no-owner --no-privileges | docker exec -i $pgContainer psql -U oceanscope -d oceanscope >nul 2>&1"
            if ($LASTEXITCODE -ne 0) {
                Write-Host '      [WARN] Could not clone existing database dump; continuing with fresh schema.' -ForegroundColor Yellow
            }
        }
    } elseif ($pgState.Output -ne 'true') {
        $pgStart = Invoke-NativeQuiet 'docker' @('start', $pgContainer)
        if ($pgStart.Code -ne 0) { throw "Failed to start PostGIS container: $($pgStart.Output)" }
        Wait-PostgresReady
    }

    $redisState = Invoke-NativeQuiet 'docker' @('inspect', '-f', '{{.State.Running}}', $redisContainer)
    if ($redisState.Code -ne 0) {
        $redisRun = Invoke-NativeQuiet 'docker' @(
            'run', '-d', '--name', $redisContainer,
            '-p', "127.0.0.1:${redisPort}:6379",
            '-v', 'oceanscope_preview_redisdata:/data',
            'redis:8.2-alpine', 'redis-server', '--appendonly', 'yes'
        )
        if ($redisRun.Code -ne 0) { throw "Failed to create Redis container: $($redisRun.Output)" }
    } elseif ($redisState.Output -ne 'true') {
        $redisStart = Invoke-NativeQuiet 'docker' @('start', $redisContainer)
        if ($redisStart.Code -ne 0) { throw "Failed to start Redis container: $($redisStart.Output)" }
    }
    Write-Host "      [OK] PostGIS (:$pgPort) & Redis (:$redisPort) ready." -ForegroundColor Green
}

function Get-VenvPython {
    $venvPy = Join-Path $repoRoot 'apps\api\.venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $venvPy) { return $venvPy }
    throw "Backend virtualenv not found at $venvPy. Run 'uv sync' or 'python -m venv apps/api/.venv' first."
}

function Run-Migrations {
    Write-Step '3/6' 'Applying Alembic PostGIS schema migrations...'
    $alembic = Join-Path $repoRoot 'apps\api\.venv\Scripts\alembic.exe'
    $env:OCEANSCOPE_DATABASE_URL = $dbUrl
    Push-Location (Join-Path $repoRoot 'apps\api')
    try {
        & $alembic upgrade head
        if ($LASTEXITCODE -ne 0) { throw "alembic upgrade head exited with $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
    Write-Host '      [OK] Database schema is up to date.' -ForegroundColor Green
}

function Sync-OfficialFeeds {
    Write-Step '4/6' 'Syncing real official USGS 24h earthquakes & Open-Meteo marine forecast...'
    $py = Get-VenvPython
    $env:OCEANSCOPE_DATABASE_URL = $dbUrl
    Push-Location (Join-Path $repoRoot 'apps\api')
    try {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        & $py -m oceanscope_api.earthquakes.cli --code-revision 'launcher-sync' --feed day
        if ($LASTEXITCODE -eq 0) {
            Write-Host '      [OK] USGS 24h official earthquakes synced.' -ForegroundColor Green
        } else {
            Write-Host '      [WARN] USGS feed unreachable right now (existing status preserved).' -ForegroundColor Yellow
        }
        & $py -m oceanscope_api.ocean.cli --latitude 59.95 --longitude 25.00 --forecast-hours 24 --code-revision 'launcher-sync'
        if ($LASTEXITCODE -eq 0) {
            Write-Host '      [OK] Open-Meteo marine forecast synced.' -ForegroundColor Green
        } else {
            Write-Host '      [WARN] Open-Meteo unreachable right now.' -ForegroundColor Yellow
        }
        $ErrorActionPreference = $prev
    } finally {
        Pop-Location
    }
}

function Test-HttpOk([string]$Url) {
    try {
        $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
        return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
    } catch {
        return $false
    }
}

function Stop-ListeningPort([int]$Port) {
    try {
        $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        foreach ($c in $conns) {
            if ($c.OwningProcess -gt 4) {
                Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
            }
        }
    } catch {}
}

function Start-Services {
    if (-not (Test-Path -LiteralPath $runtimeDir)) {
        New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
    }

    Write-Step '5/6' "Starting FastAPI backend (:$apiPort) & Vite 3D frontend (:$webPort)..."

    if (-not (Test-HttpOk "http://127.0.0.1:$apiPort/health/ready")) {
        $apiScript = Join-Path $runtimeDir 'run-api.ps1'
        $apiLog = Join-Path $runtimeDir 'api.log'
        $apiErr = Join-Path $runtimeDir 'api.err.log'
        @"
`$envFile = Join-Path '$repoRootEscaped' '.env'
if (Test-Path -LiteralPath `$envFile) {
  Get-Content -LiteralPath `$envFile | Where-Object { `$_ -match '^\s*(PELYR_API_KEY|OCEANSCOPE_OPERATOR_TOKEN)=' } | ForEach-Object {
    `$p = `$_ -split '=', 2
    if (`$p.Length -eq 2) {
      `$k = `$p[0].Trim()
      `$v = `$p[1].Trim().Trim('"').Trim("'")
      if (`$v) { [Environment]::SetEnvironmentVariable(`$k, `$v, 'Process') }
    }
  }
}
`$env:OCEANSCOPE_ENVIRONMENT = 'development'
`$env:OCEANSCOPE_DATABASE_URL = '$dbUrlEscaped'
`$env:OCEANSCOPE_REDIS_URL = '$redisUrlEscaped'
`$env:OCEANSCOPE_CORS_ORIGINS = 'http://localhost:$webPort,http://127.0.0.1:$webPort'
`$env:OCEANSCOPE_LIVE_AIS_ORIGINS = 'http://localhost:$webPort,http://127.0.0.1:$webPort'
Set-Location -LiteralPath (Join-Path '$repoRootEscaped' 'apps\api')
& '.venv\Scripts\uvicorn.exe' oceanscope_api.main:app --host 127.0.0.1 --port $apiPort
"@ | Set-Content -LiteralPath $apiScript -Encoding UTF8
        $pApi = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$apiScript`"") -WindowStyle Hidden -RedirectStandardOutput $apiLog -RedirectStandardError $apiErr -PassThru
        Set-Content -LiteralPath (Join-Path $runtimeDir 'api.pid') -Value $pApi.Id
    }

    $webModules = Join-Path $repoRoot 'node_modules'
    if (-not (Test-Path -LiteralPath $webModules)) {
        Write-Host '      [INFO] Installing frontend dependencies (npm ci)...' -ForegroundColor Yellow
        Push-Location -LiteralPath $repoRoot
        try { npm ci } finally { Pop-Location }
    }

    if (-not (Test-HttpOk "http://127.0.0.1:$webPort/")) {
        $webScript = Join-Path $runtimeDir 'run-web.ps1'
        $webLog = Join-Path $runtimeDir 'web.log'
        $webErr = Join-Path $runtimeDir 'web.err.log'
        @"
`$env:VITE_API_PROXY_TARGET = 'http://127.0.0.1:$apiPort'
Set-Location -LiteralPath '$repoRootEscaped'
npm run dev --workspace @oceanscope/web -- --host 127.0.0.1 --port $webPort --strictPort
"@ | Set-Content -LiteralPath $webScript -Encoding UTF8
        $pWeb = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$webScript`"") -WindowStyle Hidden -RedirectStandardOutput $webLog -RedirectStandardError $webErr -PassThru
        Set-Content -LiteralPath (Join-Path $runtimeDir 'web.pid') -Value $pWeb.Id
    }

    Write-Step '6/6' 'Waiting for live health checks...'
    $apiOk = $false
    $webOk = $false
    for ($i = 0; $i -lt 30; $i++) {
        if (-not $apiOk) { $apiOk = Test-HttpOk "http://127.0.0.1:$apiPort/health/ready" }
        if (-not $webOk) { $webOk = Test-HttpOk "http://127.0.0.1:$webPort/" }
        if ($apiOk -and $webOk) { break }
        Start-Sleep -Seconds 1
    }

    if (-not $apiOk) { throw "Backend API did not become ready on :$apiPort. Check .oceanscope-runtime\api.err.log." }
    if (-not $webOk) { throw "Frontend UI did not become ready on :$webPort. Check .oceanscope-runtime\web.err.log." }

    Write-Host ''
    Write-Host '  [READY] OceanScope 3D Maritime Intelligence Platform is LIVE!' -ForegroundColor Green
    Write-Host "  Command Center : http://localhost:$webPort/" -ForegroundColor White
    Write-Host "  FastAPI Docs   : http://127.0.0.1:$apiPort/docs" -ForegroundColor Gray
    Write-Host ''
    if (-not $NoBrowser) {
        Start-Process "http://localhost:$webPort/"
    }
}

try {
    Write-Banner
    switch ($Action) {
        'Start' {
            Ensure-DockerRunning
            Ensure-DataInfra
            Run-Migrations
            Sync-OfficialFeeds
            Start-Services
        }
        'SyncFeeds' {
            Ensure-DockerRunning
            Ensure-DataInfra
            Sync-OfficialFeeds
        }
        'Stop' {
            Write-Step 'STOP' 'Stopping OceanScope backend & frontend safely (data preserved)...'
            foreach ($pidName in @('web.pid', 'api.pid')) {
                $pidFile = Join-Path $runtimeDir $pidName
                if (Test-Path -LiteralPath $pidFile) {
                    $rawPid = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
                    if ($rawPid -match '^\d+$') {
                        $null = Invoke-NativeQuiet 'taskkill.exe' @('/PID', $rawPid, '/T', '/F')
                    }
                    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
                }
            }
            Stop-ListeningPort $webPort
            Stop-ListeningPort $apiPort
            $null = Invoke-NativeQuiet 'docker' @('stop', $pgContainer, $redisContainer)
            Write-Host '      [OK] Services stopped safely. All PostgreSQL data is preserved.' -ForegroundColor Green
        }
        'Status' {
            Write-Step 'STATUS' 'Querying live system health...'
            try {
                $st = Invoke-RestMethod -Uri "http://127.0.0.1:$apiPort/system/status" -TimeoutSec 4
                $st | ConvertTo-Json -Depth 5
            } catch {
                Write-Host "Backend API (:$apiPort) is not reachable." -ForegroundColor Yellow
            }
        }
        'Logs' {
            foreach ($name in @('api.log', 'api.err.log', 'web.log', 'web.err.log')) {
                $p = Join-Path $runtimeDir $name
                if (Test-Path -LiteralPath $p) {
                    Write-Host "=== $name ===" -ForegroundColor Cyan
                    Get-Content -LiteralPath $p -Tail 25
                }
            }
        }
    }
} catch {
    Write-Host ''
    Write-Host "[ERROR] $($_.Exception.Message)" -ForegroundColor Red
    if (-not $NoPause) { Read-Host 'Press Enter to close' }
    exit 1
}

if (-not $NoPause) {
    Write-Host ''
    Read-Host 'Done. Press Enter to close this progress window'
}
