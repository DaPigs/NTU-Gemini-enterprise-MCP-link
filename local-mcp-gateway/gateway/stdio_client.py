"""Zero-dependency async JSON-RPC 2.0 MCP stdio client (immune to mcp SDK v1/v2 breaking changes)."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any, Dict, List, Optional

from .config import DownstreamServerSpec

logger = logging.getLogger("gateway.stdio")


class StdioMcpClient:
    """Manages a single stdio MCP child process with auto-restart and request timeouts."""

    def __init__(self, spec: DownstreamServerSpec) -> None:
        self.spec = spec
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._next_id: int = 1
        self._pending: Dict[int, asyncio.Future[Dict[str, Any]]] = {}
        self._reader_task: Optional[asyncio.Task[None]] = None
        self._stderr_task: Optional[asyncio.Task[None]] = None
        self._write_lock = asyncio.Lock()
        self._start_lock = asyncio.Lock()
        self._initialized = False
        self.tools_cache: List[Dict[str, Any]] = []
        self.last_error: Optional[str] = None

    @property
    def is_running(self) -> bool:
        return self._proc is not None and self._proc.returncode is None and self._initialized

    async def ensure_started(self) -> bool:
        if not self.spec.enabled:
            return False
        if self.is_running:
            return True

        async with self._start_lock:
            if self.is_running:
                return True
            await self._cleanup_proc()
            try:
                merged_env = dict(os.environ)
                merged_env.update(self.spec.env)

                creationflags = 0
                if os.name == "nt":
                    creationflags = getattr(asyncio.subprocess, "CREATE_NO_WINDOW", 0x08000000)

                self._proc = await asyncio.create_subprocess_exec(
                    self.spec.command,
                    *self.spec.args,
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    env=merged_env,
                    limit=16 * 1024 * 1024,
                    creationflags=creationflags,
                )
                self._reader_task = asyncio.create_task(self._stdout_loop(), name=f"stdout-{self.spec.key}")
                self._stderr_task = asyncio.create_task(self._stderr_loop(), name=f"stderr-{self.spec.key}")

                await self._request_raw(
                    "initialize",
                    {
                        "protocolVersion": "2024-11-05",
                        "capabilities": {},
                        "clientInfo": {"name": "local-mcp-gateway", "version": "1.0.0"},
                    },
                    timeout=self.spec.startup_timeout_s,
                )
                await self._notify_raw("notifications/initialized", {})
                self._initialized = True
                self.last_error = None
                await self.refresh_tools()
                logger.info(
                    "Started downstream MCP '%s' (%d tools)",
                    self.spec.key,
                    len(self.tools_cache),
                )
                return True
            except Exception as exc:
                self.last_error = f"{type(exc).__name__}: {exc}"
                logger.warning("Downstream MCP '%s' failed to start: %s", self.spec.key, self.last_error)
                await self._cleanup_proc()
                return False

    async def refresh_tools(self) -> List[Dict[str, Any]]:
        if not self.is_running:
            ok = await self.ensure_started()
            if not ok:
                return []
        tools: List[Dict[str, Any]] = []
        cursor: Optional[str] = None
        for _ in range(20):
            params: Dict[str, Any] = {"cursor": cursor} if cursor else {}
            res = await self._request_raw("tools/list", params, timeout=self.spec.startup_timeout_s)
            batch = res.get("tools") or []
            if isinstance(batch, list):
                tools.extend(t for t in batch if isinstance(t, dict) and t.get("name"))
            cursor = res.get("nextCursor")
            if not cursor:
                break
        self.tools_cache = tools
        return tools

    async def call_tool(
        self,
        downstream_tool_name: str,
        arguments: Dict[str, Any],
        timeout: Optional[float] = None,
    ) -> Dict[str, Any]:
        if not await self.ensure_started():
            return {
                "content": [
                    {
                        "type": "text",
                        "text": f"Downstream MCP server '{self.spec.key}' is unavailable: {self.last_error or 'disabled'}",
                    }
                ],
                "isError": True,
            }

        effective_timeout = timeout or self.spec.call_timeout_s
        try:
            result = await self._request_raw(
                "tools/call",
                {"name": downstream_tool_name, "arguments": arguments},
                timeout=effective_timeout,
            )
            return result if isinstance(result, dict) else {"content": [{"type": "text", "text": str(result)}]}
        except asyncio.TimeoutError:
            return {
                "content": [
                    {
                        "type": "text",
                        "text": (
                            f"Tool '{downstream_tool_name}' on '{self.spec.key}' exceeded the {effective_timeout:.1f}s "
                            f"gateway budget. For long commands, use local_pc_start_process + local_pc_read_process."
                        ),
                    }
                ],
                "isError": True,
            }
        except Exception as exc:
            return {
                "content": [{"type": "text", "text": f"Error calling '{downstream_tool_name}': {exc}"}],
                "isError": True,
            }

    async def stop(self) -> None:
        async with self._start_lock:
            await self._cleanup_proc()

    async def _cleanup_proc(self) -> None:
        self._initialized = False
        for fut in list(self._pending.values()):
            if not fut.done():
                fut.set_exception(RuntimeError(f"Downstream process '{self.spec.key}' closed"))
        self._pending.clear()

        if self._proc is not None:
            try:
                if self._proc.stdin and not self._proc.stdin.is_closing():
                    self._proc.stdin.close()
                if self._proc.returncode is None:
                    self._proc.terminate()
                    try:
                        await asyncio.wait_for(self._proc.wait(), timeout=2.0)
                    except asyncio.TimeoutError:
                        self._proc.kill()
            except Exception:
                pass
            self._proc = None

        for task in (self._reader_task, self._stderr_task):
            if task and not task.done():
                task.cancel()
        self._reader_task = None
        self._stderr_task = None

    async def _notify_raw(self, method: str, params: Dict[str, Any]) -> None:
        payload = {"jsonrpc": "2.0", "method": method, "params": params}
        await self._send_line(payload)

    async def _request_raw(self, method: str, params: Dict[str, Any], timeout: float) -> Dict[str, Any]:
        loop = asyncio.get_running_loop()
        req_id = self._next_id
        self._next_id += 1
        fut: asyncio.Future[Dict[str, Any]] = loop.create_future()
        self._pending[req_id] = fut
        try:
            await self._send_line({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
            return await asyncio.wait_for(fut, timeout=timeout)
        finally:
            self._pending.pop(req_id, None)

    async def _send_line(self, obj: Dict[str, Any]) -> None:
        if not self._proc or not self._proc.stdin:
            raise RuntimeError(f"Process '{self.spec.key}' stdin is not open")
        line = (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")
        async with self._write_lock:
            self._proc.stdin.write(line)
            await self._proc.stdin.drain()

    async def _stdout_loop(self) -> None:
        assert self._proc and self._proc.stdout
        try:
            while True:
                raw_line = await self._proc.stdout.readline()
                if not raw_line:
                    break
                text = raw_line.decode("utf-8", errors="replace").strip()
                if not text or not text.startswith("{"):
                    continue
                try:
                    msg = json.loads(text)
                except Exception:
                    continue
                if not isinstance(msg, dict):
                    continue

                if "method" in msg and "id" in msg and "result" not in msg and "error" not in msg:
                    srv_method = msg.get("method")
                    srv_id = msg.get("id")
                    if srv_method == "roots/list":
                        await self._send_line({"jsonrpc": "2.0", "id": srv_id, "result": {"roots": []}})
                    else:
                        await self._send_line({"jsonrpc": "2.0", "id": srv_id, "result": {}})
                    continue

                msg_id = msg.get("id")
                if isinstance(msg_id, int) and msg_id in self._pending:
                    fut = self._pending[msg_id]
                    if not fut.done():
                        if "error" in msg and msg["error"]:
                            err = msg["error"]
                            err_msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
                            fut.set_exception(RuntimeError(err_msg))
                        else:
                            fut.set_result(msg.get("result") or {})
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            logger.debug("Stdout loop ended for '%s': %s", self.spec.key, exc)
        finally:
            self._initialized = False
            for fut in list(self._pending.values()):
                if not fut.done():
                    fut.set_exception(RuntimeError(f"Downstream MCP '{self.spec.key}' stdout closed"))

    async def _stderr_loop(self) -> None:
        assert self._proc and self._proc.stderr
        try:
            while True:
                raw_line = await self._proc.stderr.readline()
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").rstrip()
                if line:
                    logger.debug("[%s stderr] %s", self.spec.key, line)
        except asyncio.CancelledError:
            pass
        except Exception:
            pass
