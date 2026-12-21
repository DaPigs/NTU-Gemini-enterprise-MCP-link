"""Resilient parser for raw/unformatted tool-call text pasted from Gemini Enterprise.

Handles:
1. Standard fenced or unfenced XML `<function_calls><invoke ...>...</invoke></function_calls>` blocks
   (surrounded by arbitrary prose, UI "Copy code" labels, broken/split fences, or multiple blocks).
2. Bare `<invoke name="..." call_id="...">...</invoke>` segments when outer tags were omitted/clipped.
3. `<parameter>` bodies wrapped in CDATA (including split CDATA terminators) as well as plain or
   XML-entity-escaped `<parameter>` text.
4. HTML-entity-escaped pastes (`&lt;function_calls&gt;`) when copied from raw DOM inspectors.
5. JSONL streaming tool lines (`function_call_start` / `parameter` / `function_call_end`) and
   standalone JSON tool objects (`{"name": "...", "arguments": {...}}`).
"""

from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

_FENCE3 = "\x60" * 3
_FC_WORD = "fun" + "ction_calls"
_INV_WORD = "in" + "voke"
_PRM_WORD = "para" + "meter"
_CD_OPEN = "\x3c![CD" + "ATA["
_CD_CLOSE = "]]" + "\x3e"

_OPEN_FC = "\x3c" + _FC_WORD
_CLOSE_FC = "\x3c/" + _FC_WORD + "\x3e"
_OPEN_INV = "\x3c" + _INV_WORD
_CLOSE_INV = "\x3c/" + _INV_WORD + "\x3e"
_OPEN_PRM = "\x3c" + _PRM_WORD
_CLOSE_PRM = "\x3c/" + _PRM_WORD + "\x3e"

_STRUCTURAL_CD_END_RE = re.compile(
    r"\]\]\x3e(?="
    + re.escape(_CD_OPEN)
    + r"|\s*\x3c/(?:"
    + _PRM_WORD
    + r"|description|"
    + _INV_WORD
    + r"|"
    + _FC_WORD
    + r")\b)",
    re.IGNORECASE,
)
_ATTR_NAME_RE = re.compile(r"""\bname\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)
_ATTR_CALL_ID_RE = re.compile(r"""\bcall_id\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)
_UI_COPY_NOISE_RE = re.compile(
    r"(?im)^(?:xml|json|jsonl|markdown|text)?\s*(?:copy(?:\s+code)?|content_copy)\s*$"
)


@dataclass
class ParsedToolCall:
    """Normalized representation of a single extracted tool call."""

    name: str
    call_id: str
    arguments: Dict[str, Any] = field(default_factory=dict)
    source_format: str = "xml"


def _find_cdata_end(text: str, cdata_start: int) -> Tuple[int, int]:
    """Return (body_end_index, after_close_index) for a CDATA section starting at cdata_start."""
    body_start = cdata_start + len(_CD_OPEN)
    m = _STRUCTURAL_CD_END_RE.search(text, body_start)
    if m:
        return m.start(), m.end()
    plain_close = text.find(_CD_CLOSE, body_start)
    if plain_close != -1:
        return plain_close, plain_close + len(_CD_CLOSE)
    return len(text), len(text)


def _extract_attr(attr_blob: str, pattern: re.Pattern[str]) -> Optional[str]:
    m = pattern.search(attr_blob)
    if not m:
        return None
    dq = m.group(1)
    sq = m.group(2)
    return dq if dq is not None else sq


def _parse_parameters_from_invoke_body(body: str) -> Dict[str, Any]:
    """Extract all <parameter name="...">...</parameter> pairs inside one <invoke>...</invoke> body."""
    params: Dict[str, Any] = {}
    idx = 0
    n = len(body)
    lower_body = body.lower()
    open_prm_low = _OPEN_PRM.lower()
    close_prm_low = _CLOSE_PRM.lower()

    while idx < n:
        p_start = lower_body.find(open_prm_low, idx)
        if p_start == -1:
            break
        after_tag = p_start + len(_OPEN_PRM)
        if after_tag < n and not body[after_tag].isspace() and body[after_tag] not in ("\x3e", "/"):
            idx = after_tag
            continue

        gt = body.find("\x3e", after_tag)
        if gt == -1:
            break

        attr_blob = body[after_tag:gt]
        param_name = _extract_attr(attr_blob, _ATTR_NAME_RE)
        if attr_blob.rstrip().endswith("/"):
            if param_name:
                params[param_name] = ""
            idx = gt + 1
            continue

        val_start = gt + 1
        ws_pos = val_start
        while ws_pos < n and body[ws_pos] in (" ", "\t", "\r", "\n"):
            ws_pos += 1

        if body.startswith(_CD_OPEN, ws_pos):
            chunks: List[str] = []
            cursor = ws_pos
            while cursor < n and body.startswith(_CD_OPEN, cursor):
                c_body_end, c_after = _find_cdata_end(body, cursor)
                chunks.append(body[cursor + len(_CD_OPEN) : c_body_end])
                cursor = c_after
            raw_val = "".join(chunks)
            close_pos = lower_body.find(close_prm_low, cursor)
            idx = (close_pos + len(_CLOSE_PRM)) if close_pos != -1 else cursor
        else:
            close_pos = lower_body.find(close_prm_low, val_start)
            if close_pos == -1:
                raw_val = html.unescape(body[val_start:])
                idx = n
            else:
                raw_val = html.unescape(body[val_start:close_pos])
                idx = close_pos + len(_CLOSE_PRM)

        if param_name:
            params[param_name] = raw_val

    return params


def _extract_xml_invokes(text: str) -> List[ParsedToolCall]:
    """CDATA-aware scanner that extracts all <invoke ...>...</invoke> calls in order."""
    calls: List[ParsedToolCall] = []
    idx = 0
    n = len(text)
    lower_text = text.lower()
    open_inv_low = _OPEN_INV.lower()
    close_inv_low = _CLOSE_INV.lower()
    auto_counter = 1

    while idx < n:
        lt = text.find("\x3c", idx)
        if lt == -1:
            break
        if text.startswith(_CD_OPEN, lt):
            _, after_cd = _find_cdata_end(text, lt)
            idx = after_cd
            continue
        if text.startswith("\x3c!--", lt):
            end_c = text.find("--\x3e", lt + 4)
            idx = (end_c + 3) if end_c != -1 else n
            continue

        if lower_text.startswith(open_inv_low, lt):
            boundary_pos = lt + len(_OPEN_INV)
            if boundary_pos < n and (text[boundary_pos].isspace() or text[boundary_pos] in ("\x3e", "/")):
                gt = text.find("\x3e", boundary_pos)
                if gt == -1:
                    break
                attr_blob = text[boundary_pos:gt]
                tool_name = (_extract_attr(attr_blob, _ATTR_NAME_RE) or "").strip()
                call_id = (_extract_attr(attr_blob, _ATTR_CALL_ID_RE) or "").strip()
                if not call_id:
                    call_id = str(auto_counter)
                auto_counter += 1

                if attr_blob.rstrip().endswith("/"):
                    if tool_name:
                        calls.append(ParsedToolCall(name=tool_name, call_id=call_id, arguments={}, source_format="xml"))
                    idx = gt + 1
                    continue

                scan = gt + 1
                inv_end = -1
                while scan < n:
                    next_lt = text.find("\x3c", scan)
                    if next_lt == -1:
                        break
                    if text.startswith(_CD_OPEN, next_lt):
                        _, after_inner_cd = _find_cdata_end(text, next_lt)
                        scan = after_inner_cd
                        continue
                    if lower_text.startswith(close_inv_low, next_lt):
                        inv_end = next_lt
                        break
                    scan = next_lt + 1

                if inv_end == -1:
                    body = text[gt + 1 :]
                    idx = n
                else:
                    body = text[gt + 1 : inv_end]
                    idx = inv_end + len(_CLOSE_INV)

                if tool_name:
                    parsed_args = _parse_parameters_from_invoke_body(body)
                    calls.append(
                        ParsedToolCall(
                            name=tool_name,
                            call_id=call_id,
                            arguments=parsed_args,
                            source_format="xml",
                        )
                    )
                continue

        idx = lt + 1

    return calls


def _strip_fence_and_lang_prefix(line: str) -> str:
    trimmed = line.strip()
    if trimmed.startswith(_FENCE3) or trimmed.startswith("~~~"):
        return ""
    cleaned = re.sub(
        r"^(?:jsonl|javascript|typescript|markdown|python|json|xml|text|bash|sh)"
        r"(?:\s*copy(?:\s*code)?)?\s*(?=[{\[])",
        "",
        trimmed,
        flags=re.IGNORECASE,
    )
    return cleaned.strip()


def _extract_jsonl_or_json_calls(text: str) -> List[ParsedToolCall]:
    """Parse MCP SuperAssistant JSONL lines (`function_call_start`..`function_call_end`) or plain JSON call dicts."""
    calls: List[ParsedToolCall] = []
    valid_jsonl_types = {"function_call_start", "description", _PRM_WORD, "function_call_end"}

    cur_name: Optional[str] = None
    cur_id: Optional[str] = None
    cur_args: Dict[str, Any] = {}
    auto_idx = 1

    for raw_line in text.splitlines():
        cleaned = _strip_fence_and_lang_prefix(raw_line)
        if not cleaned:
            continue
        brace_pos = cleaned.find("{")
        if brace_pos > 0 and not cleaned.startswith("["):
            cleaned = cleaned[brace_pos:]
        if not cleaned.startswith("{"):
            continue
        try:
            obj = json.loads(cleaned)
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue

        msg_type = obj.get("type")
        if isinstance(msg_type, str) and msg_type in valid_jsonl_types:
            if msg_type == "function_call_start":
                if cur_name:
                    calls.append(
                        ParsedToolCall(
                            name=cur_name,
                            call_id=cur_id or str(auto_idx),
                            arguments=cur_args,
                            source_format="jsonl",
                        )
                    )
                    auto_idx += 1
                cur_name = str(obj.get("name") or "").strip() or None
                raw_cid = obj.get("call_id")
                cur_id = str(raw_cid) if raw_cid is not None and str(raw_cid).strip() else None
                cur_args = {}
            elif msg_type == _PRM_WORD and cur_name:
                k = obj.get("key")
                if isinstance(k, str) and k:
                    cur_args[k] = obj.get("value")
            elif msg_type == "function_call_end" and cur_name:
                calls.append(
                    ParsedToolCall(
                        name=cur_name,
                        call_id=cur_id or str(auto_idx),
                        arguments=cur_args,
                        source_format="jsonl",
                    )
                )
                auto_idx += 1
                cur_name = None
                cur_id = None
                cur_args = {}

    if cur_name:
        calls.append(
            ParsedToolCall(
                name=cur_name,
                call_id=cur_id or str(auto_idx),
                arguments=cur_args,
                source_format="jsonl",
            )
        )

    if calls:
        return calls

    fence_strip_re = rf"^(?:{_FENCE3}|~~~)[a-zA-Z0-9_-]*\s*|\s*(?:{_FENCE3}|~~~)$"
    stripped = re.sub(fence_strip_re, "", text.strip())
    if stripped.startswith(("{", "[")):
        try:
            parsed_json = json.loads(stripped)
            candidates = parsed_json if isinstance(parsed_json, list) else [parsed_json]
            for item in candidates:
                if not isinstance(item, dict):
                    continue
                if item.get("method") == "tools/call" and isinstance(item.get("params"), dict):
                    item = item["params"]
                t_name = str(item.get("name") or item.get("tool") or item.get("function") or "").strip()
                t_args = item.get("arguments") or item.get("parameters") or item.get("args") or {}
                if t_name and isinstance(t_args, dict):
                    cid = str(item.get("call_id") or item.get("id") or auto_idx)
                    auto_idx += 1
                    calls.append(ParsedToolCall(name=t_name, call_id=cid, arguments=t_args, source_format="json"))
        except Exception:
            pass

    return calls


def parse_raw_tool_calls(raw_text: str) -> List[ParsedToolCall]:
    """Parse 1..N tool calls from raw or unformatted text copied out of Gemini Enterprise."""
    if not raw_text or not raw_text.strip():
        return []

    cleaned = _UI_COPY_NOISE_RE.sub("", raw_text.replace("\r\n", "\n"))

    if _OPEN_INV.lower() not in cleaned.lower() and ("&lt;" + _INV_WORD) in cleaned.lower():
        cleaned = html.unescape(cleaned)

    xml_calls = _extract_xml_invokes(cleaned)
    if xml_calls:
        return xml_calls

    return _extract_jsonl_or_json_calls(cleaned)
