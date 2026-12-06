param(
  [switch]$DisableAutoStart
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$CsPath = Join-Path $ProjectRoot 'scripts\KstLauncher.cs'
$ExePath = Join-Path $ProjectRoot 'VastraDesk POS.exe'
$IconPath = Join-Path $ProjectRoot 'public\vastradesk.ico'

if (-not (Test-Path $IconPath)) {
  & (Join-Path $ProjectRoot 'scripts\build-icon.ps1')
}

$cscCandidates = @(
  "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
$cscExe = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($cscExe -and (Test-Path $CsPath)) {
  Get-Process -Name 'VastraDesk POS' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 150

  & $cscExe /nologo /target:winexe /optimize+ /reference:System.Drawing.dll "/win32icon:$IconPath" "/out:$ExePath" "$CsPath"
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to compile VastraDesk POS.exe launcher (exit $LASTEXITCODE)"
  }
}

$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VastraDesk POS.lnk'
$startMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\VastraDesk POS.lnk'
$startupLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\VastraDesk POS.lnk'

function New-KstShortcut {
  param([string]$ShortcutPath, [string]$Description)
  if (Test-Path $ExePath) {
    $proc = Start-Process -FilePath $ExePath -ArgumentList @('--create-shortcut', "`"$ShortcutPath`"", "`"$Description`"") -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
      throw "Shortcut creation failed for $ShortcutPath (exit $($proc.ExitCode))"
    }
    return
  }
  $wsh = New-Object -ComObject WScript.Shell
  $VbsPath = Join-Path $ProjectRoot 'scripts\launch-kst-silent.vbs'
  $WscriptExe = Join-Path $env:WINDIR 'System32\wscript.exe'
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

New-KstShortcut -ShortcutPath $desktopLnk -Description 'VastraDesk POS — VastraDesk Apparel Desktop App'
New-KstShortcut -ShortcutPath $startMenuLnk -Description 'VastraDesk POS — VastraDesk Apparel Desktop App'

$pinnedDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
$pinnedApp = Join-Path $pinnedDir 'VastraDesk POS.lnk'
if (Test-Path $pinnedApp) {
  New-KstShortcut -ShortcutPath $pinnedApp -Description 'VastraDesk POS — VastraDesk Apparel Desktop App'
}

if ($DisableAutoStart) {
  if (Test-Path $startupLnk) {
    Remove-Item $startupLnk -Force
  }
  Write-Output "Native launcher compiled ($ExePath). Desktop & Start Menu shortcuts updated. Windows Auto-Start REMOVED."
} else {
  if (Test-Path $ExePath) {
    New-KstShortcut -ShortcutPath $startupLnk -Description 'VastraDesk POS — Auto-Start at Windows Login'
  }
  Write-Output "Native launcher compiled: $ExePath"
  Write-Output "Desktop shortcut created: $desktopLnk"
  Write-Output "Start Menu shortcut created: $startMenuLnk"
  Write-Output "Windows Auto-Start enabled: $startupLnk"
}
