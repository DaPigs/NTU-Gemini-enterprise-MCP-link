# Project To-Do List (Gemini Enterprise + MCP SuperAssistant)
Updated: 2026-12-10 | Companion to `about.md`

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
  - **User Report:** *"strengthen the detection of violation so it only triggers when an actual notification is sent by Gemini Enterprise. You may access `https://vertexaisearch.cloud.google.com/u/4/home/cid/39bc6644-69da-426c-8971-bbfc89f33c6a/r/session/8353641435735701093?hl=en_US` for an example. It should not be triggered when the page is refreshed."*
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

---

## 2. Performance Optimizations & Architecture Questions

- [x] **Optimization 1 — Suppress Slow Gradual Word-by-Word Rendering (Keep Thought Process Intact)**
  - **Status (2026-12-10):** Implemented in `chrome-extension/public/ge-fast-stream.js` + `gemini-enterprise.adapter.ts` and built to `dist/ge-fast-stream.js` & `dist/content/index.iife.js` (**pending live Chrome verification** — reload unpacked extension from `MCP-SuperAssistant/dist` and test streaming a long code response).
  - **User Report:** *"I realised that when Gemini is generating long chunks of code, its responses tend to finish faster than it is loaded / displayed... suppress the gradual loading of response (especially for code chunks) (but do not suppress the thought process)..."* (User chose immediate chunk rendering with no artificial typewriter delay.)

- [x] **Optimization 3 — Avoid Full-File Regeneration on Minor Code Fixes (Hybrid Scratchpad + Surgical `edit_block`)**
  - **Done (2026-12-10):** Implemented hybrid approach across `local-mcp-gateway/gateway/config.py`, `native_tools.py`, and `gemini_enterprise.ts`: (1) `local_pc_codemode_execute` now auto-persists inline scripts to `.mcp-runtime/scratch/` (`script_name` / `last_codemode.py`), supports `script_path` re-execution without resending code, and prints line-numbered error context (`>> line`) on exceptions; (2) `local_pc_edit_block` now returns `difflib` closest-match line hints on substring misses; (3) Windows PowerShell & child processes enforce UTF-8 + Git `bin` on `PATH`; and (4) `gemini_enterprise.ts` enforces surgical `edit_block` recovery and citation-safe indexing (restart Local MCP Gateway + reload extension to activate live).

- [x] **Optimization 4 — Increase File-Read / Tool-Result Max Length Safely**
  - **Done (2026-12-10):** Raised single global cap from `12 KB` (`12,288` bytes) to **`512 KB` (`524,288` bytes)** (`128 KB` head + `384 KB` tail, optional `MCP_MAX_OUTPUT_BYTES` env override) in `local-mcp-gateway/gateway/config.py` and `middleware.py`, kept inline-only, raised `local_pc_read_file` default `length` to **`10,000` lines**, and added whole-line byte-budget pagination in `native_tools.py` (restart Local MCP Gateway to pick up changes).
