@echo off
setlocal
cd /d "%~dp0"

echo ========================================================================
echo   Gemini Enterprise + MCP SuperAssistant — Runtime ^& MCP Server Setup
echo ========================================================================
echo.

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0local-mcp-gateway\setup-runtime.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
    echo [ERROR] Setup exited with code %EXIT_CODE%. Review the messages above.
) else (
    echo [DONE] All MCP runtime environments and servers are ready!
)
echo.
pause
exit /b %EXIT_CODE%
