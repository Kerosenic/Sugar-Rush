@echo off
rem Double-click to run Sugar Rush from the source code with live reload.
rem Every file you save in VS Code shows up in the app immediately. Close this window to stop.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Launch-Sugar-Rush-Live.ps1"
if errorlevel 1 echo. & echo Sugar Rush Live stopped with an error. See the message above. & pause
