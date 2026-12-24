@echo off
cd /d "%~dp0"
call npm run dev -- --open
if errorlevel 1 pause
