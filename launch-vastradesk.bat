@echo off
title VastraDesk POS - VastraDesk Apparel
cd /d "%~dp0"
if exist "%~dp0VastraDesk POS.exe" (
  start "" "%~dp0VastraDesk POS.exe"
  exit /b 0
)
if exist "%~dp0scripts\launch-kst-silent.vbs" (
  wscript.exe //B //Nologo "%~dp0scripts\launch-kst-silent.vbs"
  exit /b 0
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\launch-kst-desktop.ps1"
