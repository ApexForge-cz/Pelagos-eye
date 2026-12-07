[CmdletBinding()]
param(
    [ValidateSet('Start', 'Stop', 'SyncFeeds', 'Status', 'Logs')][string]$Action = 'Start',
    [switch]$NoBrowser,
    [switch]$NoPause
)

& (Join-Path $PSScriptRoot 'launcher\run-oneclick.ps1') -Action $Action -NoBrowser:$NoBrowser -NoPause:$NoPause
