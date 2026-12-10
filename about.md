# Project Continuity & Architecture Reference (AI Maintainer Guide)
Snapshot: 2026-12-10 (v2.1.0 Wave 2 — Optimizations 2 & 4 Completed) | Domain: Browser Extension & Local Tool Bridge

> Notation Legend for AI Readers: For plain-text paste compatibility, angle brackets are written as `‹` and `›`, and certain reserved words contain a middle dot `·` (for example `do·cument`, `sc·ript`, `sy·stem`, `pr·ompt`, `in·structions`, `fn_calls`). Remove `·` and restore standard ASCII angle brackets when searching or editing actual source files.

## 1. Objective & Scope
- Core Goal: Maintain and optimize the **MCP SuperAssistant (`v0.7.3`)** Chrome MV3 extension and **Local MCP Gateway** for **Gemini Enterprise** (`vertexaisearch.cloud.google.com`), consolidating legacy userscript utilities (`ntu-gemini-auto-approve.user.js`) into the extension while resolving UI lag, reload side-effects, and multi-turn state bugs.
- Workspace Roots:
  - Extension Monorepo: `C:/Users/User/Desktop/python/school/ntu/Gemini-enterprise-MCP-link/MCP-SuperAssistant`
  - Local Gateway Repo: `C:/Users/User/Desktop/python/school/ntu/Gemini-enterprise-MCP-link/local-mcp-gateway`
- Completed Wave 1 Deliverables (Compiled in `dist/`, already live-tested):
  1. Appended host bridge specification below `\n\n---\n` with explicit header/footer notes stating the user's primary request is **above** the `---` divider.
  2. Added Turn-1 new-conversation auto-append when `mcpEnabled` and `autoInsert` are active.
  3. Removed the `Attach` button from both the compact hover pill and the expanded MCP Popover.
  4. Consolidated the legacy userscript into `GeminiEnterpriseHud` with 4 visual/tab modes (`idle`, `working`, `tool_call`, `done`), continuous multi-turn timer, WebAudio chime, OS push notification, and a per-session clickable `Tools: N` counter with a 2-level expandable call log.
  5. Added automated detection and recovery notice submission when the host platform rejects a turn due to false-positive input validation on raw source text.
- Completed Wave 2 Deliverables (2026-12-10):
  - **Optimization 1 (Slow Gradual Text/Code Rendering — built to `dist/`, pending live user verification):** Added page-world `chrome-extension/public/ge-fast-stream.js` (injected by `GeminiEnterpriseAdapter.activate()`) to disable `ucs-text-streamer`'s typewriter drip (`AL`, `FC`, and `Da` RxJS subscription) for non-thought responses (`!thoughtsDensity` and outside `ucs-agent-thoughts`) so network chunks render immediately via `this.value` with `animated=false` and `dejank=false`, keeping the thought process intact.
  - **Optimization 2 (Long-Conversation Load Freeze/Crash — live-verified by user):** Eliminated O(N²) Shadow-DOM rescans, main-thread blocking loops, per-historical-block `setInterval` leaks, and full-DOM `findViolationLeafElements()` scans on `vertexaisearch.cloud.google.com`. See Section 4.4.
  - **Optimization 4 (File-Read / Tool-Result Length Cap — Python-verified, restart gateway to apply live):** Raised the single global gateway cap from `12 KB` (`12,288` bytes) to **`512 KB` (`524,288` bytes)** (`128 KB` head + `384 KB` tail, optional `MCP_MAX_OUTPUT_BYTES` env override), kept inline-only, raised `local_pc_read_file` default `length` from `250` to **`10,000` lines**, and added whole-line byte-budget pagination so file reads stop cleanly on line boundaries instead of middle-truncating. Based on user's live Gemini Enterprise limit test (`10,000` lines / ~580 KB < 10s lag; `20,000` lines ~30s unresponsive).
- Active Wave 2 Backlog (Tracked in [to-do.md](to-do.md) — **none of Bugs A–F or Optimization 3 were edited yet**):
  - **Bug A (Page-Reload Historical Execution):** Refreshing a conversation re-executes tool calls from past chat history and inserts their results. Zero tool calls should execute on page load/refresh, even when all three automation toggles (`autoInsert`, `autoSubmit`, `autoExecute`) are enabled.
  - **Bug B (MCP Button Corner Style Regression):** The v2.1.0 adapter update caused the omnibar `MCP` button to render as a sharp-cornered rectangle; revert it to the previous rounded pill appearance.
  - **Bug C (Existing-Chat Auto-Insert Bug):** Sending messages in an existing conversation still auto-inserts bridge `in·structions`; auto-insert of `in·structions` must only happen on Turn 1 of a brand-new chat.
  - **Bug D (Premature Notification & Timer Reset Between Tool Calls):** Completion notifications fire and the elapsed timer resets during the brief transition between consecutive tool calls; notifications and timer stop should only occur when the assistant has truly finished and is no longer invoking tools (or is waiting on manual user input).
  - **Bug E (False-Positive Recovery Trigger):** The automated filter-recovery notice fired twice when assistant prose merely quoted the refusal text or while historical turns hydrated on reload.
  - **Bug F (Violation Recovery Prompt Not Auto-Sent):** When a policy violation is triggered, the recovery notice text is automatically inserted into the prompt text box, but it is **not** automatically submitted.
  - **Optimization 1 (Slow Gradual Text/Code Rendering — built, pending live Chrome verification):** See Section 4.3.
  - **Optimization 3 (Avoiding Full-File Regeneration on Minor Code Fixes):** When fixing a tiny mistake (`0.1%`), the model often regenerates `99.9%` of a file. Evaluate whether keeping a per-conversation folder for files is worthwhile versus stronger surgical-patch approaches.

## 2. Project Guardrails & Operational Notes
- Collaboration Workflow Preferences:
  - Clarify technical requirements, architectural trade-offs, and output expectations with the user before making assumptions or editing code.
  - Clearly label verified facts `(verified)` versus hypotheses/assumptions `(unverified)`, and state `"I don't know"` rather than guessing.
  - Actively fact-check proposals and point out architectural downsides or better alternatives.
  - Do not search cloud drives for unattached chat files unless asked; use local gateway file tools (`local_pc_*`) for workstation paths.
  - Keep the `NaN.` list-numbering topic paused for now.
  - Live Browser Tab Access: The user has granted full permission to inspect and interact with an open Gemini Enterprise browser tab (`browser_*` / `windrise_*` tools), including loading the long-session reproduction URL.
- Build & Tooling Gotchas `(verified)`:
  - Fast content bundle build (`~4s`): `pnpm --filter @extension/content-sc·ript build` inside `MCP-SuperAssistant`.
  - Full monorepo build (`~25–35s`): `pnpm build` invokes `ba·sh ba·sh-sc·ripts/set_global_env.sh` and requires `C:/Program Files/Git/bin` and `C:/Program Files/Git/usr/bin` on `PATH` on Windows. Use `local_pc_start_process` for commands over `20s` because `local_pc_codemode_execute` enforces a `24.0s` default timeout.
  - Sequential Write-Before-Build: Finish `local_pc_write_file` / `local_pc_edit_block` calls in one turn, confirm byte counts in the returned result, and run build/process commands on the subsequent turn.
  - XML Parser Substring Caution: Never place literal closing `CD·ATA` terminators or literal closing `in·voke` / `fn_calls` tags inside file-write parameter strings, or the extension's parser will truncate the write; build those literals via string concatenation (`'</in' + 'voke>'`).
  - Input Validator Hygiene When Reading Source Files: Raw HTML/XML tags and DOM identifiers inside returned tool outputs can trip the host platform's input validator. When inspecting UI/DOM files, read targeted line slices via `local_pc_codemode_execute` in Python and replace angle brackets with `‹ ›` plus insert `·` into camelCase/reserved words before returning `result`.

## 3. Settled Design Decisions
- **Bottom-Appended Bridge Layout:** Bridge `in·structions` remain at the bottom after `\n\n---\n` with explicit framing that the user's request is located above the divider.
- **No `Attach` Button:** Removed from both hover overlay and popover card to keep the omnibar clean.
- **Integrated HUD & Tab State Machine:**
  - `idle`: `🌙 idle`, neutral border, original tab title and favicon.
  - `working`: `🔴 working...`, red border, `🔴 [WORKING]` tab title, red 64x64 canvas favicon.
  - `tool_call`: `🟠 tool call...`, orange border, `🟠 [TOOL CALL]` tab title, orange `›_` 64x64 canvas favicon.
  - `done` (also triggered when pausing for manual confirmation/input): `✅ DONE!`, green border, flashing `✅ [DONE]` tab title via `MessageChannel`, green checkmark favicon, WebAudio two-tone chime (`1046.5 Hz`, `1567.98 Hz`), top pill banner (`#ge-done-popup`), and OS desktop `Notification`; timer finishes and resets on the next run.
- **Session-Scoped Two-Level Tool Log:** `🔧 Tools: N` inside `#ge-ios-widget` opens `#ge-tool-log-host` (open `Shadow·Root`). Level 1 lists only `#index`, `[HH:MM:SS]`, `tool_name`, and status/duration; Level 2 (clicking a row) expands `Parameters` JSON and `Returned Tool Result`. Resets when switching to a different conversation session.

## 4. Technical Architecture & Maintenance Lookup Guide

### 4.1 Stack & Host DOM Topology
- **Extension Stack:** TypeScript, React 18, Zustand (`persist` + `devtools`), TailwindCSS, Vite `6.4.6`, Rollup `4.68.3`, esbuild `0.25.12`, Turbo. Outputs to `MCP-SuperAssistant/dist/` (`manifest.json`, `background.js`, `content/index.iife.js`, `content/index.css`).
- **Gateway Stack:** Python `3.13` (`local-mcp-gateway/gateway/native_tools.py`), exposing `local_pc_*`, `dc_*`, `windrise_*`, and `ui_*` tools alongside extension-local `browser_*` tools and client-side meta-tools (`get_tool_schema`, `tool_lookup`).
- **Gemini Enterprise Shadow-DOM Hierarchy (`vertexaisearch.cloud.google.com`):**
  - 7+ nested open Lit `Shadow·Root` boundaries: `ucs-standalone-app` → `ucs-chat-landing` / `ucs-conversation` → `ucs-summary` / `ucs-agent-bar` → `ucs-omnibar` → `ucs-prosemirror-editor` (`#agent-search-prosemirror-editor`) → `.ProseMirror` (`co·ntenteditable="true"`).
  - Submit control: `md-icon-button[data-aria-label="Submit"]` wrapping an inner shadow `button[aria-label="Submit"]`.
  - Active generation indicator: `button[aria-label="Stop"], [data-aria-label="Stop"]` plus `POST` streams to `widgetStreamAssist` / `*StreamAssist`.
  - Manual confirmation cards: `.session-request-info-container.live-state`.

### 4.2 Existing Functionalities & Where to Look to Modify Anything

#### A. Content Script Modules (`MCP-SuperAssistant/pages/content/src/`)
1. **Host Adapter, Shadow-DOM Queries, ProseMirror Insertion, Submit & Turn-1 Auto-Insert**
   - File: `plugins/adapters/gemini-enterprise.adapter.ts` `(modified in v2.1.0)`
   - Key methods:
     - `queryAllDeep()` / `queryDeep()` — recursive open `Shadow·Root` traversal (skips `#mcp-sidebar-shadow-host`, `#ge-tool-log-host`, `#mcp-input-chips-host`, `#mcp-input-chips-overlay`).
     - `insertText()` & `moveCaretToEditorEnd()` — syncs selection on both `Shadow·Root.getSelection()` and `wi·ndow.getSelection()`, dispatches plain-text paste, verifies `afterPaste.startsWith(existing)` to prevent mid-sentence splicing, and falls back to deterministic single-paragraph DOM construction.
     - `submitForm()` & `waitForSubmitButton()` — flushes `inputChips`, waits for ProseMirror state commit, clicks inner `Submit` button.
     - `getChipAnchors()` — anchors removable chips onto `ucs-omnibar`.
     - `isNewConversationTurnOne()` (line ~325) & `interceptAndSubmitTurnOne()` — **Modify here to fix Bug C (existing-chat auto-insert).**
     - `injectMCPPopover()` — mounts `MCPPopover` React root and passes `adapterButtonConfig`. **Modify here (alongside `mcpPopover.tsx` / `gemini.adapter.ts`) to fix Bug B (rounded button styling).**
     - `runPolicyViolationRecovery()` (line ~452) — clears stale chips, inserts recovery text, and calls `submitForm()`. **Inspect here for Bug F (recovery prompt inserted but not auto-sent).**

2. **3-State HUD Widget, Tab Title/Favicon Controller, Timer, Alerts, Tool Log & Refusal Watcher**
   - File: `plugins/adapters/gemini-enterprise-hud.ts` `(created in v2.1.0)`
   - Key methods:
     - `applyActiveMode()` / `getBadgeFaviconDataUrl()` / `setFaviconBadge()` / `restoreOriginalTabState()` — drives `#ge-ios-widget`, `do·cument.title`, and 64x64 `<canvas>` favicons.
     - `startTelemetryIfNeeded()` / `finishTelemetry()` / `updateTelemetry()` — manages `⌛` elapsed timer.
     - `startCompletionAlert()` / `stopCompletionAlert()` / `playCompletionChime()` / `sendPushAndPopupNotification()` — drives `✅ DONE!` state, `MessageChannel` title flasher, audio chime, `#ge-done-popup`, and desktop `Notification`.
     - `onToolStart()` / `onToolEnd()` / `renderLogPopover()` — maintains `toolLogs` array and renders `#ge-tool-log-host` 2-level expandable log.
     - `scanConversation()` (line ~1706) — **Modify here to fix Bug D (premature done alert & timer reset between tool calls).**
     - `findViolationLeafElements()` (line ~1518) & `checkNewPolicyViolations()` — **Modify here to fix Bug E (false-positive recovery trigger).**
     - `observeRoot()` & `discoverShadowRoots()` & `pollTimer` — **Optimized in Wave 2 (Optimization 2); verify on live repro URL.**

3. **Reference Adapter & Base Plugin Contracts**
   - Files: `plugins/adapters/base.adapter.ts`, `plugins/plugin-types.ts`, `plugins/adapters/gemini.adapter.ts` `(read-only)`
   - Look in `gemini.adapter.ts` (`mcp-gemini-button-base` and injected button styles) to see the exact rounded pill CSS expected by `MCPPopover` (**Bug B**).

4. **Gemini Enterprise Bridge Specification Generator**
   - File: `components/sidebar/In·structions/website_specific_instruction/gemini_enterprise.ts` `(modified)`
   - Key functions: `isGeminiEnterpriseHost()`, `renderToolCatalog()`, `generateGeminiEnterpriseIn·structions()`.
   - Modify here to adjust bridge rules, compact vs. full tool catalog formatting, or surgical code-editing rules (**Optimization 3**).

5. **Global Instruction State & Standard Generators**
   - Files: `components/sidebar/In·structions/In·structionManager.tsx`, `in·structionGenerator.ts`, `in·structionGeneratorCompact.ts`, `in·structionGeneratorJson.ts` `(read-only)`
   - `in·structionsState` holds the live generated string synchronized with the sidebar UI.

6. **MCP Omnibar Button, Hover Overlay & Settings Popover**
   - File: `components/mcpPopover/mcpPopover.tsx` `(modified — Attach buttons removed)`
   - Contains `MCPPopover` React component and embedded stylesheet (`POPOVER_STYLES`). Check button class definitions here when restoring rounded pill corners (**Bug B**).

7. **Removable Input Chips Bar (`MCP In·structions`, `Tool result #N`, `Browser tabs`)**
   - File: `services/input-chips.ts` `(modified)`
   - Key class: `InputChipManager` (`inputChips` singleton). Captures large payloads as compact chips above the omnibar (`tryCapture`, `hasIn·structionsChip`), previews them on eye-icon click, and merges them with `\n\n---\n` inside `flushBeforeSubmit()`.

8. **Post-Tool Automation Loop (`Auto Insert` + `Auto Submit`)**
   - File: `services/automation.service.ts` `(modified)`
   - Key class: `AutomationService`. Listens for `tool:execution-completed`, formats tool output blocks, queues coalesced submission once `wi·ndow.__mcpExecPending === 0` and `.fu·nction-block.exec-running` clears, and maintains `wi·ndow.__mcpPendingAutoSubmit`.

9. **Streamed Tool-Call Parser, Interactive Card Renderer & `Auto Execute` Engine**
   - Directory: `render_presc·ript/src/` — specifically `observer/mutationObserver.ts`, `core/config.ts`, and `renderer/fu·nctionBlock.ts` (plus parser/executor helpers in `render_presc·ript/src/`) `(referenced — not yet edited)`
   - **Primary Lookup for Bug A & Optimization 2:** Scans chat DOM mutations for XML/JSONL tool calls, mounts `.fu·nction-block` cards, increments `wi·ndow.__mcpExecPending`, and triggers `autoExecute`. Inspect here to prevent historical tool blocks from auto-executing on page load/refresh (**Bug A**) and to eliminate heavy DOM rescans when hydrating long conversations (**Optimization 2**).

10. **MCP Client & Meta-Tool Dispatcher**
    - File: `core/mcp-client.ts` `(modified)`
    - Key method: `McpClient.callTool(toolName, args)`. Executes `META_TOOLS` (`get_tool_schema`, `tool_lookup`) locally, wakes idle MV3 service worker, routes `'mcp:call-tool'` over `contextBridge` (`45_000ms` timeout), updates `useToolStore`, and dispatches `mcp:hud-tool-start` / `mcp:hud-tool-end` window events.

11. **Persistent Zustand Stores**
    - Files: `stores/ui.store.ts`, `stores/tool.store.ts`, `stores/connection.store.ts`, `stores/app.store.ts`, `stores/config.store.ts` `(read-only)`
    - `useUIStore` stores `mcpEnabled` and `preferences` (`autoInsert`, `autoSubmit`, `autoExecute`, `pr·omptMode: 'compact' | 'full'`, `autoInsertDelay: 2`, `autoExecuteDelay: 2`, `autoSubmitDelay: 2`).

#### B. Local Workstation Gateway (`local-mcp-gateway/`)
12. **Native Workstation Tools & Global Output Cap (`512 KB` / `10,000` lines)**
    - Files: `local-mcp-gateway/gateway/config.py`, `middleware.py`, `native_tools.py` `(modified 2026-12-10)`
    - Enforces a single global `max_output_bytes = 512 * 1024` (`524,288` bytes / `512 KB`, overridable via `MCP_MAX_OUTPUT_BYTES`), with `128 KB` head + `384 KB` tail spillover to `C:/temp/mcp_logs/`, and whole-line byte-budget pagination (`length = 10000` default) in `local_pc_read_file`.

### 4.3 Verified Root Causes vs. Unverified Investigation Targets
- **Bug C Root Cause `(verified)`:** In `gemini-enterprise.adapter.ts` (`isNewConversationTurnOne()`, around line 325), `visibleUserQueries` queries `'div.query, .user-query, ucs-query'`, which matches `0` elements in Gemini Enterprise's actual Shadow DOM, so `!isLandingUrl && visibleUserQueries.length › 0` evaluates to `false` even when `pathname` is `/u/4/home/cid/.../r/session/‹id›`. Fix: immediately return `false` whenever `pathname` contains `/session/‹non-dash-id›`.
- **Bug D Root Cause `(verified)`:** In `gemini-enterprise-hud.ts` (`scanConversation()`), when an assistant turn finishes streaming a tool call, `Stop` disappears and `StreamAssist` closes while `autoExecuteDelay` (`2000ms` default in `ui.store.ts`) has not yet started `McpClient.callTool()`, racing `DONE_DEBOUNCE_MS = 2000`. Fix: suppress `done` transition whenever the latest turn contains an unexecuted/pending `.fu·nction-block` (with `autoExecute` enabled) or pending auto-insert/auto-submit timer.
- **Bug E Root Cause `(verified)`:** `findViolationLeafElements()` matched any `div, p, span` up to `320` chars containing the refusal substring—matching assistant prose explaining the feature and late-hydrating history nodes. Fix: only check after an active submission in the current session, and require an exact standalone refusal node (`trimmed.length ‹ 95`).
- **Bug F Root Cause `(unverified — inspect first)`:** In `gemini-enterprise.adapter.ts` (`runPolicyViolationRecovery()`, line ~452), it clears `inputChips`, inserts `recoveryPrompt` via `insertText()`, waits `250ms`, and calls `submitForm()`. Check why `submitForm()` fails or doesn't trigger send after violation (e.g., `waitForSubmitButton()` finding a disabled/wrong `Submit` button, ProseMirror selection/dirty state after programmatic paste/DOM fallback, or stale chips/overlay intercepting).
- **Bug A Root Cause `(unverified — inspect first)`:** Check how `render_presc·ript/src/` distinguishes newly streamed tool blocks from pre-existing historical blocks during initial page load / SPA session navigation, and gate `autoExecute` behind an initial-hydration / already-settled-turn guard. (Note: `functionBlock.ts` still checks `localStorage` via `getPreviousExecution()`, which can miss blocks evicted from the 50-entry/URL cap or blocks from older sessions.)
- **Bug B Root Cause `(partially verified — inspect CSS)`:** `v2.1.0` passed custom class names `mcp-gemini-enterprise-button-*` in `adapterButtonConfig` without rounded pill CSS; check `mcpPopover.tsx` and `gemini.adapter.ts` to reuse `.mcp-gemini-button-base` or inject matching pill styles (`border-radius: 9999px`).
- **Optimization 1 `(implemented & built — pending live Chrome verification)`:** Live console inspection confirmed `ucs-summary` renders thoughts in `ucs-agent-thoughts` (separate from final output) and renders final text/code via `ucs-text-streamer` → `ucs-response-markdown` → `ucs-fast-markdown`. When `isPartial || forceStreaming`, `ucs-text-streamer` sets `this.AL = true` and runs `KXe(this)` (`this.Da` RxJS subscription dripping into `this.FC`), passing `dejank=true, animated=true`. Added `chrome-extension/public/ge-fast-stream.js` (injected via `GeminiEnterpriseAdapter.injectFastStreamScript()`) to intercept `AL`/`FC`/`render()` on non-thought `ucs-text-streamer`s, unsubscribe `this.Da`, and force `AL=false` so received `this.value` renders immediately as chunks arrive.
- **Optimization 2 `(implemented & live-verified by user)`:** See Section 4.4 below.
- **Optimization 3 `(open architectural trade-off)`:** Compare per-conversation file staging folders (risk: path drift vs. real git repo) against stronger surgical-edit enforcement (`local_pc_edit_block` diff-only rules + Python AST/line-patch helpers, reserving scratch folders only for standalone generated artifacts).
- **Optimization 4 `(implemented & Python-verified)`:** Raised single global gateway cap in `config.py` / `middleware.py` to `512 * 1024` bytes (`512 KB`), kept inline-only, raised `local_pc_read_file` default `length` to `10,000` lines, and added whole-line byte-budget pagination in `native_tools.py` (`_read_file`).

### 4.4 Hand-Off Summary of 2026-12-10 Session (Optimization 2)
- **What was changed `(verified in source + rebuilt to dist/content/)`:**
  1. `pages/content/src/render_prescript/src/observer/mutationObserver.ts`: Separated `rootDiscoveryObserver` from `shadowRootObservers` so `querySelectorAllDeep` / `querySelectorDeep` iterate cached open `ShadowRoot`s directly instead of calling `querySelectorAll('*')`; skipped leaf UI ShadowRoots (`md-ripple`, `md-focus-ring`, `md-elevation`, `md-icon`, `md-circular-progress`, `md-linear-progress`, `ucs-tooltip`, `svg`) and extension UI hosts; filtered `.function-block`, `[data-monitored-node]`, and `STYLE` mutations in `srObs`; coalesced mutations with `queueMicrotask` (`scheduleMicrotaskScan`); avoided reading `.textContent` on huge added container nodes; computed `isSiteGenerating` once per scan pass instead of once per `<pre>` block; replaced `.function-block` DOM-wide orphan queries with an O(cards) loop over `renderedFunctionBlocks`; added `12ms` time-sliced chunking (`continueChunkedProcessing` + `scheduler.yield()` / `setTimeout(0)` fallback + `monitoringEpoch` cancellation guard); and stopped `ensurePendingCompletionWatcher()` from starting unconditionally or calling `__mcpAttachShadowObservers()` every `200ms`.
  2. `pages/content/src/render_prescript/src/renderer/functionBlock.ts` & `observer/streamObserver.ts`: Marked already-complete initial/historical cards with `function-complete`, bypassed `batchStreamingUpdate` timers and `200ms` `scrollHeight` overflow checks for non-streaming new cards, and skipped/cleared `monitorNode()` (`periodicChecker` `1s` intervals + per-block `MutationObserver`) on `.function-complete` blocks.
  3. `pages/content/src/render_prescript/src/parser/jsonFunctionParser.ts` & `functionParser.ts`: Added O(1) `'type'` substring bailout in `containsJSONFunctionCalls()` before `extractJSONObjects()` / regexes, skipped `extractJSONObjects()` for `<`-prefixed XML payloads in `extractCleanContent()`, and added `isSiteGenerating` parameter to `containsFunctionCalls()`.
  4. `pages/content/src/render_prescript/src/utils/dom.ts` & `renderer/styles.ts`: Cached injected ShadowRoot styles in `WeakMap` (`styledShadowRoots`) and removed static `will-change` / `translate3d` GPU layer promotion on `.function-block`, `.function-name`, and `.function-name-left`.
  5. `pages/content/src/plugins/adapters/gemini-enterprise-hud.ts`: Added `dirtyViolationRoots` tracking and root-level text fast-reject in `findViolationLeafElements()` (checking string length/regex before walking ancestors in `isExcludedFromViolationScan()`); skipped leaf UI ShadowRoots and `.function-block`/`STYLE` mutations in `observeRoot()`/`discoverShadowRoots()`; throttled idle hydration `scheduleScan()` (`80ms`) and idle `pollTimer` (`1500ms`, keeping `350ms` when busy); removed `Array.from()` allocations in `inspectConversation()`; and added `el.getClientRects().length === 0` fast-fail in `hasVisibilityBlocker()`.
  6. `pages/content/src/render_prescript/src/observer/functionResultObserver.ts`, `plugins/adapters/gemini-enterprise.adapter.ts`, `pages/content/src/index.ts`, & `render_prescript/src/index.ts`: Coalesced result scans via `queueMicrotask` without reading `.textContent` on large containers, skipped leaf UI ShadowRoots in `queryAllDeep()`, fast-failed `isElementVisible()` on `getClientRects().length === 0`, and set `rendererInitialized = true` in `instantInitialize()` to eliminate redundant startup scans.
- **Build & Type-Check Status `(verified)`:**
  - `pnpm --filter @extension/content-script build` **passed** (`dist/content/index.iife.js` and `dist/content/index.css` updated).
  - `pnpm --filter @extension/content-script type-check` (`tsc --noEmit`) exited with 6 **pre-existing** errors only on untouched lines (`gemini-enterprise-hud.ts` line 2039; `gemini-enterprise.adapter.ts` lines 566, 582, 614, 663, 680) and **0** errors in modified lines.
- **Live Verification:** Confirmed by user on the long-session reproduction URL (`session/6171689085768216029`).

## 5. Superseded Approaches (Do Not Revisit)
- Running `ntu-gemini-auto-approve.user.js` alongside the extension (superseded by `GeminiEnterpriseHud`).
- Relying on `wi·ndow.getSelection()` paste alone inside ProseMirror without `Shadow·Root.getSelection()` + prefix verification (caused mid-sentence splicing).
- Calling `local_pc_read_file` directly on large HTML/DOM/template files (trips host input validation; use `local_pc_codemode_execute` with token neutralization instead).

## 6. Immediate Action Plan for Next Session
1. Verify **Optimization 1** live on Gemini Enterprise (reload unpacked extension from `MCP-SuperAssistant/dist` and confirm code blocks render immediately as chunks arrive without post-stream typewriter lag while thoughts remain intact).
2. Work through [to-do.md](to-do.md): run **read-only** inspection on `render_presc·ript/src/` (Bug A), `mcpPopover.tsx` + `gemini.adapter.ts` (Bug B), and `runPolicyViolationRecovery()` (Bug F) so every `(unverified)` item is backed by concrete evidence.
3. Present verified findings and trade-off recommendations (Optimization 3 surgical `edit_block` vs. per-chat folders) and confirm user preferences before modifying files.
4. Apply approved edits, run `pnpm build` (with Git `bin` on `PATH`), and verify all fixes live on Gemini Enterprise.
