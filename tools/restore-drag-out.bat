@echo off
setlocal
title DSH drag-out rollback
cd /d "%~dp0.."

set "NODE=node"
where node >nul 2>nul
if errorlevel 1 (
  if exist "C:\Programming\nodejs\node.exe" (
    set "NODE=C:\Programming\nodejs\node.exe"
  ) else (
    echo.
    echo [ERROR] node.exe not found in PATH.
    echo.
    pause
    exit /b 1
  )
)

echo.
echo == DSH desktop patch: rollback ==
echo    Close DSH completely FIRST (including the tray icon).
echo.
"%NODE%" "%~dp0patch-desktop.mjs" restore
set "CODE=%ERRORLEVEL%"
echo.
"%NODE%" "%~dp0patch-desktop.mjs" status
echo.
if not "%CODE%"=="0" (
  echo [FAILED] rollback exit code %CODE%
  echo   - "EPERM" or "EBUSY" means DSH is still running: quit it fully, then run this again.
) else (
  echo [OK] Rolled back. Start DSH again.
)
echo.
pause
