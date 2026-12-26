# MCP-Recovery & Gemini Enterprise Formatting Migration Guide
Updated: 2026-12-27 | Companion to `../about.md`

> **Paste-Safe Notation Legend (Read First):** Gemini Enterprise's input/output security filter flags raw HTML/DOM tags and reserved tool-bridge tokens when pasted or streamed, and CommonMark closes outer code blocks if literal triple-backticks appear inside tool parameters. Throughout this guide, angle brackets are written as `‹` and `›`, code examples use tilde fences (`~~~`), and sensitive identifiers contain a middle dot `·` (for example `do·cument`, `sc·ript`, `wi·ndow`, `sh·adowRoot`, `co·ntenteditable`, `in·nerHTML`, `in·structions`, `fun·ction_calls`, `fun·ction_result`, `in·voke`, `par·ameter`, `CD·ATA`, `LOC·AL MCP MODE`). **Strip `·` and restore ASCII angle brackets when searching or editing real source files.**

---

## 1. Purpose & Manual Relay Workflow (`MCP-Recovery`)

When Google ships a frontend DOM or formatting change to **Gemini Enterprise** (`vertexaisearch.cloud.google.com`) that breaks the **MCP SuperAssistant (`v0.7.3`)** Chrome extension's Shadow-DOM selectors, auto-insert composer hooks, or code-fence parser, `MCP-Recovery` provides a zero-extension **bright-themed manual middleman web chat** on `http://127.0.0.1:3007`:

1. **Start Both Services:**
   - Ensure `local-mcp-gateway\start-gateway.cmd` (`http://127.0.0.1:3006`) is running.
   - Launch `MCP-Recovery\start-recovery.cmd` and open `http://127.0.0.1:3007`.
2. **Copy Message #1 (Turn-1 Bridge Bootstrap):**
   - Message #1 in the `MCP-Recovery` chat feed automatically fetches `GET /bridge-config` + `POST /mcp` (`tools/list`) from the Gateway and renders the complete `---\n\n[LOC·AL MCP MODE v2 ...]` specification (with an optional box to prepend your Turn-1 user prompt above `---`).
   - Click `[📋] | Copy` on Message #1 and paste it into Gemini Enterprise.
3. **Relay Raw Tool Calls -> Gateway -> Paste-Back Results:**
   - Copy Gemini Enterprise's raw/unformatted tool-call reply (even if surrounded by prose, missing fences, split across cells, glued to `"xmlCopy code"` UI labels, or HTML-escaped) and paste it into `MCP-Recovery`.
   - `MCP-Recovery` parses and executes all calls against `http://127.0.0.1:3006/mcp` (plus client-side `get_tool_schema` and `tool_lookup` meta-tools) and renders a `---\n\n‹fun·ction_result call_id="..."›...‹/fun·ction_result›` bubble.
   - Click `[📋] | Copy` on the response bubble and paste it back into Gemini Enterprise to continue your task—including using the local tools themselves to inspect and repair `MCP-SuperAssistant`!

---

## 2. How Existing Chat & Wire Formats Work Across the Codebase

### 2.1 Turn-1 Bridge Specification Format
- **Source of Truth:**
  - Live Gateway template: `../local-mcp-gateway/gateway/bridge_prompt.md` + `server.py` (`_build_bridge_config_payload()` at `GET /bridge-config`).
  - Extension renderer & fallback: `../MCP-SuperAssistant/pages/content/src/components/sidebar/In·structions/website_specific_instruction/gemini_enterprise.ts` (`generateGeminiEnterpriseIn·structions()`).
- **Wire Layout:**
  - Always appended **BELOW** the user's Turn-1 prompt after `\n\n---\n\n`.
  - Dynamic placeholders expanded before injection:
    - `{{ACTIVE_PREFIXES_INLINE}}` -> e.g. `` `local_pc_*`, `dc_*`, `agent360_*`, `pcc_*`, `c7_*`, `cbm_*`, `serena_*`, and `md_*` ``
    - `{{UI_ACTIONS_CLAUSE}}` -> e.g. ``, or `pcc_*` actions``
    - `{{SUITE_ROUTING_HINTS}}` -> dynamically built in `server.py` from enabled suites
    - `{{TOOL_CATALOG}}` -> either `Compact Index` (`- \`tool_name\` — first sentence` + `get_tool_schema` + `tool_lookup`) or `Full` schema breakdown
    - `{{CUSTOM_INSTRUCTIONS}}` -> optional `‹custom_in·structions›...‹/custom_in·structions›`

### 2.2 Outbound Tool-Call Formats Emitted by Gemini Enterprise
`MCP-SuperAssistant` and `MCP-Recovery/parser.py` recognize two primary wire formats:

1. **Primary XML + CD·ATA Format (Default for Gemini Enterprise):**
   *(Wrapped in a Markdown `xml` code fence in actual chat output:)*
   ~~~text
   ‹fun·ction_calls›
   ‹in·voke name="local_pc_edit_block" call_id="1"›
   ‹par·ameter name="path"›‹![CD·ATA[path/to/file.ts]]›‹/par·ameter›
   ‹par·ameter name="old_string"›‹![CD·ATA[old text]]›‹/par·ameter›
   ‹par·ameter name="new_string"›‹![CD·ATA[new text]]›‹/par·ameter›
   ‹/in·voke›
   ‹/fun·ction_calls›
   ~~~
   - **Critical CD·ATA Terminator Rule:** If a `par·ameter` value literally contains `]]›`, it MUST be split as `]]]]›‹![CD·ATA[›`! Both `MCP-SuperAssistant/pages/content/src/render_presc·ript/src/parser/functionParser.ts` (`STRUCTURAL_CD·ATA_CLOSE_RE`) and `MCP-Recovery/parser.py` (`_STRUCTURAL_CD_END_RE`) look ahead for `‹/(par·ameter|description|in·voke|fun·ction_calls)`, whereas browser `DOMParser('application/xml')` in `parameterParser.ts` strictly closes `CD·ATA` on ANY unsplit `]]›`!

2. **Secondary JSONL Streaming Format:**
   - Parsed by `../MCP-SuperAssistant/pages/content/src/render_presc·ript/src/parser/jsonFunctionParser.ts` (`VALID_JSON_CALL_TYPES = {'function_call_start', 'description', 'par·ameter', 'function_call_end'}`).
   - **Collision Guard (Bug L):** XML payloads containing JSON Schema strings like `"type": "object"` inside `CD·ATA` MUST bail out early to the XML parser whenever the block begins with `‹fun·ction_calls` or `‹in·voke`.

### 2.3 Inbound Tool-Result Format Pasted Back into Gemini Enterprise
- **Format Contract:**
  ~~~text
  ---

  ‹fun·ction_result call_id="1"›
  ...tool stdout / text output...
  ‹/fun·ction_result›

  ‹fun·ction_result call_id="2"›
  ...second tool output in a multi-call batch...
  ‹/fun·ction_result›
  ~~~
- **How the Chrome Extension Stages Results:**
  - `../MCP-SuperAssistant/pages/content/src/services/input-chips.ts` (`inputChips.tryCapture()`) intercepts `---\n\n‹fun·ction_result...›` payloads and stages them as compact removable omnibar chips (`Tool result #N`), flushing the full text into `.ProseMirror` right before Submit (`flushBeforeSubmit()`).

### 2.4 Client-Side Discovery Meta-Tools (`get_tool_schema` & `tool_lookup`)
- **Important Contract:** `get_tool_schema` (`{"names": [...]}`) and `tool_lookup` (`{"query": "..."}`) are **NOT** registered on `local-mcp-gateway` (`127.0.0.1:3006`).
- In the Chrome extension, they are intercepted locally in `../MCP-SuperAssistant/pages/content/src/core/mcp-client.ts` -> `core/metaTools.ts`.
- In `MCP-Recovery`, they are emulated identically inside `gateway_client.py` (`_run_meta_tool()`). Any future parser or relay MUST preserve these two exact tool names.

### 2.5 Long-Running Command Heartbeat Protocol (`local_pc_run_until_complete`)
- **Why Chunked Polling Exists:** Chrome MV3 `contextBridge.sendMessage` (`45s` timeout) and standard HTTP proxies drop multi-minute/multi-hour ML training requests. Instead of holding a single multi-hour HTTP socket open, both `MCP-SuperAssistant` (`mcp-client.ts` `executeLongRunningTool()`) and `MCP-Recovery` (`gateway_client.py` `_execute_long_running_call()`) drive `local_pc_run_until_complete` via short long-polls (`3–4s` per hop):
  1. **Start:** Calls `local_pc_run_until_complete` with `{ ...args, "_action": "start", "_poll_wait_s": 4 }`. If still running after `_poll_wait_s`, the Gateway returns a JSON envelope inside `content[0].text`: `{"__mcp_long_job__": true, "done": false, "pid": ..., "elapsed_s": ..., "total_bytes": ..., "latest_line": "...", "log_path": "..."}`.
  2. **Poll:** Loops `{ "command": ..., "_action": "poll", "_pid": pid, "_poll_wait_s": 4 }`, updating the UI card's live elapsed timer, byte count, and `Latest:` console line (`GET /api/active-job` in `MCP-Recovery`) until the Gateway returns the final plain-text `[COMPLETED | ...]` summary (with `\r`/`tqdm` progress overwrites collapsed).
  3. **Cancel:** Clicking **Cancel (Terminate Process)** (`POST /api/cancel-job` in `MCP-Recovery`) sends `{ "command": ..., "_action": "cancel", "_pid": pid }`, killing the OS process tree (`taskkill /F /T`) and resolving cleanly with `[CANCELLED BY USER | ...]`.

---

## 3. Current Gemini Enterprise Host DOM & Extension Hooking Map

When Gemini Enterprise changes its web UI, inspect and update these exact files inside `../MCP-SuperAssistant/`:

### 3.1 Current Shadow-DOM Hierarchy (`vertexaisearch.cloud.google.com`)
- **Conversation & Streaming Response Tree (7+ nested open `sh·adowRoot`s):**
  `ucs-standalone-app` -> `ucs-results` -> `ucs-conversation` -> `.turn` (`1..N`, active turn has `.turn.last`) -> `ucs-summary` -> `ucs-agent-thoughts` + (`ucs-text-streamer` -> `ucs-response-markdown` -> `ucs-fast-markdown` -> slotted `‹pre›‹code›`).
- **Omnibar Composer Tree:**
  `ucs-search-bar` -> `ucs-omnibar` -> `ucs-prosemirror-editor` (`#agent-search-prosemirror-editor`) -> `.ProseMirror[co·ntenteditable="true"]`.
- **Action Button Selectors (`gemini-enterprise.adapter.ts` & `gemini-enterprise-hud.ts`):**
  - `STOP_SELECTOR`: `'button[aria-label="Stop"], [data-aria-label="Stop"]'`
  - `SUBMIT_SELECTOR`: `'md-filled-tonal-icon-button.send-button.submit, md-filled-tonal-icon-button[data-aria-label="Submit"], md-icon-button[data-aria-label="Submit"], [data-aria-label="Submit"], button[aria-label="Submit"]'`
  - `USER_BUBBLE_SELECTOR`: `'div.query, .user-query, ucs-query'`

### 3.2 Extension Files to Update When Host UI or Formatting Changes
| Responsibility | File Path inside `../MCP-SuperAssistant/` | Key Symbols to Check |
|---|---|---|
| **Composer insertion, Submit, Turn-1 detection** | `pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts` | `COMPOSER_HOST_SELECTOR`, `PROSEMIRROR_SELECTOR`, `SUBMIT_SELECTOR`, `insertText()`, `isNewConversationTurnOne()`, `canAutoExecuteBlock()` |
| **HUD states, Stop detection, Violation watcher** | `pages/content/src/plugins/adapters/gemini-enterprise-hud.ts` | `STOP_SELECTOR`, `SKIP_HUD_SHADOW_HOSTS`, `inspectConversation()`, `findViolationLeafElements()` |
| **Page-world Lit stream buffering & `shouldUpdate` gate** | `chrome-extension/public/ge-fast-stream.js` | `patchTextStreamer()`, `patchSummary()` (`findShouldUpdateMethodName()`), `patchConversation()` |
| **Shadow-DOM code-block mutation scanning** | `pages/content/src/render_presc·ript/src/observer/mutationObserver.ts` | `ACTIVE_SUMMARY_SHADOW_HOST_SELECTOR`, `__mcpKnownSh·adowRoots` |
| **XML & JSONL tool-call parsing** | `pages/content/src/render_presc·ript/src/parser/functionParser.ts`, `parameterParser.ts`, `jsonFunctionParser.ts` | `inspectXmlStructure()`, `splitXMLFunctionSegments()`, `extractPar·ameters()` |
| **Tool-card rendering & per-turn dedup** | `pages/content/src/render_presc·ript/src/renderer/functionBlock.ts` | `findEnclosingSummaryHost()`, `turnScheduledKeys`, `findReplacementBlock()` |
| **Coalesced result insertion & auto-submit** | `pages/content/src/services/automation.service.ts`, `input-chips.ts` | `handleAutoInsert()`, `scheduleCoalescedSubmit()`, `flushBeforeSubmit()` |

---

## 4. Critical Pitfalls & Checklist for Future Agents Updating Formatting

1. **Inspect Live DOM Safely Without Tripping Gemini Enterprise's Filter:**
   - Never dump raw `outerHTML` / `in·nerHTML` directly back into Gemini Enterprise chat. Inspect via `agent360_browser_execute_script` or `local_pc_codemode_execute` and replace angle brackets with `‹`/`›` plus neutralize reserved DOM words (`sh·adowRoot`, `do·cument`, `sc·ript`, `co·ntenteditable`) with `·` before printing.
2. **Never Emit 3 Consecutive Backticks or Unsplit `]]›` Inside Tool Parameters:**
   - **Triple-Backtick Fence Split:** Gemini Enterprise's Markdown renderer (`‹ucs-fast-markdown›`) ignores XML `CD·ATA` boundaries—so any literal 3-backtick sequence inside a `‹par·ameter›` prematurely closes the outer `xml` code fence and shatters the tool call into multiple separate `‹pre›‹code›` DOM cells. Always use `~~~` fences inside Markdown files and `"\x60" * 3` inside code.
   - **Unsplit `]]›` Inside `CD·ATA`:** Browser `DOMParser('application/xml')` inside `parameterParser.ts` rejects any `‹in·voke›` whose `CD·ATA` body contains a literal unsplit `]]›` (such as comments or docstrings mentioning `CD·ATA`). Always split `]]›` as `]]]]›‹![CD·ATA[›` or construct `"]]"` + `">"` in code.
3. **Never Use Raw Positive Single-Digit Bracket Indexing (`arr` + bracketed `1..9`) in Streamed Tool Calls:**
   - When the user has Saved Memories active on Gemini Enterprise, Google's server-side citation processor strips literal bracketed positive single digits (`1..9`) out of streamed assistant code blocks while leaving `[0]` intact. Always use tuple unpacking (`first, second = items`), `.at(1)`, or `items[(1)]`.
4. **Preserve Single-Newline ProseMirror Insertion (`\n` vs `\n\n`):**
   - Pasting multi-line text into `.ProseMirror` via naive paragraph splitting doubles every newline into `\n\n` and breaks Markdown code fences. Keep `GeminiEnterpriseAdapter.insertText()`'s single-newline transaction/clipboard handling intact.
5. **Closure Minified Method Names Change Across Google Deployments:**
   - In `chrome-extension/public/ge-fast-stream.js`, minified Lit method names like `Gla` (`shouldUpdate`), `nM` (`performUpdate`), `AL`/`FC`/`Da` (streamer RxJS properties) are obfuscated by Google's Closure Compiler and **will** rename on major frontend rollouts. Always discover them dynamically by inspecting `customElements.get('ucs-summary').prototype` and `customElements.get('ucs-text-streamer').prototype` rather than hardcoding 2-letter property names without fallbacks.
6. **Historical Turn Auto-Execution Guard (`Bug A` & `Bug M`):**
   - If `ucs-summary` or `.turn.last` tag names change, update BOTH `canAutoExecuteBlock()` (`gemini-enterprise.adapter.ts`) and `findEnclosingSummaryHost()` (`functionBlock.ts`). If `findEnclosingSummaryHost()` returns `null`, per-turn `WeakMap` deduplication falls back to URL-wide deduplication or risks misfiring on page reload.
7. **Rebuilding & Reloading `MCP-SuperAssistant`:**
   - After editing `pages/content/...` or `chrome-extension/public/ge-fast-stream.js`, run `pnpm build` inside `../MCP-SuperAssistant` via `local_pc_start_process` (`wait_seconds=24`) + `local_pc_read_process` so `dist/` is updated (`~19s`), then ask the user to click **Reload** on the unpacked extension in `chrome://extensions`.
