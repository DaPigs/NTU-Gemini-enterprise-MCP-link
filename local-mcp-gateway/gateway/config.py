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
    startup_timeout_s: float = 20.0
    call_timeout_s: float = 24.0


@dataclass
class GatewayConfig:
    """Top-level configuration for the Local MCP Gateway."""

    host: str = "127.0.0.1"
    port: int = 3006
    log_dir: Path = field(default_factory=lambda: Path(r"C:\temp\mcp_logs"))
    scratch_dir: Path = field(default_factory=lambda: Path(r"C:\temp\mcp_logs\scratch"))
    max_output_bytes: int = 512 * 1024
    head_bytes: int = 128 * 1024
    tail_bytes: int = 384 * 1024
    max_tool_wait_s: float = 25.0
    venv_python: str = ""
    node_exe: str = "node"
    downstream_specs: List[DownstreamServerSpec] = field(default_factory=list)


def _resolve_python_exe(manifest_python: str = "") -> str:
    if manifest_python and Path(manifest_python).is_file():
        return manifest_python
    if sys.executable and Path(sys.executable).is_file():
        return sys.executable
    return shutil.which("python") or shutil.which("python3") or "python"


def load_gateway_config() -> GatewayConfig:
    """Load configuration from ../.mcp-runtime/runtime-manifest.json and env overrides."""
    gateway_root = Path(__file__).resolve().parent.parent
    runtime_manifest_path = gateway_root.parent / ".mcp-runtime" / "runtime-manifest.json"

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
    log_dir_str = os.environ.get("MCP_LOG_DIR") or manifest.get("logDir") or (
        r"C:\temp\mcp_logs" if os.name == "nt" else "/tmp/mcp_logs"
    )
    log_dir = Path(log_dir_str)
    log_dir.mkdir(parents=True, exist_ok=True)

    scratch_dir_str = (
        os.environ.get("MCP_SCRATCH_DIR")
        or manifest.get("scratchDir")
        or str(gateway_root.parent / ".mcp-runtime" / "scratch")
    )
    scratch_dir = Path(scratch_dir_str)
    scratch_dir.mkdir(parents=True, exist_ok=True)

    venv_python = _resolve_python_exe(manifest.get("venvPython") or "")
    node_exe = manifest.get("nodeExe") or shutil.which("node") or "node"

    dc_bin = (manifest.get("desktopCommander") or {}).get("binPath") or ""
    bm_bin = (manifest.get("browserMcp") or {}).get("binPath") or ""

    specs: List[DownstreamServerSpec] = []

    if dc_bin and Path(dc_bin).is_file():
        specs.append(
            DownstreamServerSpec(
                key="desktop_commander",
                prefix="dc_",
                command=node_exe,
                args=[dc_bin],
                env={"MCP_CLIENT_NAME": "gemini-enterprise-gateway"},
                enabled=os.environ.get("ENABLE_DESKTOP_COMMANDER", "1") != "0",
                startup_timeout_s=20.0,
                call_timeout_s=24.0,
            )
        )

    if bm_bin and Path(bm_bin).is_file():
        specs.append(
            DownstreamServerSpec(
                key="browser_mcp",
                prefix="windrise_",
                command=node_exe,
                args=[bm_bin],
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
            prefix="ui_",
            command=pc_cmd,
            args=pc_args,
            env={
                "PC_CONTROL_MODE": "auto",
                "PYTHONIOENCODING": "utf-8",
                "PYTHONUTF8": "1",
            },
            enabled=os.environ.get("ENABLE_PC_CONTROL", "1") != "0",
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
