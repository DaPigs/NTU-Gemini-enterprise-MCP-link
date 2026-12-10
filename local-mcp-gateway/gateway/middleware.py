"""Hardened MCP Gateway middleware: schema sanitization, XML coercion, and global output log capping."""

from __future__ import annotations

import base64
import copy
import json
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional


def sanitize_tool_definition(tool: Dict[str, Any]) -> Dict[str, Any]:
    """Strip outputSchema (prevents Chrome MV3 AJV unsafe-eval crashes) and normalize inputSchema."""
    cleaned: Dict[str, Any] = {
        "name": str(tool["name"]),
        "description": str(tool.get("description") or ""),
    }

    raw_schema = copy.deepcopy(tool.get("inputSchema") or {"type": "object", "properties": {}})
    if not isinstance(raw_schema, dict):
        raw_schema = {"type": "object", "properties": {}}
    raw_schema.setdefault("type", "object")
    raw_schema.setdefault("properties", {})
    raw_schema.pop("$schema", None)
    cleaned["inputSchema"] = raw_schema

    if "annotations" in tool and isinstance(tool["annotations"], dict):
        cleaned["annotations"] = copy.deepcopy(tool["annotations"])

    cleaned.pop("outputSchema", None)
    return cleaned


def _allowed_types(prop_schema: Dict[str, Any]) -> List[str]:
    types: List[str] = []
    t = prop_schema.get("type")
    if isinstance(t, str):
        types.append(t)
    elif isinstance(t, list):
        types.extend(str(x) for x in t)
    for union_key in ("anyOf", "oneOf"):
        variants = prop_schema.get(union_key)
        if isinstance(variants, list):
            for v in variants:
                if isinstance(v, dict):
                    types.extend(_allowed_types(v))
    return types


def coerce_value_for_schema(value: Any, prop_schema: Optional[Dict[str, Any]]) -> Any:
    """Coerce XML string parameters ('42' -> 42, 'true' -> True, JSON -> list/dict) using inputSchema."""
    if not isinstance(prop_schema, dict):
        return value

    allowed = _allowed_types(prop_schema)

    if isinstance(value, str):
        stripped = value.strip()

        if "boolean" in allowed and "string" not in allowed:
            if stripped.lower() in ("true", "1", "yes"):
                return True
            if stripped.lower() in ("false", "0", "no"):
                return False

        if "integer" in allowed and "string" not in allowed:
            try:
                return int(stripped)
            except ValueError:
                pass

        if "number" in allowed and "string" not in allowed:
            try:
                return int(stripped) if stripped.lstrip("-").isdigit() else float(stripped)
            except ValueError:
                pass

        if ("object" in allowed or "array" in allowed) and (
            (stripped.startswith("{") and stripped.endswith("}"))
            or (stripped.startswith("[") and stripped.endswith("]"))
        ):
            try:
                parsed = json.loads(stripped)
                return coerce_value_for_schema(parsed, prop_schema)
            except Exception:
                pass

        if "boolean" in allowed and stripped.lower() in ("true", "false"):
            return stripped.lower() == "true"
        if "integer" in allowed and stripped.lstrip("-").isdigit():
            try:
                return int(stripped)
            except ValueError:
                pass
        if "number" in allowed:
            try:
                return float(stripped)
            except ValueError:
                pass

    if isinstance(value, dict) and isinstance(prop_schema.get("properties"), dict):
        return coerce_arguments(value, prop_schema)

    if isinstance(value, list) and isinstance(prop_schema.get("items"), dict):
        item_schema = prop_schema["items"]
        return [coerce_value_for_schema(item, item_schema) for item in value]

    return value


def coerce_arguments(
    arguments: Optional[Dict[str, Any]],
    input_schema: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    """Coerce a tool call's arguments dict against its JSON Schema."""
    if not arguments or not isinstance(arguments, dict):
        return {}
    if not isinstance(input_schema, dict):
        return dict(arguments)

    props = input_schema.get("properties")
    if not isinstance(props, dict):
        return dict(arguments)

    coerced: Dict[str, Any] = {}
    for key, val in arguments.items():
        coerced[key] = coerce_value_for_schema(val, props.get(key))
    return coerced


def truncate_and_spill_text(
    text: str,
    log_dir: Path,
    *,
    pid_tag: Optional[int] = None,
    tool_name: str = "tool",
    max_bytes: int = 512 * 1024,
    head_bytes: int = 128 * 1024,
    tail_bytes: int = 384 * 1024,
) -> str:
    """Cap text output at <= max_bytes (default 512 KB: 128 KB head + 384 KB tail) and dump full output to log_dir (.mcp-runtime/logs)."""
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text

    log_dir.mkdir(parents=True, exist_ok=True)
    effective_pid = pid_tag if pid_tag is not None else os.getpid()
    ts_ms = int(time.time() * 1000)
    safe_tool = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in tool_name)[:40]
    log_file = log_dir / f"pid_{effective_pid}_{ts_ms}_{safe_tool}.log"
    log_file.write_bytes(encoded)

    if pid_tag is not None:
        latest_pid_log = log_dir / f"pid_{pid_tag}.log"
        try:
            latest_pid_log.write_bytes(encoded)
        except Exception:
            pass

    omitted_bytes = max(0, len(encoded) - (head_bytes + tail_bytes))
    banner = (
        f"\n\n... [TRUNCATED {omitted_bytes:,} BYTES BY LOCAL MCP GATEWAY "
        f"(total={len(encoded):,} bytes > {max_bytes:,} bytes cap). "
        f"Full untruncated output saved to: {log_file} — use local_pc_read_file with offset/length to inspect] ...\n\n"
    ).encode("utf-8")

    avail = max(1024, max_bytes - len(banner))
    h_len = min(head_bytes, avail // 3)
    t_len = max(512, avail - h_len)

    head_str = encoded[:h_len].decode("utf-8", errors="ignore")
    tail_str = encoded[-t_len:].decode("utf-8", errors="ignore")
    return head_str + banner.decode("utf-8") + tail_str


def normalize_and_cap_tool_result(
    raw_result: Dict[str, Any],
    log_dir: Path,
    *,
    tool_name: str,
    pid_tag: Optional[int] = None,
    max_bytes: int = 512 * 1024,
    head_bytes: int = 128 * 1024,
    tail_bytes: int = 384 * 1024,
) -> Dict[str, Any]:
    """Ensure MCP CallToolResult has text/image content only (no structuredContent bloat) and <= max_bytes text."""
    is_error = bool(raw_result.get("isError", False))
    raw_content = raw_result.get("content")

    normalized_items: List[Dict[str, Any]] = []
    if isinstance(raw_content, list) and raw_content:
        for item in raw_content:
            if not isinstance(item, dict):
                normalized_items.append({"type": "text", "text": str(item)})
                continue
            item_type = item.get("type")
            if item_type == "text":
                txt = str(item.get("text") or "")
                capped = truncate_and_spill_text(
                    txt,
                    log_dir,
                    pid_tag=pid_tag,
                    tool_name=tool_name,
                    max_bytes=max_bytes,
                    head_bytes=head_bytes,
                    tail_bytes=tail_bytes,
                )
                normalized_items.append({"type": "text", "text": capped})
            elif item_type in ("image", "audio"):
                data_str = str(item.get("data") or "")
                if len(data_str) > 256 * 1024:
                    ext = "png" if "png" in str(item.get("mimeType", "png")) else "bin"
                    media_path = log_dir / f"media_{os.getpid()}_{int(time.time() * 1000)}.{ext}"
                    try:
                        media_path.write_bytes(base64.b64decode(data_str))
                        normalized_items.append(
                            {
                                "type": "text",
                                "text": f"[Saved large {item_type} ({len(data_str):,} b64 chars) to {media_path}]",
                            }
                        )
                    except Exception:
                        normalized_items.append(
                            {"type": "text", "text": f"[Omitted oversized {item_type} ({len(data_str):,} chars)]"}
                        )
                else:
                    normalized_items.append(item)
            else:
                serialized = json.dumps(item, ensure_ascii=False)
                capped = truncate_and_spill_text(
                    serialized,
                    log_dir,
                    pid_tag=pid_tag,
                    tool_name=tool_name,
                    max_bytes=max_bytes,
                    head_bytes=head_bytes,
                    tail_bytes=tail_bytes,
                )
                normalized_items.append({"type": "text", "text": capped})
    else:
        fallback_text = json.dumps(raw_result, ensure_ascii=False, indent=2)
        capped = truncate_and_spill_text(
            fallback_text,
            log_dir,
            pid_tag=pid_tag,
            tool_name=tool_name,
            max_bytes=max_bytes,
            head_bytes=head_bytes,
            tail_bytes=tail_bytes,
        )
        normalized_items.append({"type": "text", "text": capped})

    return {
        "content": normalized_items,
        "isError": is_error,
    }
