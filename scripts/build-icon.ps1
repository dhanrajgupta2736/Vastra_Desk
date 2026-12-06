param(
  [string]$SourcePng = "",
  [string]$OutIco = ""
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
if (-not $SourcePng) { $SourcePng = Join-Path $ProjectRoot 'public\pwa-512x512.png' }
if (-not $OutIco)    { $OutIco    = Join-Path $ProjectRoot 'public\vastradesk-pos.ico' }

if (-not (Test-Path $SourcePng)) {
  throw "Source PNG not found: $SourcePng"
}

Add-Type -AssemblyName System.Drawing

$srcImg = [System.Drawing.Image]::FromFile($SourcePng)
$sizes = @(16, 32, 48, 64, 256)
$frames = @()

try {
  foreach ($sz in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz)
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $gfx.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $gfx.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $gfx.Clear([System.Drawing.Color]::Transparent)
    $gfx.DrawImage($srcImg, 0, 0, $sz, $sz)
    $gfx.Dispose()

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()

    $frames += [PSCustomObject]@{
      Size  = $sz
      Bytes = $ms.ToArray()
    }
    $ms.Dispose()
  }
} finally {
  $srcImg.Dispose()
}

$outStream = New-Object System.IO.FileStream($OutIco, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($outStream)

try {
  # ICONDIR header (6 bytes)
  $bw.Write([UInt16]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]$frames.Count)

  $offset = 6 + (16 * $frames.Count)

  # Directory entries (16 bytes each)
  foreach ($frame in $frames) {
    $dimByte = if ($frame.Size -ge 256) { [byte]0 } else { [byte]$frame.Size }
    $bw.Write($dimByte)                   # width
    $bw.Write($dimByte)                   # height
    $bw.Write([byte]0)                    # color count
    $bw.Write([byte]0)                    # reserved
    $bw.Write([UInt16]1)                  # color planes
    $bw.Write([UInt16]32)                 # bits per pixel
    $bw.Write([UInt32]$frame.Bytes.Length)
    $bw.Write([UInt32]$offset)
    $offset += $frame.Bytes.Length
  }

  # Image PNG payloads
  foreach ($frame in $frames) {
    $bw.Write($frame.Bytes)
  }
} finally {
  $bw.Dispose()
  $outStream.Dispose()
}

# Verify Windows can parse the generated ICO cleanly
$icoCheck = New-Object System.Drawing.Icon($OutIco)
$icoCheck.Dispose()

Write-Output "Generated valid ICO ($($frames.Count) sizes) at: $OutIco"
