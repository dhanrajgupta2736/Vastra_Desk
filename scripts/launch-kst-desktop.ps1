param(
  [switch]$NoWindow
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

$ExePath = Join-Path $ProjectRoot 'VastraDesk POS.exe'
if (-not (Test-Path $ExePath)) {
  & (Join-Path $ProjectRoot 'scripts\setup-windows-app.ps1') -DisableAutoStart | Out-Null
}

if (Test-Path $ExePath) {
  if ($NoWindow) {
    & $ExePath --no-window
  } else {
    Start-Process -FilePath $ExePath -WorkingDirectory $ProjectRoot
  }
  exit 0
}

Write-Error 'VastraDesk POS.exe could not be built.'
