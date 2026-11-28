@echo off

echo Starting Lekha...
echo.

set PATH=C:\Users\bikas\AppData\Roaming\fnm\node-versions\v22.23.5\installation;%PATH%

set LEKHA_DEV_LICENCE=1

cd /d "%~dp0office"

echo Current folder:
cd

echo.
node -v

echo.
node src\server.js

pause
