param(
  [switch]$DisableAutoStart
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$VbsPath = Join-Path $ProjectRoot 'scripts\launch-kst-silent.vbs'
$IconPath = Join-Path $ProjectRoot 'public\vastradesk-pos.ico'
$WscriptExe = Join-Path $env:WINDIR 'System32\wscript.exe'

if (-not (Test-Path $IconPath)) {
  & (Join-Path $ProjectRoot 'scripts\build-icon.ps1')
}

$wsh = New-Object -ComObject WScript.Shell

function New-KstShortcut {
  param([string]$ShortcutPath, [string]$Description)
  $parentDir = Split-Path -Parent $ShortcutPath
  if (-not (Test-Path $parentDir)) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  $sc = $wsh.CreateShortcut($ShortcutPath)
  $sc.TargetPath = $WscriptExe
  $sc.Arguments = "//B //Nologo `"$VbsPath`""
  $sc.WorkingDirectory = $ProjectRoot
  $sc.IconLocation = "$IconPath,0"
  $sc.Description = $Description
  $sc.WindowStyle = 7
  $sc.Save()
}

$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VastraDesk POS.lnk'
$startMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\VastraDesk POS.lnk'
$startupLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\VastraDesk POS.lnk'

New-KstShortcut -ShortcutPath $desktopLnk -Description 'VastraDesk POS — VastraDesk Apparel Desktop App'
New-KstShortcut -ShortcutPath $startMenuLnk -Description 'VastraDesk POS — VastraDesk Apparel Desktop App'

if ($DisableAutoStart) {
  if (Test-Path $startupLnk) {
    Remove-Item $startupLnk -Force
  }
  Write-Output "Desktop & Start Menu shortcuts updated. Windows Auto-Start REMOVED ($startupLnk)."
} else {
  New-KstShortcut -ShortcutPath $startupLnk -Description 'VastraDesk POS — Auto-Start at Windows Login'
  Write-Output "Desktop shortcut created: $desktopLnk"
  Write-Output "Start Menu shortcut created: $startMenuLnk"
  Write-Output "Windows Auto-Start enabled: $startupLnk"
}
