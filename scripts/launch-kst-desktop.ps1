param(
  [switch]$NoWindow
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

function Test-LocalPort {
  param([string]$TargetHost, [int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect($TargetHost, $Port, $null, $null)
    $ok = $async.AsyncWaitHandle.WaitOne(250, $false)
    if ($ok -and $client.Connected) {
      $client.EndConnect($async)
      $client.Dispose()
      return $true
    }
    $client.Dispose()
    return $false
  } catch {
    return $false
  }
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } elseif (Test-Path "$env:ProgramFiles\nodejs\node.exe") { "$env:ProgramFiles\nodejs\node.exe" } else { "node" }
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
$npmExe = if ($npmCmd) { $npmCmd.Source } elseif (Test-Path "$env:ProgramFiles\nodejs\npm.cmd") { "$env:ProgramFiles\nodejs\npm.cmd" } else { "npm.cmd" }

# 1. Ensure production build exists
$distIndex = Join-Path $ProjectRoot 'dist\index.html'
if (-not (Test-Path $distIndex)) {
  Start-Process -FilePath $npmExe -ArgumentList 'run', 'build' -WorkingDirectory $ProjectRoot -Wait -WindowStyle Hidden
}

# 2. Ensure local Print + WhatsApp Bridge (127.0.0.1:17440) is running silently
if (-not (Test-LocalPort '127.0.0.1' 17440)) {
  $bridgeOut = Join-Path $ProjectRoot '.kst-bridge.out.log'
  $bridgeErr = Join-Path $ProjectRoot '.kst-bridge.err.log'
  Start-Process -FilePath $nodeExe `
    -ArgumentList 'server\printBridge.mjs' `
    -WorkingDirectory $ProjectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $bridgeOut `
    -RedirectStandardError $bridgeErr | Out-Null

  for ($i = 0; $i -lt 20; $i++) {
    if (Test-LocalPort '127.0.0.1' 17440) { break }
    Start-Sleep -Milliseconds 250
  }
}

# 3. Ensure Vite preview server (127.0.0.1:5173) is running silently
if (-not (Test-LocalPort '127.0.0.1' 5173)) {
  $webOut = Join-Path $ProjectRoot '.kst-web.out.log'
  $webErr = Join-Path $ProjectRoot '.kst-web.err.log'
  Start-Process -FilePath $nodeExe `
    -ArgumentList 'node_modules\vite\bin\vite.js', 'preview', '--port', '5173', '--host', '--strictPort' `
    -WorkingDirectory $ProjectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $webOut `
    -RedirectStandardError $webErr | Out-Null

  for ($i = 0; $i -lt 60; $i++) {
    if (Test-LocalPort '127.0.0.1' 5173) { break }
    Start-Sleep -Milliseconds 250
  }
}

if ($NoWindow) { exit 0 }

# 4. Open standalone desktop app window (Edge App Mode preferred)
$appUrl = 'http://localhost:5173'
$profileDir = Join-Path $ProjectRoot '.kst-app-profile'
$edgePaths = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$chromePaths = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
)

$edgeExe = $edgePaths | Where-Object { Test-Path $_ } | Select-Object -First 1
$chromeExe = $chromePaths | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($edgeExe) {
  Start-Process -FilePath $edgeExe -ArgumentList "--app=$appUrl", "--user-data-dir=`"$profileDir`"", '--start-maximized'
} elseif ($chromeExe) {
  Start-Process -FilePath $chromeExe -ArgumentList "--app=$appUrl", "--user-data-dir=`"$profileDir`"", '--start-maximized'
} else {
  Start-Process $appUrl
}
