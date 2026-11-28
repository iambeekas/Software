@echo off

set PATH=C:\Users\%USERNAME%\AppData\Roaming\fnm\node-versions\v22.23.5\installation;%PATH%

set LEKHA_DEV_LICENCE=1

cd /d "%~dp0office"

node src\server.js

pause
