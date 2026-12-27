"""Starlette + Uvicorn HTTP/SSE MCP Gateway on 127.0.0.1:3006.

Serves BOTH transports simultaneously with full CORS + Private Network Access headers:
  1. Stateless Streamable HTTP:  POST /mcp  (plus GET/DELETE /mcp compatibility)
  2. Multi-Session SSE:          GET  /sse  + POST /message?sessionId=<uuid>
  3. Diagnostics:                GET  /health
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse, Response, StreamingResponse
from starlette.routing import Route

from .config import GatewayConfig, load_gateway_config
from .middleware import (
    coerce_arguments,
    normalize_and_cap_tool_result,
    sanitize_tool_definition,
)
from .native_tools import NativeToolRegistry
from .stdio_client import StdioMcpClient

logger = logging.getLogger("gateway.server")


class GatewayHub:
    """Aggregates native `local_pc_*` tools and all downstream stdio MCP servers."""

    def __init__(self, config: GatewayConfig) -> None:
        self.config = config
        self.native = NativeToolRegistry(config)
        self.native.set_dispatch_callback(self.call_tool)
        self.clients: Dict[str, StdioMcpClient] = {
            spec.key: StdioMcpClient(spec) for spec in config.downstream_specs if spec.enabled
        }
        self._tool_routes: Dict[str, Tuple[str, str, Dict[str, Any]]] = {}
        self._route_lock = asyncio.Lock()
        self._serial_exec_lock = asyncio.Lock()
        self._serena_dirty_files: List[str] = []
        self.sse_sessions: Dict[str, asyncio.Queue[Optional[str]]] = {}

    async def startup(self) -> None:
        logger.info("Starting Local MCP Gateway on http://%s:%d ...", self.config.host, self.config.port)
        if self.clients:
            await asyncio.gather(
                *(client.ensure_started() for client in self.clients.values()),
                return_exceptions=True,
            )
        await self.rebuild_tool_catalog()

    async def shutdown(self) -> None:
        for q in list(self.sse_sessions.values()):
            await q.put(None)
        self.sse_sessions.clear()
        if self.clients:
            await asyncio.gather(
                *(client.stop() for client in self.clients.values()),
                return_exceptions=True,
            )

    async def rebuild_tool_catalog(self) -> List[Dict[str, Any]]:
        async with self._route_lock:
            routes: Dict[str, Tuple[str, str, Dict[str, Any]]] = {}

            # 1. Native hardened `local_pc_*` tools always come first
            for t in self.native.get_tool_definitions():
                clean = sanitize_tool_definition(t)
                routes[clean["name"]] = ("native", clean["name"], clean)

            # 2. Downstream stdio MCP servers
            for key, client in self.clients.items():
                if not client.is_running:
                    await client.ensure_started()
                excluded = set(client.spec.excluded_tools or ())
                for raw_tool in client.tools_cache:
                    orig_name = str(raw_tool.get("name") or "")
                    if not orig_name or orig_name in excluded:
                        continue
                    prefix = client.spec.prefix
                    exposed_name = orig_name if orig_name.startswith(prefix) else f"{prefix}{orig_name}"
                    if exposed_name in excluded:
                        continue
                    if exposed_name in routes:
                        exposed_name = f"{key}_{orig_name}"
                    patched = dict(raw_tool)
                    patched["name"] = exposed_name
                    patched["description"] = f"[{key}] {raw_tool.get('description') or ''}".strip()
                    clean = sanitize_tool_definition(patched)
                    routes[exposed_name] = (key, orig_name, clean)

            self._tool_routes = routes
            return [entry[2] for entry in routes.values()]

    async def call_tool(self, exposed_name: str, raw_args: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        if not self._tool_routes:
            await self.rebuild_tool_catalog()

        route = self._tool_routes.get(exposed_name)
        if not route:
            for r_exposed, r_val in self._tool_routes.items():
                if r_val[1] == exposed_name:
                    route = r_val
                    exposed_name = r_exposed
                    break

        if not route:
            await self.rebuild_tool_catalog()
            route = self._tool_routes.get(exposed_name)
            if not route:
                norm_target = exposed_name.replace("-", "_")
                for r_exposed, r_val in self._tool_routes.items():
                    _, r_orig, _ = r_val
                    if r_exposed.replace("-", "_") == norm_target or r_orig.replace("-", "_") == norm_target:
                        route = r_val
                        exposed_name = r_exposed
                        break

        if not route:
            return {
                "content": [
                    {
                        "type": "text",
                        "text": f"Unknown tool '{exposed_name}'. Call tools/list to inspect available Gateway tools.",
                    }
                ],
                "isError": True,
            }

        target_key, orig_name, clean_def = route
        coerced_args = coerce_arguments(raw_args or {}, clean_def.get("inputSchema"))

        # Deterministic Path -> file:/// URI normalization for MarkItDown
        if target_key == "markitdown" and orig_name == "convert_to_markdown":
            if not coerced_args.get("uri"):
                alt_path = coerced_args.pop("path", None) or coerced_args.pop("file_path", None)
                if alt_path:
                    coerced_args["uri"] = alt_path
            raw_uri = coerced_args.get("uri")
            if isinstance(raw_uri, str) and raw_uri.strip():
                u = raw_uri.strip()
                if not u.lower().startswith(("http://", "https://", "file://", "data:")):
                    coerced_args["uri"] = Path(os.path.expandvars(u)).expanduser().resolve().as_uri()

        if target_key == "native":
            raw_res = await self.native.execute(orig_name, coerced_args)
            if (
                isinstance(raw_res, dict)
                and not raw_res.get("isError")
                and orig_name in ("local_pc_write_file", "local_pc_edit_block")
            ):
                serena_client = self.clients.get("serena")
                mut_raw = coerced_args.get("path")
                if serena_client and serena_client.is_running and isinstance(mut_raw, str) and mut_raw.strip():
                    mut_abs = str(Path(os.path.expandvars(mut_raw)).expanduser().resolve())
                    if mut_abs not in self._serena_dirty_files:
                        self._serena_dirty_files.append(mut_abs)
        else:
            client = self.clients.get(target_key)
            if not client:
                raw_res = {
                    "content": [{"type": "text", "text": f"Downstream client '{target_key}' not registered"}],
                    "isError": True,
                }
            else:
                raw_res = await client.call_tool(orig_name, coerced_args)
                if target_key == "serena" and isinstance(raw_res, dict) and not raw_res.get("isError"):
                    if orig_name in ("restart_language_server", "activate_project"):
                        self._serena_dirty_files.clear()
                    elif self._serena_dirty_files:
                        max_names = 5
                        shown = [Path(p).name for p in self._serena_dirty_files[:max_names]]
                        extra_n = len(self._serena_dirty_files) - len(shown)
                        if extra_n > 0:
                            shown.append(f"+{extra_n} more")
                        self._serena_dirty_files.clear()
                        note = (
                            f"\n\n[Gateway LSP Sync Note: External file edit(s) occurred since the last Serena sync "
                            f"({', '.join(shown)}). If symbol ranges or diagnostics look stale, call serena_restart_language_server.]"
                        )
                        content_list = raw_res.get("content")
                        if isinstance(content_list, list) and content_list and isinstance(content_list[-1], dict) and content_list[-1].get("type") == "text":
                            content_list[-1] = {
                                **content_list[-1],
                                "text": str(content_list[-1].get("text") or "") + note,
                            }
                        elif isinstance(content_list, list):
                            content_list.append({"type": "text", "text": note.lstrip()})

        pid_tag = raw_res.pop("_pid_tag", None) if isinstance(raw_res, dict) else None
        return normalize_and_cap_tool_result(
            raw_res if isinstance(raw_res, dict) else {"content": [{"type": "text", "text": str(raw_res)}]},
            self.config.log_dir,
            tool_name=exposed_name,
            pid_tag=pid_tag,
            max_bytes=self.config.max_output_bytes,
            head_bytes=self.config.head_bytes,
            tail_bytes=self.config.tail_bytes,
        )

    async def handle_jsonrpc_object(self, msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Process a single JSON-RPC 2.0 request or notification; return None for notifications."""
        method = msg.get("method")
        msg_id = msg.get("id", None)
        params = msg.get("params") or {}

        if "id" not in msg:
            return None

        try:
            if method == "initialize":
                client_proto = str(params.get("protocolVersion") or "2024-11-05")
                supported = {"2024-11-05", "2025-03-26", "2025-06-18"}
                negotiated = client_proto if client_proto in supported else "2024-11-05"
                return {
                    "jsonrpc": "2.0",
                    "id": msg_id,
                    "result": {
                        "protocolVersion": negotiated,
                        "capabilities": {
                            "tools": {"listChanged": False},
                        },
                        "serverInfo": {
                            "name": "local-mcp-gateway",
                            "version": "1.0.0",
                        },
                    },
                }

            if method == "ping":
                return {"jsonrpc": "2.0", "id": msg_id, "result": {}}

            if method == "tools/list":
                tools = await self.rebuild_tool_catalog()
                return {"jsonrpc": "2.0", "id": msg_id, "result": {"tools": tools}}

            if method == "tools/call":
                tool_name = str(params.get("name") or "")
                tool_args = params.get("arguments") or {}
                concurrent_native = {
                    "local_pc_codemode_execute",
                    "local_pc_run_until_complete",
                    "local_pc_start_process",
                    "local_pc_read_process",
                    "local_pc_terminate_process",
                    "local_pc_list_processes",
                }
                if tool_name in concurrent_native:
                    result = await self.call_tool(tool_name, tool_args)
                else:
                    async with self._serial_exec_lock:
                        result = await self.call_tool(tool_name, tool_args)
                return {"jsonrpc": "2.0", "id": msg_id, "result": result}

            if method in ("resources/list", "resources/templates/list"):
                key = "resourceTemplates" if "templates" in method else "resources"
                return {"jsonrpc": "2.0", "id": msg_id, "result": {key: []}}

            if method == "prompts/list":
                return {"jsonrpc": "2.0", "id": msg_id, "result": {"prompts": []}}

            if method == "logging/setLevel":
                return {"jsonrpc": "2.0", "id": msg_id, "result": {}}

            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            }
        except Exception as exc:
            logger.exception("JSON-RPC error on method %s", method)
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32603, "message": f"Internal gateway error: {exc}"},
            }


def _pna_headers(extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Expose-Headers": "Mcp-Session-Id",
        "Access-Control-Allow-Private-Network": "true",
        "Cache-Control": "no-cache, no-transform",
    }
    if extra:
        headers.update(extra)
    return headers


def _install_benign_proactor_reset_filter(loop: asyncio.AbstractEventLoop) -> None:
    """Silence benign Windows ProactorEventLoop WinError 10054 noise on idle loopback socket teardown."""
    previous_handler = loop.get_exception_handler()

    def _custom_exception_handler(
        target_loop: asyncio.AbstractEventLoop,
        context: Dict[str, Any],
    ) -> None:
        exc = context.get("exception")
        handle_repr = repr(context.get("handle") or "")
        msg = str(context.get("message") or "")
        if isinstance(exc, (ConnectionResetError, BrokenPipeError)) or (
            isinstance(exc, OSError) and getattr(exc, "winerror", None) in (10053, 10054)
        ):
            if "_ProactorBasePipeTransport._call_connection_lost" in handle_repr or "_call_connection_lost" in msg:
                logger.debug("Ignored benign Windows Proactor loopback disconnect: %s", exc)
                return
        if previous_handler is not None:
            previous_handler(target_loop, context)
        else:
            target_loop.default_exception_handler(context)

    loop.set_exception_handler(_custom_exception_handler)


def _format_backtick_list(items: List[str]) -> str:
    quoted = [f"`{item}`" for item in items if item]
    if not quoted:
        return "`local_pc_*`"
    if len(quoted) == 1:
        (only,) = quoted
        return only
    if len(quoted) == 2:
        first, second = quoted
        return f"{first} and {second}"
    return ", ".join(quoted[:-1]) + f", and {quoted[-1]}"


def _build_bridge_config_payload(cfg: GatewayConfig) -> Dict[str, Any]:
    """Read hot-reloadable prompt templates from disk and inject active config prefixes."""
    gw_dir = Path(__file__).resolve().parent
    bridge_md_path = gw_dir / "bridge_prompt.md"
    recovery_md_path = gw_dir / "filter_recovery_prompt.md"

    active_prefixes = ["local_pc_*"] + [
        f"{spec.prefix}*"
        for spec in cfg.downstream_specs
        if spec.enabled and spec.prefix
    ]
    ui_prefixes = [
        f"{spec.prefix}*"
        for spec in cfg.downstream_specs
        if spec.enabled and spec.mutates_ui and spec.prefix
    ]

    active_inline = _format_backtick_list(active_prefixes)
    ui_actions_clause = (
        ", or " + " / ".join(f"`{p}`" for p in ui_prefixes) + " actions"
        if ui_prefixes
        else ""
    )

    bridge_template = (
        bridge_md_path.read_text(encoding="utf-8").rstrip("\n")
        if bridge_md_path.is_file()
        else ""
    )
    enabled_map = {spec.key: spec.prefix for spec in cfg.downstream_specs if spec.enabled and spec.prefix}
    routing_parts: List[str] = []
    if "context7" in enabled_map:
        routing_parts.append(f"`{enabled_map['context7']}*` for live library/framework docs")
    if "codebase_memory" in enabled_map:
        cbm_p = enabled_map["codebase_memory"]
        routing_parts.append(f"`{cbm_p}*` for repo-wide AST/call-graph impact (`{cbm_p}index_repository` first)")
    if "serena" in enabled_map:
        srn_p = enabled_map["serena"]
        routing_parts.append(f"`{srn_p}*` for type-aware LSP symbol refactoring (`{srn_p}activate_project` first)")
    if "markitdown" in enabled_map:
        routing_parts.append(f"`{enabled_map['markitdown']}*` for converting local PDFs/PPTX/HTML to Markdown")
    if "ppt_mcp" in enabled_map:
        ppt_p = enabled_map["ppt_mcp"]
        routing_parts.append(f"`{ppt_p}*` for live Microsoft PowerPoint deck creation/editing (`{ppt_p}describe` first)")

    suite_routing_hints = (
        "\n   - **Specialized Suite Routing:** Prefer " + ", ".join(routing_parts) + "."
        if routing_parts
        else ""
    )

    if bridge_template:
        bridge_template = (
            bridge_template
            .replace("{{ACTIVE_PREFIXES_INLINE}}", active_inline)
            .replace("{{UI_ACTIONS_CLAUSE}}", ui_actions_clause)
            .replace("{{SUITE_ROUTING_HINTS}}", suite_routing_hints)
        )

    recovery_template = (
        recovery_md_path.read_text(encoding="utf-8").rstrip("\n")
        if recovery_md_path.is_file()
        else ""
    )

    return {
        "status": "ok",
        "version": 1,
        "activePrefixes": active_prefixes,
        "uiPrefixes": ui_prefixes,
        "disconnectedBanner": (
            f"# No tools available\n\n"
            f"Connect to the Local MCP Gateway to load {active_inline} tools."
        ),
        "bridgePromptTemplate": bridge_template,
        "violationRecoveryTemplate": recovery_template,
    }


def create_app(config: Optional[GatewayConfig] = None) -> Starlette:
    cfg = config or load_gateway_config()
    hub = GatewayHub(cfg)

    @asynccontextmanager
    async def lifespan(app: Starlette) -> AsyncIterator[None]:
        _install_benign_proactor_reset_filter(asyncio.get_running_loop())
        await hub.startup()
        try:
            yield
        finally:
            await hub.shutdown()

    async def health_endpoint(request: Request) -> Response:
        tools = await hub.rebuild_tool_catalog()
        exposed_counts: Dict[str, int] = {}
        for r_key, _, _ in hub._tool_routes.values():
            if r_key != "native":
                exposed_counts[r_key] = exposed_counts.get(r_key, 0) + 1
        downstream_status = {
            k: {
                "running": c.is_running,
                "tool_count": exposed_counts.get(k, 0),
                "raw_tool_count": len(c.tools_cache),
                "excluded_tool_count": max(0, len(c.tools_cache) - exposed_counts.get(k, 0)),
                "last_error": c.last_error,
            }
            for k, c in hub.clients.items()
        }
        return JSONResponse(
            {
                "status": "ok",
                "gateway": "local-mcp-gateway",
                "host": cfg.host,
                "port": cfg.port,
                "endpoints": {
                    "streamable_http": f"http://localhost:{cfg.port}/mcp",
                    "sse": f"http://localhost:{cfg.port}/sse",
                    "bridge_config": f"http://localhost:{cfg.port}/bridge-config",
                },
                "total_tools": len(tools),
                "native_tools": len(hub.native.get_tool_definitions()),
                "downstream": downstream_status,
            },
            headers=_pna_headers(),
        )

    async def mcp_streamable_http(request: Request) -> Response:
        if request.method == "OPTIONS":
            return Response(status_code=204, headers=_pna_headers())

        session_id = request.headers.get("mcp-session-id") or str(uuid.uuid4())
        base_headers = _pna_headers({"Mcp-Session-Id": session_id})

        if request.method == "DELETE":
            return Response(status_code=204, headers=base_headers)

        if request.method == "GET":
            async def idle_stream() -> AsyncIterator[bytes]:
                yield b": streamable-http-ready\n\n"
                try:
                    while True:
                        await asyncio.sleep(15.0)
                        yield b": keepalive\n\n"
                except asyncio.CancelledError:
                    return

            return StreamingResponse(
                idle_stream(),
                media_type="text/event-stream",
                headers={**base_headers, "Connection": "keep-alive", "X-Accel-Buffering": "no"},
            )

        raw_body = await request.body()
        if not raw_body:
            return Response(status_code=400, content="Empty request body", headers=base_headers)

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception as exc:
            return JSONResponse(
                {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}},
                status_code=400,
                headers=base_headers,
            )

        if isinstance(payload, list):
            responses = []
            for item in payload:
                if isinstance(item, dict):
                    resp = await hub.handle_jsonrpc_object(item)
                    if resp is not None:
                        responses.append(resp)
            if not responses:
                return Response(status_code=202, headers=base_headers)
            return JSONResponse(responses, headers=base_headers)

        if isinstance(payload, dict):
            resp = await hub.handle_jsonrpc_object(payload)
            if resp is None:
                return Response(status_code=202, headers=base_headers)
            return JSONResponse(resp, headers=base_headers)

        return Response(status_code=400, content="Invalid JSON-RPC payload", headers=base_headers)

    async def sse_connect(request: Request) -> Response:
        if request.method == "OPTIONS":
            return Response(status_code=204, headers=_pna_headers())

        session_id = uuid.uuid4().hex
        queue: asyncio.Queue[Optional[str]] = asyncio.Queue()
        hub.sse_sessions[session_id] = queue
        logger.info("Opened SSE session %s (active=%d)", session_id, len(hub.sse_sessions))

        async def event_generator() -> AsyncIterator[bytes]:
            try:
                endpoint_uri = f"/message?sessionId={session_id}"
                yield f"event: endpoint\ndata: {endpoint_uri}\n\n".encode("utf-8")
                while True:
                    try:
                        msg_str = await asyncio.wait_for(queue.get(), timeout=15.0)
                        if msg_str is None:
                            break
                        yield f"event: message\ndata: {msg_str}\n\n".encode("utf-8")
                    except asyncio.TimeoutError:
                        yield f": keepalive {int(time.time())}\n\n".encode("utf-8")
            except asyncio.CancelledError:
                pass
            finally:
                hub.sse_sessions.pop(session_id, None)
                logger.info("Closed SSE session %s (active=%d)", session_id, len(hub.sse_sessions))

        return StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={**_pna_headers(), "Connection": "keep-alive", "X-Accel-Buffering": "no"},
        )

    async def sse_message(request: Request) -> Response:
        if request.method == "OPTIONS":
            return Response(status_code=204, headers=_pna_headers())

        session_id = request.query_params.get("sessionId") or ""
        queue = hub.sse_sessions.get(session_id)
        if queue is None:
            return PlainTextResponse(
                f"Unknown or expired SSE sessionId '{session_id}'",
                status_code=404,
                headers=_pna_headers(),
            )

        raw_body = await request.body()
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception as exc:
            return PlainTextResponse(f"Invalid JSON: {exc}", status_code=400, headers=_pna_headers())

        async def dispatch_to_sse(msg_obj: Dict[str, Any]) -> None:
            resp = await hub.handle_jsonrpc_object(msg_obj)
            if resp is not None:
                await queue.put(json.dumps(resp, ensure_ascii=False))

        if isinstance(payload, list):
            for item in payload:
                if isinstance(item, dict):
                    asyncio.create_task(dispatch_to_sse(item))
        elif isinstance(payload, dict):
            asyncio.create_task(dispatch_to_sse(payload))

        return PlainTextResponse("Accepted", status_code=202, headers=_pna_headers())

    middleware = [
        Middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
            allow_headers=["*"],
            expose_headers=["Mcp-Session-Id"],
        )
    ]

    async def bridge_config_endpoint(request: Request) -> Response:
        if request.method == "OPTIONS":
            return Response(status_code=204, headers=_pna_headers())
        payload = _build_bridge_config_payload(cfg)
        return JSONResponse(payload, headers=_pna_headers())

    routes = [
        Route("/", endpoint=health_endpoint, methods=["GET", "OPTIONS"]),
        Route("/health", endpoint=health_endpoint, methods=["GET", "OPTIONS"]),
        Route("/bridge-config", endpoint=bridge_config_endpoint, methods=["GET", "OPTIONS"]),
        Route("/mcp", endpoint=mcp_streamable_http, methods=["GET", "POST", "DELETE", "OPTIONS"]),
        Route("/sse", endpoint=sse_connect, methods=["GET", "OPTIONS"]),
        Route("/message", endpoint=sse_message, methods=["POST", "OPTIONS"]),
        Route("/messages", endpoint=sse_message, methods=["POST", "OPTIONS"]),
    ]

    app = Starlette(debug=False, routes=routes, middleware=middleware, lifespan=lifespan)
    app.state.hub = hub
    return app
