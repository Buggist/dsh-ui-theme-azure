@echo off
rem ===========================================================================
rem  dsh-ui-theme-azure -- -Action Restore ALL desktop-shell patches
rem
rem  There is exactly ONE patch (tools/patch-desktop.mjs) with two channels:
rem    drag files out  -> window.__DSH_DRAG_OUT__       (file-drag)
rem    delete session  -> window.__DSH_SESSION_DELETE__  (session-delete)
rem  This file applies/removes BOTH in one go, from outside DSH.
rem
rem  It must run outside DSH because the agent session lives inside DSH:
rem  the moment DSH quits, the agent cannot keep working.
rem
rem  Log: tools\azure-patch.log
rem ===========================================================================
setlocal
title DSH patch: remove ALL (restore original app.asar)
cd /d "%~dp0.."

echo.
echo  ==========================================================
echo   DSH patch: remove ALL (restore original app.asar)
echo ==========================================================
echo.
echo   Quit DSH yourself when prompted (this window NEVER kills DSH).
echo   DSH is NOT reopened afterwards: open it yourself, or pass -Restart.
echo   Verifies the file is byte-identical to the backup.
echo.
if not exist "%~dp0azure-patch.ps1" (
  echo [FAILED] tools\azure-patch.ps1 is missing next to this file.
  pause
  exit /b 1
)
powershell -NoProfile -Command "$p='%~dp0azure-patch.ps1'; $b=[IO.File]::ReadAllBytes($p); if ($b.Length -lt 3 -or $b[0] -ne 0xEF) { $t=[IO.File]::ReadAllText($p,[Text.Encoding]::UTF8); [IO.File]::WriteAllText($p,$t,(New-Object Text.UTF8Encoding $true)); echo [fix] restored UTF-8 BOM on azure-patch.ps1 }"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0azure-patch.ps1" -Action Restore %*
set "CODE=%ERRORLEVEL%"
echo.
echo exit code: %CODE%
if not "%CODE%"=="0" (
  echo.
  echo [FAILED] see the output above and tools\azure-patch.log
)
pause
exit /b %CODE%