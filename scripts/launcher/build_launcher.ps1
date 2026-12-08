[CmdletBinding()]
param(
    [string]$OutputPath = ''
)

$ErrorActionPreference = 'Stop'
$launcherDir = $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $launcherDir)
if (-not $OutputPath) {
    $OutputPath = Join-Path $repoRoot 'OceanScope_Launcher.exe'
}

$cscCandidates = @(
    "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
$csc = $cscCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $csc) {
    throw 'Could not find .NET Framework 4.x csc.exe on this Windows host.'
}

$ico = Join-Path $launcherDir 'oceanscope.ico'
$genIcon = Join-Path $launcherDir 'generate_icon.py'
if (-not (Test-Path -LiteralPath $ico) -and (Test-Path -LiteralPath $genIcon)) {
    $py = Join-Path $repoRoot 'apps\api\.venv\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $py)) { $py = 'python' }
    Write-Host 'Generating OceanScope multi-resolution icon...' -ForegroundColor Cyan
    & $py $genIcon
}

$src = Join-Path $launcherDir 'OceanScopeLauncher.cs'
$args = @(
    '/nologo',
    '/target:winexe',
    '/optimize+',
    '/platform:anycpu',
    '/r:System.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    "/out:$OutputPath"
)
if (Test-Path -LiteralPath $ico) {
    $args += "/win32icon:$ico"
}
$args += $src

Write-Host "Compiling $OutputPath with $csc ..." -ForegroundColor Cyan
& $csc @args
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

$item = Get-Item -LiteralPath $OutputPath
Write-Host ("Built {0} ({1:N1} KB)" -f $item.FullName, ($item.Length / 1KB)) -ForegroundColor Green
