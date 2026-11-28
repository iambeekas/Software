@echo off
title Lekha Accounting
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this again. & pause & exit /b)
if not exist node_modules (echo First start: installing components, this needs internet once... & call npm install --omit=dev || (pause & exit /b))
echo.
echo Keep this window open while people are working. Close it to stop Lekha.
node src\server.js
pause
