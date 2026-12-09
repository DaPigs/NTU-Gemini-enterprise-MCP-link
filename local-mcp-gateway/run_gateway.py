"""Entrypoint to launch the Local MCP Gateway on http://127.0.0.1:3006."""

from __future__ import annotations

import logging
import sys
from pathlib import Path

import uvicorn

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.config import load_gateway_config
from gateway.server import create_app


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )
    cfg = load_gateway_config()
    print("=" * 72)
    print(f"  Local MCP Gateway starting on http://{cfg.host}:{cfg.port}")
    print(f"  - Streamable HTTP URL : http://localhost:{cfg.port}/mcp   (Recommended)")
    print(f"  - Multi-Session SSE   : http://localhost:{cfg.port}/sse")
    print(f"  - Health Check        : http://localhost:{cfg.port}/health")
    print(f"  - Spillover Log Dir   : {cfg.log_dir}")
    print("=" * 72)

    app = create_app(cfg)
    uvicorn.run(
        app,
        host=cfg.host,
        port=cfg.port,
        log_level="info",
        timeout_keep_alive=75,
    )


if __name__ == "__main__":
    main()
