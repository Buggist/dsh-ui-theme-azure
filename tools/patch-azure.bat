@echo off
rem ===========================================================================
rem  DSH desktop patch launcher (drag files out + delete sessions)
rem
rem  Why this exists: the agent session that would normally run the patch lives
rem  INSIDE DSH. Quitting DSH kills it. So this launcher -- running outside DSH --
rem  waits for DSH to quit, applies the patch, then starts DSH again.
rem
rem  Double-click this file. All logic and all Chinese messages live in
rem  patch-azure.ps1 (kept ASCII here so cmd.exe cannot garble anything).
rem
rem  Log: tools\patch-azure.log
rem ===========================================================================
setlocal
title DSH patch: drag-out + session-delete
cd /d "%~dp0.."

echo.
echo  ==========================================================
echo   DSH desktop patch: drag-out + session-delete
echo.
echo   This window will close DSH, apply the patch, then reopen
echo   DSH automatically. Your session is NOT lost - it just
echo   gets closed once and you come back to it.
echo  ==========================================================
echo.
echo   After you press a key: quit DSH from its tray menu.
echo   The script waits for that, then continues on its own.
echo.
pause

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0patch-azure.ps1"
set "CODE=%ERRORLEVEL%"
echo.
echo exit code: %CODE%
if not "%CODE%"=="0" (
  echo.
  echo [FAILED] see the output above and tools\patch-azure.log
  echo          rollback: double-click tools\restore-drag-out.bat
)
pause
exit /b %CODE%
