@echo off
setlocal
cd /d "%~dp0"
set "VENV_PY=%~dp0..\.mcp-runtime\venv\Scripts\python.exe"
if exist "%VENV_PY%" (
    "%VENV_PY%" "%~dp0run_gateway.py" %*
) else (
    python "%~dp0run_gateway.py" %*
)
