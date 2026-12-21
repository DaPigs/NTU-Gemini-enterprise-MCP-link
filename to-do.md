# Project To-Do List (Gemini Enterprise + MCP SuperAssistant)
Updated: 2026-12-21 | Companion to `about.md`

> Note for AI Maintainers: See `about.md` for architecture, file lookup guide, and build/validator guardrails.

---

## 1. Bugs to Fix

- [x] **Bug A — Historical Tool Calls Re-Execute on Page Refresh/Load**
  - **Done (2026-12-10):** Added 3-layer page-load & historical-turn suppression across `gemini-enterprise.adapter.ts` (`hasLiveTurnInCurrentSession` + `historicalPreElements` snapshot + latest-`ucs-summary` turn check via `canAutoExecuteBlock()`), `gemini-enterprise-hud.ts` (`onLiveTurnInitiated` hook on real submissions/streams), `mutationObserver.ts` (`__mcpInitialScanActive` across initial & chunked scans), `functionBlock.ts` (`shouldSuppressHistoricalAutoExecute()`), and `storage.ts` / `components.ts` (normalized session URL keys, `MAX_ENTRIES_PER_URL: 250`, and recording failed executions).

- [x] **Bug B (Fixed 2026-12-10) — MCP Omnibar Button Corner Style Regression**
  - **User Report:** *"In your new update, you have changed the style of the MCP button (or new changes broke its style) and it is now a rectangle with sharp corners, revert its style to the previous rounded version."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts` (`injectMCPPopover()`), `components/mcpPopover/mcpPopover.tsx`, `plugins/adapters/gemini.adapter.ts` (`.mcp-gemini-button-base`).

- [x] **Bug C — Existing-Chat Prompt Auto-Inserts Bridge Instructions**
  - **Done (2026-12-10):** Fixed `isNewConversationTurnOne()` and synchronous `syncUrlTrackingState()` in `gemini-enterprise.adapter.ts` to immediately reject any `/session/<non-dash-id>` URL, any view where a live turn has already started, and any view with a visible `ucs-summary`, while resetting cleanly when clicking "New Chat" (`/home` or `/session/-`).

- [x] **Bug D — Premature Completion Notification & Timer Reset Between Tool Calls**
  - **Done (2026-12-10):** Replaced timer-luck race with deterministic zero-gap lifecycle flags across `functionBlock.ts` (`window.__mcpAutoExecScheduled` held from `setupOptimizedAutoExecution()` entry until `__mcpExecPending` increments), `mutationObserver.ts` (`window.__mcpDeferredToolCallPending` held across the post-Stop deferred `<pre>` render window with a 3-tick abort guard), `automation.service.ts` (`window.__mcpPendingAutoInsert` mirrored from `pendingInserts`), and `gemini-enterprise-hud.ts` (`isToolCurrentlyExecuting()`, `isAutoSubmitBridgeInFlight()`, and `isBusy` checks).

- [x] **Bug E (Fixed 2026-12-10) — Strengthen Security Policy Violation Detection (Only Actual Notifications; Never on Refresh)**
  - **User Report:** *"strengthen the detection of violation so it only triggers when an actual notification is sent by Gemini Enterprise. It should not be triggered when the page is refreshed."*
  - **Context:** Automated filter-recovery notice previously fired when assistant prose merely quoted refusal text or while historical turns hydrated on page reload (`F5`). Inspect the live DOM structure on the example session URL above so detection matches only genuine Gemini Enterprise violation notifications emitted during an active turn.
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise-hud.ts` (`findViolationLeafElements()`, `checkNewPolicyViolations()`, `seedExistingViolations()`).

- [x] **Bug F (Fixed 2026-12-10; Auto-Sends Only When Auto Submit Is ON) — Violation Recovery Prompt Inserted But Not Automatically Sent**
  - **User Report:** *"One more bug discovered, when violation is triggered, the prompt is automically in the prompt text box but it is not automatically sent."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts` (`runPolicyViolationRecovery()`, `submitForm()`, `waitForSubmitButton()`), `services/input-chips.ts`.

- [x] **Bug G (Fixed 2026-12-10) — Session Tool Call Log Compacts Into One Screen Instead of Scrolling**
  - **User Report:** *"When the session tool call list is getting long, the log will compact everything into 1 screen instead of making it scrollable. Change the design to make it scrollable."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise-hud.ts` (`renderLogPopover()`, `#ge-tool-log-host` flex container `overflow-y: auto` and row `flex-shrink: 0` styles).

- [x] **Bug H (Fixed 2026-12-10) — Manual Insert Feature Not Working in MCP Button, Configure Page, and Sidebar**
  - **User Report:** *"The insert feature in MCP button, configure page and sidebar is not working."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/components/mcpPopover/mcpPopover.tsx` (MCP button & configure modal insert handlers), `components/sidebar/Instructions/InstructionManager.tsx` (sidebar insert handler), `plugins/adapters/gemini-enterprise.adapter.ts` (`insertText()`, `getChipAnchors()`), and `services/input-chips.ts` (`tryCapture()`).

- [x] **Bug I (Fixed 2026-12-10) — Multi-Invoke XML Tool Calls Dropped Calls #2..N & Overwrote Parameters**
  - **Done (2026-12-10):** Added CDATA-aware `splitXMLFunctionSegments()` + `analyzeXMLSegment()` in `parser/functionParser.ts`, enabled multi-card XML rendering + parameter isolation in `renderer/functionBlock.ts` & `components.ts`, added `pendingInserts` coalesced auto-submit gating in `services/automation.service.ts`, and rendered all coalesced `function_result` blocks in `renderer/functionResult.ts` (live-verified in manual and full-auto modes).

- [x] **Bug J (Fixed 2026-12-17) — Server-Side Citation-Bracket Stripping Corrupts Positive Integer Array Indices Inside Tool Calls**
  - **Done (2026-12-17):** Verified that Gemini Enterprise's server-side saved-memory citation processor strips literal positive-integer brackets matching active memory source IDs out of streamed tool blocks while leaving `[0]` intact. Added explicit Citation-Bracket Protection rules in `local-mcp-gateway/gateway/bridge_prompt.md` and `gemini_enterprise.ts` instructing the model to use destructuring, `.at(1)`, or parenthesized indices (`items[(1)]`).

- [x] **Bug K (Fixed 2026-12-17) — Multi-Call Batch Premature Auto-Submit & Cross-Turn Queue Leakage (`>12` Calls)**
  - **Done (2026-12-17):** Fixed `scheduleCoalescedSubmit()` in `MCP-SuperAssistant/pages/content/src/services/automation.service.ts` to check `window.__mcpAutoExecScheduled > 0` and `window.__mcpDeferredToolCallPending` alongside `window.__mcpExecPending > 0`, closing the `autoExecuteDelay + 500ms` handoff window where tail-end calls could be split into the next turn.

- [x] **Bug L (Fixed 2026-12-17) — XML Tool Calls Containing `"type"` Inside CDATA Misclassified as JSONL & Drop All Parameters**
  - **Done (2026-12-17):** Fixed XML-vs-JSON format detection across `jsonFunctionParser.ts` (`parseJSONLine` strict `VALID_JSON_CALL_TYPES` check + XML head bailout in `containsJSONFunctionCalls`), `parameterParser.ts` (`isJSONFormat`), `components.ts`, and `streamObserver.ts` so XML tool blocks containing JSON Schema literals (`"type": ...`) inside CDATA never route into the JSONL parser or drop parameters.

- [x] **Bug M (Fixed 2026-12-17) — Auto-Execute Intermittently Skipped on Repeated/Polling Tool Calls & Post-Stream DOM Swaps**
  - **Done (2026-12-17):** Diagnosed via live DevTools state dump (`mcp_url_based_function_history` + `block-1797505077577-di20aip`) and fixed all three auto-execute drop paths across `functionBlock.ts` and `gemini-enterprise-hud.ts`: (1) scoped Gemini Enterprise auto-execution deduplication to the enclosing `<ucs-summary>` turn (`WeakMap` `turnScheduledKeys` / `turnExecutedKeys`) instead of session-wide URL history so legitimate repeat calls (`local_pc_read_process` polling, repeated `pnpm build` / `git status` / `local_pc_read_file` with `call_id="1"`) execute reliably every turn while preserving historical/refresh suppression (`canAutoExecuteBlock`); (2) added `.isConnected` checks on `renderedFunctionBlocks`, deferred `markFunctionExecuted` until actual button enqueue, and reversed `findReplacementBlock()` to search newest-first within the active turn while skipping already-running/completed cards; and (3) added `Ctrl+Enter` / `Cmd+Enter` and suggested-question chip submission triggers in `GeminiEnterpriseHud`.

- [x] **Bug N (Fixed 2026-12-21) — Missing `Run` Button on XML Tool Cards Mentioning JSONL Keywords & Structural CDATA/Fence Hardening**
  - **Done & Verified (2026-12-21):** Fixed four parser/renderer edge cases across `MCP-SuperAssistant` (`components.ts`, `functionParser.ts`, `parameterParser.ts`, `streamObserver.ts`) and rebuilt `MCP-SuperAssistant/dist`: (1) added `!isXmlToolBlock` guard in `components.ts` (`extractFunctionName()`) so XML `<function_calls>` cards whose `CDATA` payloads mention JSONL start keys no longer return `null` and skip rendering `.execute-button`; (2) added `findStructuralCdataEnd()` (`functionParser.ts`) and `scanStructuralXmlParameters()` / `unwrapStructuralCdata()` (`parameterParser.ts`) plus Stage-3 `CDATA` skipping, `regex.lastIndex` advance, and unclosed-`CDATA` stream break so split `CDATA` chains, unsplit terminators, and inner `</parameter>` docstrings never truncate code or create phantom parameter rows; (3) gated `hasIncompleteJSON` on `isJSON` in `streamObserver.ts`; and (4) added the Rule 5 no-literal-triple-backtick guardrail in `local-mcp-gateway/gateway/bridge_prompt.md` to prevent `<ucs-fast-markdown>` fence-splitting.

---

## 2. Performance Optimizations & Architecture Questions

- [x] **Optimization 1 — Suppress Slow Gradual Word-by-Word Rendering & Buffer Active Streams (Keep Thought Process Intact)**
  - **Done & Live-Verified (2026-12-11):** Implemented Option B stream buffering in `chrome-extension/public/ge-fast-stream.js` (`__geFastStreamPatched_v4`) + `gemini-enterprise.adapter.ts` and built to `dist/ge-fast-stream.js`. Suppresses `ucs-text-streamer`'s character-by-character typewriter RxJS drip (`AL`, `FC`, `Da`) and intermediate `<ucs-fast-markdown>` re-parses during streaming on non-thought outputs, showing a lightweight `Receiving response · X KB…` pill (with a `250ms` Stop-button safety flusher) and rendering the complete response in a single pass once streaming finishes while keeping `ucs-agent-thoughts` live.

- [x] **Optimization 2 — Eliminate Long-Conversation Initial Load / Refresh Freeze**
  - **Done & Live-Verified (2026-12-10):** Eliminated O(N²) Shadow-DOM rescans, per-historical-card `setInterval` leaks, and full-DOM policy-violation walks across `mutationObserver.ts`, `functionBlock.ts`, `streamObserver.ts`, and `gemini-enterprise-hud.ts`.

- [x] **Optimization 5 — Eliminate Long-Chat Multi-Second Freezes Across Submit, Thinking SSE, Chip-Flush & Streaming**
  - **Done & Live-Verified (2026-12-11 on 193-turn / 173k-element session):**
    1. `chrome-extension/public/ge-fast-stream.js` (`__geFastStreamPatched_v4`): Added `patchSummary()` gating Closure `ReactiveElement.shouldUpdate` (`Gla`) on completed historical `<ucs-summary>` elements so parent-rebound `.answer` / `.attachments` refs from `ucs-conversation.render()` (`gjf`) short-circuit in `< 0.01ms` instead of cascading across 180+ `<ucs-fast-markdown>` trees (`2,005.3 ms/pkt` → `72.4 ms` single / `6.6 ms/pkt` streaming burst, `> 300×` faster); fixed `isConvValueStreaming()` to read `convVal?.messages?.at(-1)` (`isPartial` / `STREAMING`) and `convVal?.session` with adaptive `180–600ms` throttling + empty-`changedProps` (`_.dE`) coalescing; fixed `NodeList.item(i)` in `findSearchBarDeep()`; and removed `.turn:not(:nth-last-child(-n+2))` `contain-intrinsic-size: auto 500px` to eliminate backward scroll bounce on Submit.
    2. `gemini-enterprise-hud.ts`: Added unified `shouldSkipHudShadowHost()` filtering `md-*` (`~13.2k` roots), `ucs-agent-thoughts`, `ucs-text-streamer`, `ucs-response-markdown`, `ucs-fast-markdown`, and `ucs-query`; switched `isToolCurrentlyExecuting()` to reverse `__mcpKnownShadowRoots` lookup; scoped `STOP_SELECTOR` to composer roots; and ignored `.ProseMirror` / user-bubble / thought mutations.
    3. `dom.ts`, `streamObserver.ts`, `mutationObserver.ts`, & `functionResultObserver.ts`: Wired deep queries to reverse-iterate `__mcpKnownShadowRoots`; scoped incremental scans to `dirtyShadowRoots` + O(1) `.turn.last ucs-summary` targeted markdown/streamer hosts; and bypassed light-DOM `functionResultObserver` on `vertexaisearch.cloud.google.com` + `.ProseMirror` during chip flush.
    4. `InstructionManager.tsx` & `themeDetector.ts`: Replaced `500ms` `setInterval` instruction regeneration with `useToolStore.subscribe(...)` and removed the `1000ms` `style.width` `ResizeObserver` poll.

- [x] **Optimization 3 — Avoid Full-File Regeneration on Minor Code Fixes (Hybrid Scratchpad + Surgical `edit_block`)**
  - **Done (2026-12-10):** Implemented hybrid approach across `local-mcp-gateway/gateway/config.py`, `native_tools.py`, and `gemini_enterprise.ts`: (1) `local_pc_codemode_execute` now auto-persists inline scripts to `.mcp-runtime/scratch/` (`script_name` / `last_codemode.py`), supports `script_path` re-execution without resending code, and prints line-numbered error context (`>> line`) on exceptions; (2) `local_pc_edit_block` now returns `difflib` closest-match line hints on substring misses; (3) Windows PowerShell & child processes enforce UTF-8 + Git `bin` on `PATH`; and (4) `gemini_enterprise.ts` enforces surgical `edit_block` recovery and citation-safe indexing (restart Local MCP Gateway + reload extension to activate live).

- [x] **Optimization 4 — Increase File-Read / Tool-Result Max Length Safely**
  - **Done (2026-12-10):** Raised single global cap from `12 KB` (`12,288` bytes) to **`512 KB` (`524,288` bytes)** (`128 KB` head + `384 KB` tail, optional `MCP_MAX_OUTPUT_BYTES` env override) in `local-mcp-gateway/gateway/config.py` and `middleware.py`, kept inline-only, raised `local_pc_read_file` default `length` to **`10,000` lines**, and added whole-line byte-budget pagination in `native_tools.py` (restart Local MCP Gateway to pick up changes).

- [x] **Optimization 6 (Done 2026-12-17) — Hot-Reloadable Gateway Prompt Templates (`GET /bridge-config`)**
  - **Done (2026-12-17):** Extracted bridge and filter-recovery instructions into live disk-backed Markdown templates (`local-mcp-gateway/gateway/bridge_prompt.md` and `filter_recovery_prompt.md`) served via `GET /bridge-config` (`server.py`) and fetched through the MV3 background service worker (`mcp:get-bridge-config` in `background/index.ts` -> `core/mcp-client.ts`) on connect/reconnect, bypassing host-page CSP/PNA restrictions and eliminating extension rebuilds when tuning prompt rules.

- [x] **Optimization 7 (Done 2026-12-17) — Tool-Call Ergonomics, WAF-Safe Reads, Trailing-Whitespace `edit_block`, Isolated Codemode & Process Wait/Alias Improvements**
  - **Done (2026-12-17):** Upgraded `local-mcp-gateway/gateway/native_tools.py` and `start-gateway.cmd` with: (a) `sanitize_triggers=True` on `local_pc_read_file` to neutralize platform input-filter trigger words without stripping code punctuation/operators; (b) unambiguous per-line trailing-whitespace fallback in `local_pc_edit_block`; (c) standalone `# mcp-scratch-prelude` imports, `isolated=True` fresh child-process execution, and automatic Windows `Git\bin` `PATH` propagation in `local_pc_codemode_execute`; and (d) `23.5s` default long-poll wait plus `timeout_ms`/`wait_ms`/`timeout_s` parameter aliases across `local_pc_start_process`, `local_pc_read_process`, and `local_pc_codemode_execute`.

- [x] **Optimization 8 (Done 2026-12-20) — 8-Suite MCP Expansion, Cross-Suite Redundancy Stripping, Isolated Serena LSP Runtime & Deterministic Gateway Middleware**
  - **Done & Live-Verified (2026-12-20):** Expanded `local-mcp-gateway` (`config.py`, `server.py`, `serena_context.yml`, `bridge_prompt.md`, `setup-runtime.ps1`) with four specialized MCP servers—`@upstash/context7-mcp` (`c7_*`), `codebase-memory-mcp` (`cbm_*`), isolated `serena-agent` (`serena_*` in `.mcp-runtime/venv-serena` with `--agent-interface tools --language-backend LSP` and headless dashboard flags), and `markitdown-mcp` + `markitdown[all]` (`md_*`). Added `DownstreamServerSpec.excluded_tools` catalog pruning across new and existing servers (`33+` duplicate/telemetry tools removed across `dc_*`, `agent360_*`, `cbm_*`, and `serena_*`, yielding `112` orthogonal tools), dash/underscore tool-name alias resolution, deterministic local path/`path=` -> `file:///` normalization for `md_convert_to_markdown`, one-shot `_serena_dirty_files` LSP sync notes after external file edits, and dynamically gated `{{SUITE_ROUTING_HINTS}}` in `bridge_prompt.md`.

- [x] **Optimization 9 (Done 2026-12-21) — Standalone Manual Fallback Relay Web App (`MCP-Recovery`)**
  - **Done & Verified (2026-12-21):** Built `./MCP-Recovery` (`app.py`, `parser.py`, `gateway_client.py`, `templates/index.html`, `static/app.js`, `static/styles.css`, `start-recovery.cmd`, and `recovery.md`) running on `http://127.0.0.1:3007` and persisted `flask` in `local-mcp-gateway/setup-runtime.ps1`. Provides one-click Turn-1 bridge bootstrap generation (`compact` / `full`), resilient parsing of raw/unformatted XML/CDATA/HTML-escaped/JSONL tool calls, local `get_tool_schema` & `tool_lookup` meta-tool resolution, sequential multi-call execution against `http://127.0.0.1:3006/mcp`, and ready-to-paste `<function_result>` formatting when upstream Gemini Enterprise DOM updates break extension hooks.
