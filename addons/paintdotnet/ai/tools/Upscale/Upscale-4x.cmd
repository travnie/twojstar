@echo off
if "%~1"=="" (echo Drag an image onto this file. & pause & exit /b 2)
"%~dp0PaintDotNetAIUpscale.exe" "%~1" 4
pause
