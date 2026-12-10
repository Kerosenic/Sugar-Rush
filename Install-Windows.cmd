@echo off
rem Double-click to install Sugar Rush and create a desktop shortcut.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Install-Sugar-Rush.ps1"
if errorlevel 1 echo. & echo Installation failed. See the message above.
pause
