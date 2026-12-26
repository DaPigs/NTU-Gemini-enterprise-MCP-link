"""MCP-Recovery: Bright-themed single-page manual tool-call relay for Gemini Enterprise.

Runs on http://127.0.0.1:3007 (configurable via MCP_RECOVERY_PORT) and forwards pasted
tool calls to the Local MCP Gateway at http://127.0.0.1:3006/mcp when Gemini Enterprise
UI updates temporarily break the MCP SuperAssistant Chrome extension.
"""

from __future__ import annotations

import os
from flask import Flask, jsonify, render_template, request

from gateway_client import GatewayClient
from parser import parse_raw_tool_calls

app = Flask(__name__, static_folder="static", template_folder="templates")
gateway = GatewayClient()


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/status")
def api_status():
    return jsonify(gateway.get_health())


@app.get("/api/active-job")
def api_active_job():
    return jsonify(gateway.get_active_job())


@app.post("/api/cancel-job")
def api_cancel_job():
    return jsonify(gateway.cancel_active_job())


@app.get("/api/bootstrap")
def api_bootstrap():
    mode = str(request.args.get("mode") or "compact").lower()
    if mode not in ("compact", "full"):
        mode = "compact"
    return jsonify(gateway.build_turn1_bootstrap(mode=mode))


@app.post("/api/process")
def api_process():
    payload = request.get_json(silent=True) or {}
    raw_text = str(payload.get("raw_text") or "")
    if not raw_text.strip():
        return jsonify({"ok": False, "kind": "empty", "message": "Paste a tool call from Gemini Enterprise first."}), 400

    calls = parse_raw_tool_calls(raw_text)
    if not calls:
        boot = gateway.build_turn1_bootstrap(mode="compact")
        combined_turn1 = f"{raw_text.strip()}\n\n{boot['instructions_text']}"
        return jsonify(
            {
                "ok": False,
                "kind": "no_tool_calls",
                "message": (
                    "No tool calls were detected in the pasted text. "
                    "If this is your Turn-1 prompt for Gemini Enterprise, use Copy below to copy "
                    "your prompt combined with the Turn-1 MCP Bridge Instructions."
                ),
                "combined_turn1_text": combined_turn1,
            }
        )

    batch_out = gateway.execute_batch(calls)
    return jsonify(
        {
            "ok": True,
            "kind": "executed",
            "call_count": len(calls),
            **batch_out,
        }
    )


def main() -> None:
    host = os.environ.get("MCP_RECOVERY_HOST", "127.0.0.1")
    port = int(os.environ.get("MCP_RECOVERY_PORT", "3007"))
    print(f"Starting MCP-Recovery Relay UI on http://{host}:{port} ...")
    print(f"Forwarding tool calls to Gateway: {gateway.base_url}/mcp")
    app.run(host=host, port=port, debug=False, threaded=True)


if __name__ == "__main__":
    main()
