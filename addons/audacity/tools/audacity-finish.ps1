<#
.SYNOPSIS
  Name an Audacity export after its source and copy the source's tags and cover art onto it.

.DESCRIPTION
  Audacity discards embedded cover art on export and keeps only the tags it can edit.
  This takes the audio from the Audacity export (-Processed) and the metadata and cover
  from the original file (-Source), and writes "<source name><Suffix>.<export extension>"
  next to the source. Audio is copied, never re-encoded. Needs PowerShell 7.2+ (not the
  bundled Windows PowerShell 5.1) and ffmpeg on PATH.

  Cover art is carried over for mp3, flac, m4a and mp4, and needs ffprobe too (shipped with
  ffmpeg); without it only audio and tags are copied. Other containers keep their tags
  only (wav, ogg and opus have no portable attached-picture stream) and a warning is printed.

.EXAMPLE
  ./audacity-finish.ps1 -Source 'D:\Music\Song.mp3' -Processed 'D:\Export\Song.mp3'
  # -> D:\Music\Song_audacity.mp3

.EXAMPLE
  ./audacity-finish.ps1 'Song.flac' 'Export\Song.flac' -Suffix '' -Output 'Out\Song.flac'
#>
#Requires -Version 7.2
[CmdletBinding()]
param(
  [Parameter(Mandatory, Position = 0)][string]$Source,
  [Parameter(Mandatory, Position = 1)][string]$Processed,
  [string]$Output,
  [string]$Suffix = '_audacity',
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffmpeg) { throw 'ffmpeg not found on PATH.' }

$srcItem = Get-Item -LiteralPath $Source
$procItem = Get-Item -LiteralPath $Processed
$ext = $procItem.Extension.ToLowerInvariant()

if (-not $Output) {
  $Output = Join-Path $srcItem.DirectoryName ($srcItem.BaseName + $Suffix + $procItem.Extension)
}
$outFull = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)

# Walk the path and follow any link (junction, symlink) so aliases of one file compare equal.
function Resolve-RealPath([string]$Path) {
  $cur = [System.IO.Path]::GetPathRoot($Path)
  foreach ($part in $Path.Substring($cur.Length).Split([char[]]@('\', '/'), [StringSplitOptions]::RemoveEmptyEntries)) {
    $cur = Join-Path $cur $part
    $item = Get-Item -LiteralPath $cur -Force -ErrorAction SilentlyContinue
    if ($item -and $item.LinkTarget) {
      $target = $item.ResolveLinkTarget($true)
      if ($target) { $cur = $target.FullName }
    }
  }
  $cur
}
$outReal = Resolve-RealPath $outFull
foreach ($inPath in $srcItem.FullName, $procItem.FullName) {
  if (($outFull -ieq $inPath) -or ($outReal -ieq (Resolve-RealPath $inPath))) {
    throw "Output would overwrite an input: $outFull"
  }
}
if (Test-Path -LiteralPath $outFull -PathType Container) { throw "Output is a directory: $outFull" }
if ([System.IO.Path]::GetExtension($outFull) -ine $procItem.Extension) {
  throw "Output extension must match the export ($($procItem.Extension)); audio is copied, not converted: $outFull"
}
if ((Test-Path -LiteralPath $outFull) -and -not $Force) {
  throw "Output exists (use -Force): $outFull"
}

$coverExts = '.mp3', '.flac', '.m4a', '.mp4'
$withCover = $coverExts -contains $ext
if (-not $withCover) {
  Write-Warning "Cover art cannot be attached to $ext; copying tags only."
}

$tmp = Join-Path (Split-Path -Parent $outFull) ('.audacity-finish-' + [guid]::NewGuid().ToString('N') + $ext)
$ffArgs = @('-hide_banner', '-loglevel', 'error', '-nostdin', '-i', $procItem.FullName, '-i', $srcItem.FullName,
  '-map', '0:a', '-map_metadata', '1', '-map_metadata:s:a:0', '1:s:a:0')
if ($withCover) {
  # Only a stream flagged attached_pic is cover art; ordinary video (e.g. an mp4 source) is not copied.
  $cover = $null
  $ffprobe = Get-Command ffprobe -ErrorAction SilentlyContinue
  if ($ffprobe) {
    $probe = & $ffprobe.Source -v error -select_streams v -show_entries 'stream=index:stream_disposition=attached_pic' -of json $srcItem.FullName | ConvertFrom-Json
    $streams = if ($probe -and $probe.PSObject.Properties['streams']) { @($probe.streams) } else { @() }
    $cover = $streams | Where-Object { $_.disposition.attached_pic -eq 1 } | Select-Object -First 1
  } else {
    Write-Warning 'ffprobe not found; cover art skipped.'
  }
  if ($cover) { $ffArgs += @('-map', "1:$($cover.index)", '-disposition:v', 'attached_pic') }
}
$ffArgs += @('-c', 'copy')
if ($ext -eq '.mp3') { $ffArgs += @('-id3v2_version', '3') }
$ffArgs += @('-y', $tmp)

try {
  & $ffmpeg.Source @ffArgs
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg failed (exit $LASTEXITCODE)." }
  # Without -Force this fails if a concurrent run created the output after the check above.
  Move-Item -LiteralPath $tmp -Destination $outFull -Force:$Force
} finally {
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
}
Write-Output $outFull
