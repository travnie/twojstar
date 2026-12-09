@echo off
setlocal

if /I "%~1"=="classic-standard" (
  set "PDN_INSTALL_KIND=classic-standard"
  set "PDN_ELEVATED=1"
)
if /I "%~1"=="classic-custom" (
  set "PDN_INSTALL_KIND=classic-custom"
  set "PDN_ELEVATED=1"
)

if not defined PDN_INSTALL_KIND (
  echo Paint.NET ICO FileType installer
  echo.
  echo [1] Classic Paint.NET ^(Program Files^)
  echo [2] Microsoft Store Paint.NET ^(Documents^)
  echo [3] Classic Paint.NET ^(custom folder^)
  choice /C 123 /N /M "Choose installation type [1/2/3]: "
  if errorlevel 3 (
    set "PDN_INSTALL_KIND=classic-custom"
  ) else if errorlevel 2 (
    set "PDN_INSTALL_KIND=store"
  ) else (
    set "PDN_INSTALL_KIND=classic-standard"
  )
)

if /I not "%PDN_INSTALL_KIND%"=="store" if not defined PDN_ELEVATED (
  set "PDN_INSTALLER=%~f0"
  set "PDN_CHILD_ARG=%PDN_INSTALL_KIND%"
  echo Requesting administrator permission for the Classic Paint.NET install...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; try { $p = Start-Process -FilePath $env:PDN_INSTALLER -ArgumentList $env:PDN_CHILD_ARG -Verb RunAs -Wait -PassThru; exit $p.ExitCode } catch { Write-Error $_; exit 1 }"
  if errorlevel 1 (
    echo Administrator elevation was cancelled or installation failed.
    exit /b 1
  )
  exit /b 0
)

if /I "%PDN_INSTALL_KIND%"=="classic-custom" if not defined PDN_CLASSIC_DIR (
  set /p "PDN_CLASSIC_DIR=Classic Paint.NET folder (without quotes): "
  if not defined PDN_CLASSIC_DIR (
    echo Classic Paint.NET folder is required.
    exit /b 1
  )
)

echo.
echo Requires stable Paint.NET 5.2 or newer.
rem Paint.NET native file and package versions encode 5.2.x as 5.20x (5.0.x as 5.x).
set "PDN_ICO_SOURCE=%~dp0Paint.NET-5.2+\IcoFileType.Modern.dll"
set "PDN_ICO_OTHER=IcoFileType.Modern.Compat.dll"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; if (Get-Process -Name paintdotnet -ErrorAction SilentlyContinue) { throw 'Close Paint.NET before installing.' }; $kind = $env:PDN_INSTALL_KIND; $supportedVersion = { param([version]$ver) $ver -ge [version]'5.200.0.0' }; $supportedClassic = { param([string]$folder) $exe = Join-Path $folder 'paintdotnet.exe'; if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { return $false }; $v = (Get-Item -LiteralPath $exe).VersionInfo; return (-not $v.IsPreRelease -and (& $supportedVersion ([version]::new($v.FileMajorPart,$v.FileMinorPart,$v.FileBuildPart,$v.FilePrivatePart)))) }; if ($kind -eq 'store') { $pkg = Get-AppxPackage -Name 'dotPDNLLC.paint.net' | Sort-Object { [version]$_.Version } -Descending | Select-Object -First 1; if (-not $pkg -or -not (& $supportedVersion ([version]$pkg.Version))) { throw 'Stable Paint.NET 5.2 or newer is required. Update Paint.NET first.' }; $target = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Paint.NET App Files\FileTypes' } else { if ($kind -eq 'classic-custom') { $classic = $env:PDN_CLASSIC_DIR } else { $roots = @([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles), [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFilesX86)) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique; $classic = $roots | ForEach-Object { Join-Path $_ 'paint.net' } | Where-Object { & $supportedClassic $_ } | Select-Object -First 1; if (-not $classic) { throw 'Supported stable Paint.NET 5.2+ was not found in Program Files. Update or choose the custom-folder option.' } }; if ([string]::IsNullOrWhiteSpace($classic)) { throw 'Classic Paint.NET folder is required.' }; $classic = [IO.Path]::GetFullPath($classic.Trim()); if (-not (Test-Path -LiteralPath (Join-Path $classic 'paintdotnet.exe') -PathType Leaf)) { throw 'The selected folder does not contain paintdotnet.exe.' }; if (-not (& $supportedClassic $classic)) { throw 'Stable Paint.NET 5.2 or newer is required. Update Paint.NET first.' }; $target = Join-Path $classic 'FileTypes' }; New-Item -ItemType Directory -Force -Path $target | Out-Null; $installed = Join-Path $target ([IO.Path]::GetFileName($env:PDN_ICO_SOURCE)); Copy-Item -LiteralPath $env:PDN_ICO_SOURCE -Destination $installed -Force; if (-not (Test-Path -LiteralPath $installed -PathType Leaf)) { throw 'Installation verification failed.' }; $other = Join-Path $target $env:PDN_ICO_OTHER; if (Test-Path -LiteralPath $other) { Remove-Item -LiteralPath $other -Force }; foreach ($oldName in @('Travny.PaintDotNet.IcoFileType.dll','Travny.PaintDotNet.IcoFileType.Modern.dll')) { $oldDll = Join-Path $target $oldName; if (Test-Path -LiteralPath $oldDll -PathType Leaf) { Remove-Item -LiteralPath $oldDll -Force } }; Unblock-File -LiteralPath $installed -ErrorAction SilentlyContinue; Write-Host ('Installed to ' + $installed)"
if errorlevel 1 (
  echo Installation failed.
  pause
  exit /b 1
)
echo.
echo Restart Paint.NET to load the plugin.
echo Portable Paint.NET users should copy IcoFileType.Modern.dll to the portable FileTypes folder instead.
pause
exit /b 0
