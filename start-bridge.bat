@echo off
title Pluga Bridge Server
cd /d "%~dp0"
echo ========================================================
echo   Starting Pluga Bridge (Photoshop x Chrome)
echo   WebSocket: ws://127.0.0.1:49274
echo ========================================================
echo.

if not exist "packages\bridge\dist\cli.js" (
  echo [Pluga] Building bridge components first...
  call npm run build:protocol
  call npm run build:bridge
  echo.
)

npm run dev:bridge
pause
