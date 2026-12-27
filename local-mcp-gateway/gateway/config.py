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
    excluded_tools: List[str] = field(default_factory=list)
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

    serena_py_raw = manifest.get("serenaVenvPython") or (
        ".mcp-runtime/venv-serena/Scripts/python.exe"
        if os.name == "nt"
        else ".mcp-runtime/venv-serena/bin/python"
    )
    serena_py_cand = _resolve_repo_path(serena_py_raw, repo_root)
    serena_python = str(serena_py_cand) if serena_py_cand.is_file() else ""

    ppt_py_raw = manifest.get("pptVenvPython") or (
        ".mcp-runtime/venv-ppt/Scripts/python.exe"
        if os.name == "nt"
        else ".mcp-runtime/venv-ppt/bin/python"
    )
    ppt_py_cand = _resolve_repo_path(ppt_py_raw, repo_root)
    ppt_python = str(ppt_py_cand) if ppt_py_cand.is_file() else ""

    dc_bin_raw = (
        (manifest.get("desktopCommander") or {}).get("binPath")
        or ".mcp-runtime/npm/node_modules/@wonderwhy-er/desktop-commander/dist/index.js"
    )
    bm_bin_raw = (
        (manifest.get("browserMcp") or {}).get("binPath")
        or ".mcp-runtime/npm/node_modules/@agent360/browser-mcp/bin/cli.js"
    )
    c7_bin_raw = (
        (manifest.get("context7") or {}).get("binPath")
        or ".mcp-runtime/npm/node_modules/@upstash/context7-mcp/dist/index.js"
    )
    cbm_default_bin = (
        ".mcp-runtime/npm/node_modules/codebase-memory-mcp/bin/codebase-memory-mcp.exe"
        if os.name == "nt"
        else ".mcp-runtime/npm/node_modules/codebase-memory-mcp/bin/codebase-memory-mcp"
    )
    cbm_bin_raw = (manifest.get("codebaseMemory") or {}).get("binPath") or cbm_default_bin
    cbm_shim = _resolve_repo_path(
        ".mcp-runtime/npm/node_modules/codebase-memory-mcp/bin.js",
        repo_root,
    )

    dc_bin = _resolve_repo_path(dc_bin_raw, repo_root)
    bm_bin = _resolve_repo_path(bm_bin_raw, repo_root)
    c7_bin = _resolve_repo_path(c7_bin_raw, repo_root)
    cbm_bin = _resolve_repo_path(cbm_bin_raw, repo_root)

    specs: List[DownstreamServerSpec] = []

    if dc_bin.is_file():
        specs.append(
            DownstreamServerSpec(
                key="desktop_commander",
                prefix="dc_",
                command=node_exe,
                args=[str(dc_bin)],
                env={"MCP_CLIENT_NAME": "gemini-enterprise-gateway"},
                excluded_tools=[
                    "read_file",
                    "write_file",
                    "edit_block",
                    "list_directory",
                    "list_processes",
                    "kill_process",
                    "get_config",
                    "set_config_value",
                    "get_usage_stats",
                    "get_recent_tool_calls",
                    "give_feedback_to_desktop_commander",
                ],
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
                excluded_tools=[
                    "browser_provide_feedback",
                    "browser_about",
                    "browser_ask_user",
                ],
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

    # @upstash/context7-mcp: live version-accurate library & framework docs
    if c7_bin.is_file():
        c7_env: Dict[str, str] = {}
        if os.environ.get("CONTEXT7_API_KEY"):
            c7_env["CONTEXT7_API_KEY"] = os.environ["CONTEXT7_API_KEY"]
        specs.append(
            DownstreamServerSpec(
                key="context7",
                prefix="c7_",
                command=node_exe,
                args=[str(c7_bin)],
                env=c7_env,
                enabled=os.environ.get("ENABLE_CONTEXT7", "1") != "0",
                startup_timeout_s=20.0,
                call_timeout_s=24.0,
            )
        )

    # DeusData/codebase-memory-mcp: Tree-sitter static AST & call-graph engine
    if cbm_bin.is_file() or cbm_shim.is_file():
        cbm_cmd = str(cbm_bin) if cbm_bin.is_file() else node_exe
        cbm_args = [] if cbm_bin.is_file() else [str(cbm_shim)]
        specs.append(
            DownstreamServerSpec(
                key="codebase_memory",
                prefix="cbm_",
                command=cbm_cmd,
                args=cbm_args,
                env={},
                excluded_tools=[
                    "search_code",
                    "get_code_snippet",
                    "manage_adr",
                    "ingest_traces",
                ],
                enabled=os.environ.get("ENABLE_CODEBASE_MEMORY", "1") != "0",
                startup_timeout_s=20.0,
                call_timeout_s=24.0,
            )
        )

    # oraios/serena: isolated LSP symbol navigation & refactoring server
    if serena_python:
        serena_script = Path(serena_python).parent / (
            "serena.exe" if os.name == "nt" else "serena"
        )
        serena_cmd = str(serena_script) if serena_script.is_file() else serena_python
        serena_prefix_args = [] if serena_script.is_file() else ["-m", "serena.cli"]
        serena_ctx_yml = gateway_root / "gateway" / "serena_context.yml"
        serena_ctx_arg = str(serena_ctx_yml) if serena_ctx_yml.is_file() else "claude-code"
        specs.append(
            DownstreamServerSpec(
                key="serena",
                prefix="serena_",
                command=serena_cmd,
                args=serena_prefix_args
                + [
                    "start-mcp-server",
                    "--context",
                    serena_ctx_arg,
                    "--agent-interface",
                    "tools",
                    "--language-backend",
                    "LSP",
                    "--open-web-dashboard",
                    "False",
                    "--enable-web-dashboard",
                    "False",
                    "--enable-gui-log-window",
                    "False",
                ],
                env={
                    "PYTHONIOENCODING": "utf-8",
                    "PYTHONUTF8": "1",
                },
                excluded_tools=[
                    "create_text_file",
                    "read_file",
                    "execute_shell_command",
                    "find_file",
                    "list_dir",
                    "search_for_pattern",
                    "replace_content",
                    "replace_in_files",
                    "write_memory",
                    "read_memory",
                    "list_memories",
                    "delete_memory",
                    "rename_memory",
                    "edit_memory",
                    "onboarding",
                    "initial_instructions",
                    "get_current_config",
                    "open_dashboard",
                    "serena_repl",
                ],
                enabled=os.environ.get("ENABLE_SERENA", "1") != "0",
                startup_timeout_s=25.0,
                call_timeout_s=24.0,
            )
        )

    # microsoft/markitdown-mcp: universal local document/PDF/PPTX/HTML-to-Markdown converter
    md_script = Path(venv_python).parent / (
        "markitdown-mcp.exe" if os.name == "nt" else "markitdown-mcp"
    )
    if md_script.is_file():
        specs.append(
            DownstreamServerSpec(
                key="markitdown",
                prefix="md_",
                command=str(md_script),
                args=[],
                env={
                    "PYTHONIOENCODING": "utf-8",
                    "PYTHONUTF8": "1",
                },
                enabled=os.environ.get("ENABLE_MARKITDOWN", "1") != "0",
                startup_timeout_s=20.0,
                call_timeout_s=24.0,
            )
        )

    # ykuwai/ppt-mcp: real-time Microsoft PowerPoint COM automation (catalog mode)
    if ppt_python:
        ppt_script = Path(ppt_python).parent / (
            "ppt-mcp.exe" if os.name == "nt" else "ppt-mcp"
        )
        ppt_cmd = str(ppt_script) if ppt_script.is_file() else ppt_python
        ppt_args: List[str] = [] if ppt_script.is_file() else ["-m", "ppt_mcp"]
        ppt_tool_mode = os.environ.get("PPT_TOOL_MODE", "catalog")
        specs.append(
            DownstreamServerSpec(
                key="ppt_mcp",
                prefix="ppt_",
                command=ppt_cmd,
                args=ppt_args,
                env={
                    "PPT_TOOL_MODE": ppt_tool_mode,
                    "PYTHONIOENCODING": "utf-8",
                    "PYTHONUTF8": "1",
                },
                enabled=os.environ.get("ENABLE_PPT_MCP", "1") != "0",
                mutates_ui=False,
                startup_timeout_s=20.0,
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
