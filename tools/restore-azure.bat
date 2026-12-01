@echo off
rem ===========================================================================
rem  DSH desktop patch rollback (drag files out + delete sessions)
rem
rem  Double-click this file. It waits for DSH to quit, restores the original
rem  app.asar from app.asar.bak-drag-out, then starts DSH again.
rem
rem  Log: tools\restore-azure.log
rem ===========================================================================
setlocal
title DSH restore: drag-out + session-delete
cd /d "%~dp0.."

echo.
echo  ==========================================================
echo   DSH desktop rollback: drag-out + session-delete
echo.
echo   This window will close DSH, restore the original app.asar,
echo   then reopen DSH automatically if the restore succeeds.
echo  ==========================================================
echo.
echo   After you press a key: quit DSH from its tray menu.
echo   The script waits for that, then continues on its own.
echo.
pause

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore-azure.ps1" %*
set "CODE=%ERRORLEVEL%"
echo.
echo exit code: %CODE%
if not "%CODE%"=="0" (
  echo.
  echo [FAILED] see the output above and tools\restore-azure.log
  echo          DSH was NOT reopened automatically.
)
pause
exit /b %CODE%
