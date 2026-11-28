@echo off
cd /d "%~dp0"
if not exist node_modules call npm install --omit=dev
if not exist keys\private.pem node keygen.js
node server.js
pause
