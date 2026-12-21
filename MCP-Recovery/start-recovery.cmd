@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8

if exist "..\.mcp-runtime\venv\Scripts\python.exe" (
    "..\.mcp-runtime\venv\Scripts\python.exe" app.py
) else (
    python app.py
)
pause
