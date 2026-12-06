@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-windows-app.ps1" -DisableAutoStart
echo.
echo Windows Auto-Start disabled for VastraDesk POS (Desktop icon kept).
pause
