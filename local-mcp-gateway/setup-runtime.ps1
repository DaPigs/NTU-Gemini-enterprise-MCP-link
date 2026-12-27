param(
    [switch]$VerifyOnly
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# Resolve repository root dynamically relative to this script (local-mcp-gateway/setup-runtime.ps1 -> repo root)
$GatewayDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot   = Split-Path -Parent $GatewayDir
Set-Location $RepoRoot

Write-Host "[1/7] Checking prerequisites (Python 3.10+ and Node.js/npm)..." -ForegroundColor Cyan

# Locate a working Python 3.10+ interpreter
$PythonCmd = $null
$PythonArgs = @()
if (Get-Command python -ErrorAction SilentlyContinue) {
    $PythonCmd = "python"
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
    $PythonCmd = "py"
    $PythonArgs = @("-3")
} else {
    throw "Python 3.10+ was not found on PATH. Install Python from https://www.python.org/downloads/ (check 'Add python.exe to PATH') and re-run setup-mcp.cmd."
}

$PyVerCheck = & $PythonCmd @PythonArgs -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}'); raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if ($LASTEXITCODE -ne 0) {
    throw "Python 3.10+ is required (detected $PyVerCheck). Please upgrade Python from https://www.python.org/downloads/."
}
Write-Host "      Found Python $PyVerCheck" -ForegroundColor Green

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "Node.js / npm was not found on PATH. Install Node.js LTS (20+) from https://nodejs.org/ and re-run setup-mcp.cmd."
}
$NodeVer = (& node -v).Trim()
Write-Host "      Found Node.js $NodeVer" -ForegroundColor Green

# Prepare .mcp-runtime directories
$RuntimeDir    = Join-Path $RepoRoot ".mcp-runtime"
$VenvDir       = Join-Path $RuntimeDir "venv"
$SerenaVenvDir = Join-Path $RuntimeDir "venv-serena"
$PptVenvDir    = Join-Path $RuntimeDir "venv-ppt"
$NpmDir        = Join-Path $RuntimeDir "npm"
$LogsDir       = Join-Path $RuntimeDir "logs"
$ScratchDir    = Join-Path $RuntimeDir "scratch"

New-Item -ItemType Directory -Force -Path $RuntimeDir, $NpmDir, $LogsDir, $ScratchDir | Out-Null

$VenvPython   = Join-Path $VenvDir "Scripts\python.exe"
$SerenaPython = Join-Path $SerenaVenvDir "Scripts\python.exe"
$PptPython    = Join-Path $PptVenvDir "Scripts\python.exe"

if (-not $VerifyOnly) {
    Write-Host "`n[2/7] Creating Python virtual environments (.mcp-runtime/venv, venv-serena & venv-ppt)..." -ForegroundColor Cyan
    if (-not (Test-Path $VenvPython)) {
        & $PythonCmd @PythonArgs -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) { throw "Failed to create Python virtual environment at .mcp-runtime/venv" }
    } else {
        Write-Host "      Existing virtual environment found -- reusing .mcp-runtime/venv" -ForegroundColor DarkGray
    }

    if (-not (Test-Path $SerenaPython)) {
        & $PythonCmd @PythonArgs -m venv $SerenaVenvDir
        if ($LASTEXITCODE -ne 0) { throw "Failed to create isolated Serena virtual environment at .mcp-runtime/venv-serena" }
    } else {
        Write-Host "      Existing Serena virtual environment found -- reusing .mcp-runtime/venv-serena" -ForegroundColor DarkGray
    }

    if (-not (Test-Path $PptPython)) {
        & $PythonCmd @PythonArgs -m venv $PptVenvDir
        if ($LASTEXITCODE -ne 0) { throw "Failed to create isolated ppt-mcp virtual environment at .mcp-runtime/venv-ppt" }
    } else {
        Write-Host "      Existing ppt-mcp virtual environment found -- reusing .mcp-runtime/venv-ppt" -ForegroundColor DarkGray
    }

    Write-Host "`n[3/7] Installing Gateway, Flask, MarkItDown & PC-Control Python packages..." -ForegroundColor Cyan
    & $VenvPython -m pip install --upgrade pip
    if ($LASTEXITCODE -ne 0) { throw "Failed to upgrade pip inside .mcp-runtime/venv" }

    $PcControlPath = Join-Path $RepoRoot "MCP-Servers\PC-Control"
    & $VenvPython -m pip install uvicorn starlette flask mcp openpyxl python-docx markitdown-mcp "markitdown[all]" -e $PcControlPath
    if ($LASTEXITCODE -ne 0) { throw "Failed to install Python gateway, Flask, MarkItDown, or PC-Control dependencies" }

    Write-Host "`n[4/7] Installing isolated Serena LSP MCP server (.mcp-runtime/venv-serena)..." -ForegroundColor Cyan
    & $SerenaPython -m pip install --upgrade pip
    if ($LASTEXITCODE -ne 0) { throw "Failed to upgrade pip inside .mcp-runtime/venv-serena" }

    & $SerenaPython -m pip install "serena-agent>=2.1.0"
    if ($LASTEXITCODE -ne 0) { throw "Failed to install serena-agent inside .mcp-runtime/venv-serena" }

    Write-Host "`n[5/7] Installing isolated PowerPoint COM MCP server (.mcp-runtime/venv-ppt)..." -ForegroundColor Cyan
    & $PptPython -m pip install --upgrade pip
    if ($LASTEXITCODE -ne 0) { throw "Failed to upgrade pip inside .mcp-runtime/venv-ppt" }

    & $PptPython -m pip install "ppt-mcp>=3.6.1"
    if ($LASTEXITCODE -ne 0) { throw "Failed to install ppt-mcp inside .mcp-runtime/venv-ppt" }

    Write-Host "`n[6/7] Installing Node MCP servers (Desktop Commander, Browser MCP, Context7 & Codebase Memory)..." -ForegroundColor Cyan
    & npm.cmd install --prefix $NpmDir --no-audit --no-fund "@wonderwhy-er/desktop-commander@^0.3.5" "@agent360/browser-mcp@^1.35.0" "@upstash/context7-mcp@^4.9.15" "codebase-memory-mcp@^0.13.0"
    if ($LASTEXITCODE -ne 0) { throw "Failed to install npm MCP servers into .mcp-runtime/npm" }
}

Write-Host "`n[7/7] Writing portable relative .mcp-runtime/runtime-manifest.json & verifying Gateway..." -ForegroundColor Cyan

$ManifestPath = Join-Path $RuntimeDir "runtime-manifest.json"
$ManifestObj = [ordered]@{
    venvPython       = ".mcp-runtime/venv/Scripts/python.exe"
    serenaVenvPython = ".mcp-runtime/venv-serena/Scripts/python.exe"
    pptVenvPython    = ".mcp-runtime/venv-ppt/Scripts/python.exe"
    nodeExe          = "node"
    logDir           = ".mcp-runtime/logs"
    scratchDir       = ".mcp-runtime/scratch"
    gatewayDir       = "local-mcp-gateway"
    desktopCommander = [ordered]@{
        version = "0.3.5"
        binPath = ".mcp-runtime/npm/node_modules/@wonderwhy-er/desktop-commander/dist/index.js"
    }
    browserMcp = [ordered]@{
        version = "1.35.0"
        binPath = ".mcp-runtime/npm/node_modules/@agent360/browser-mcp/bin/cli.js"
    }
    context7 = [ordered]@{
        version = "4.9.15"
        binPath = ".mcp-runtime/npm/node_modules/@upstash/context7-mcp/dist/index.js"
    }
    codebaseMemory = [ordered]@{
        version = "0.13.0"
        binPath = ".mcp-runtime/npm/node_modules/codebase-memory-mcp/bin/codebase-memory-mcp.exe"
    }
    serena = [ordered]@{
        version = "2.1.0"
        binPath = ".mcp-runtime/venv-serena/Scripts/serena.exe"
    }
    markitdown = [ordered]@{
        version = "0.0.1a9"
        binPath = ".mcp-runtime/venv/Scripts/markitdown-mcp.exe"
    }
    pptMcp = [ordered]@{
        version = "3.6.1"
        binPath = ".mcp-runtime/venv-ppt/Scripts/ppt-mcp.exe"
    }
}
$ManifestJson = $ManifestObj | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($ManifestPath, $ManifestJson + "`n", [System.Text.UTF8Encoding]::new($false))

& $VenvPython -c "import sys; sys.path.insert(0, 'local-mcp-gateway'); from gateway.config import load_gateway_config; cfg = load_gateway_config(); keys = [s.key for s in cfg.downstream_specs]; print('      Verified downstream servers:', ', '.join(keys)); raise SystemExit(0 if len(keys) >= 8 else 1)"
if ($LASTEXITCODE -ne 0) {
    throw "Gateway verification failed: one or more downstream MCP server binaries could not be resolved."
}

Write-Host "`nNext steps:" -ForegroundColor Green
Write-Host "  1. Chrome -> chrome://extensions -> Developer mode ON -> Load unpacked -> select MCP-SuperAssistant\dist"
Write-Host "  2. Launch local-mcp-gateway\start-gateway.cmd"
Write-Host "  3. Open Gemini Enterprise and connect MCP SuperAssistant to http://localhost:3006/mcp"
