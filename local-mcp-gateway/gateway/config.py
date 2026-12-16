"""Runtime configuration & downstream MCP engine discovery for Local MCP Gateway."""

from __future__ import annotations

import json
import os
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List


@dataclass
class DownstreamServerSpec:
    """Configuration for a stdio-backed downstream MCP server."""

    key: str
    prefix: str
    command: str
    args: List[str] = field(default_factory=list)
    env: Dict[str, str] = field(default_factory=dict)
    enabled: bool = True
    mutates_ui: bool = False
    startup_timeout_s: float = 20.0
    call_timeout_s: float = 24.0


_REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _resolve_repo_path(raw_path: str, repo_root: Path = _REPO_ROOT) -> Path:
    """Resolve a path string relative to repo_root when not already absolute."""
    expanded = Path(os.path.expandvars(raw_path)).expanduser()
    if expanded.is_absolute():
        return expanded.resolve()
    return (repo_root / expanded).resolve()


@dataclass
class GatewayConfig:
    """Top-level configuration for the Local MCP Gateway."""

    host: str = "127.0.0.1"
    port: int = 3006
    log_dir: Path = field(default_factory=lambda: _REPO_ROOT / ".mcp-runtime" / "logs")
    scratch_dir: Path = field(default_factory=lambda: _REPO_ROOT / ".mcp-runtime" / "scratch")
    max_output_bytes: int = 512 * 1024
    head_bytes: int = 128 * 1024
    tail_bytes: int = 384 * 1024
    max_tool_wait_s: float = 25.0
    venv_python: str = ""
    node_exe: str = "node"
    downstream_specs: List[DownstreamServerSpec] = field(default_factory=list)


def _resolve_python_exe(manifest_python: str = "", repo_root: Path = _REPO_ROOT) -> str:
    if manifest_python:
        cand = _resolve_repo_path(manifest_python, repo_root)
        if cand.is_file():
            return str(cand)
    default_venv_py = repo_root / ".mcp-runtime" / "venv" / (
        "Scripts/python.exe" if os.name == "nt" else "bin/python"
    )
    if default_venv_py.is_file():
        return str(default_venv_py.resolve())
    if sys.executable and Path(sys.executable).is_file():
        return sys.executable
    return shutil.which("python") or shutil.which("python3") or "python"


def _resolve_node_exe(manifest_node: str = "", repo_root: Path = _REPO_ROOT) -> str:
    if manifest_node and manifest_node not in ("node", "node.exe"):
        cand = _resolve_repo_path(manifest_node, repo_root)
        if cand.is_file():
            return str(cand)
    which_node = shutil.which("node")
    if which_node:
        return which_node
    if os.name == "nt":
        for env_key in ("ProgramFiles", "ProgramW6432", "LOCALAPPDATA"):
            base = os.environ.get(env_key)
            if base:
                cand = Path(base) / "nodejs" / "node.exe"
                if cand.is_file():
                    return str(cand)
    return "node"


def load_gateway_config() -> GatewayConfig:
    """Load configuration from ../.mcp-runtime/runtime-manifest.json using repo-relative paths."""
    gateway_root = Path(__file__).resolve().parent.parent
    repo_root = gateway_root.parent
    runtime_manifest_path = repo_root / ".mcp-runtime" / "runtime-manifest.json"

    manifest: dict = {}
    if runtime_manifest_path.is_file():
        try:
            manifest = json.loads(runtime_manifest_path.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    host = os.environ.get("MCP_GATEWAY_HOST", "127.0.0.1")
    port = int(os.environ.get("MCP_GATEWAY_PORT", "3006"))
    max_output_bytes = max(4096, int(os.environ.get("MCP_MAX_OUTPUT_BYTES", str(512 * 1024))))
    head_bytes = max(1024, max_output_bytes // 4)
    tail_bytes = max(2048, max_output_bytes - head_bytes)

    log_dir_raw = os.environ.get("MCP_LOG_DIR") or manifest.get("logDir") or ".mcp-runtime/logs"
    log_dir = _resolve_repo_path(log_dir_raw, repo_root)
    log_dir.mkdir(parents=True, exist_ok=True)

    scratch_dir_raw = os.environ.get("MCP_SCRATCH_DIR") or manifest.get("scratchDir") or ".mcp-runtime/scratch"
    scratch_dir = _resolve_repo_path(scratch_dir_raw, repo_root)
    scratch_dir.mkdir(parents=True, exist_ok=True)

    venv_python = _resolve_python_exe(manifest.get("venvPython") or "", repo_root)
    node_exe = _resolve_node_exe(manifest.get("nodeExe") or "", repo_root)

    dc_bin_raw = (
        (manifest.get("desktopCommander") or {}).get("binPath")
        or ".mcp-runtime/npm/node_modules/@wonderwhy-er/desktop-commander/dist/index.js"
    )
    bm_bin_raw = (
        (manifest.get("browserMcp") or {}).get("binPath")
        or ".mcp-runtime/npm/node_modules/@agent360/browser-mcp/bin/cli.js"
    )
    dc_bin = _resolve_repo_path(dc_bin_raw, repo_root)
    bm_bin = _resolve_repo_path(bm_bin_raw, repo_root)

    specs: List[DownstreamServerSpec] = []

    if dc_bin.is_file():
        specs.append(
            DownstreamServerSpec(
                key="desktop_commander",
                prefix="dc_",
                command=node_exe,
                args=[str(dc_bin)],
                env={"MCP_CLIENT_NAME": "gemini-enterprise-gateway"},
                enabled=os.environ.get("ENABLE_DESKTOP_COMMANDER", "1") != "0",
                startup_timeout_s=20.0,
                call_timeout_s=24.0,
            )
        )

    if bm_bin.is_file():
        specs.append(
            DownstreamServerSpec(
                key="browser_mcp",
                prefix="agent360_",
                command=node_exe,
                args=[str(bm_bin)],
                env={},
                enabled=os.environ.get("ENABLE_BROWSER_MCP", "1") != "0",
                startup_timeout_s=20.0,
                call_timeout_s=24.0,
            )
        )

    # VortexJer/PC-Control: MUST run with PC_CONTROL_MODE=auto outside Claude Code
    # so it never hangs waiting on Claude Code follow-mode hooks.
    pc_control_script = Path(venv_python).parent / (
        "pc-control-mcp.exe" if os.name == "nt" else "pc-control-mcp"
    )
    pc_cmd = str(pc_control_script) if pc_control_script.is_file() else venv_python
    pc_args: List[str] = (
        []
        if pc_control_script.is_file()
        else ["-c", "from pc_control.server import main; main()"]
    )
    specs.append(
        DownstreamServerSpec(
            key="pc_control",
            prefix="pcc_",
            command=pc_cmd,
            args=pc_args,
            env={
                "PC_CONTROL_MODE": "auto",
                "PYTHONIOENCODING": "utf-8",
                "PYTHONUTF8": "1",
            },
            enabled=os.environ.get("ENABLE_PC_CONTROL", "1") != "0",
            mutates_ui=True,
            startup_timeout_s=25.0,
            call_timeout_s=24.0,
        )
    )

    return GatewayConfig(
        host=host,
        port=port,
        log_dir=log_dir,
        scratch_dir=scratch_dir,
        max_output_bytes=max_output_bytes,
        head_bytes=head_bytes,
        tail_bytes=tail_bytes,
        venv_python=venv_python,
        node_exe=node_exe,
        downstream_specs=specs,
    )
