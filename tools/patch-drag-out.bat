@echo off
setlocal
title DSH drag-out patch
cd /d "%~dp0.."

set "NODE=node"
where node >nul 2>nul
if errorlevel 1 (
  if exist "C:\Programming\nodejs\node.exe" (
    set "NODE=C:\Programming\nodejs\node.exe"
  ) else (
    echo.
    echo [ERROR] node.exe not found in PATH.
    echo         Install Node.js, or edit this .bat and set NODE to the full path.
    echo.
    pause
    exit /b 1
  )
)

echo.
echo == DSH desktop patch: drag files out ==
echo    Close DSH completely FIRST (including the tray icon).
echo.
echo using node: %NODE%
echo.

"%NODE%" "%~dp0patch-desktop.mjs" status
echo.
"%NODE%" "%~dp0patch-desktop.mjs" apply
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" goto failed

echo [OK] Patch applied. Start DSH again.
echo      If DSH fails to start, run restore-drag-out.bat in this folder.
echo.
pause
exit /b 0

:failed
echo [FAILED] exit code %CODE%
echo   - "EPERM" or "EBUSY" means DSH is still running: quit it fully, then run this again.
echo   - Anything else: run restore-drag-out.bat to roll back, then report the text above.
echo.
pause
exit /b %CODE%
