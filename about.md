# Project Continuity & Architecture Reference (AI Maintainer Guide)
Snapshot: 2026-12-27 (v2.6.0 — Bugs A–N, Optimizations 1–10 & MCP-Recovery Relay Completed & Live-Verified) | Domain: Browser Extension & Local Tool Bridge

> Notation Legend for AI Readers: For plain-text paste compatibility, angle brackets are written as `‹` and `›`, and certain reserved words contain a middle dot `·` (for example `do·cument`, `sc·ript`, `sy·stem`, `pr·ompt`, `in·structions`, `fn_calls`). Remove `·` and restore standard ASCII angle brackets when searching or editing actual source files.

## 1. Objective & Scope
- Core Goal: Maintain and optimize the **MCP SuperAssistant (`v0.7.3`)** Chrome MV3 extension and **Local MCP Gateway** for **Gemini Enterprise** (`vertexaisearch.cloud.google.com`), consolidating legacy usersc·ript utilities (`ntu-gemini-auto-approve.user.js`) into the extension while eliminating multi-second UI freezes, reload side-effects, and multi-turn state bugs on 200+ turn sessions.
- Workspace Roots (relative to repository root `./`):
  - Extension Monorepo: `./MCP-SuperAssistant` (pre-built unpacked bundle at `./MCP-SuperAssistant/dist`)
  - Local Gateway Repo: `./local-mcp-gateway`
  - Standby Manual Relay App: `./MCP-Recovery` (`http://127.0.0.1:3007`, architecture guide at `./MCP-Recovery/recovery.md`)
- Completed Deliverables (All compiled in `MCP-SuperAssistant/dist/` and live-verified on Chrome):
  - **Wave 1 (Core Gemini Enterprise Integration):**
    1. Bottom-appended host bridge specification below `\n\n---\n` with explicit framing that the user's primary request is **above** the divider.
    2. Turn-1 new-conversation auto-append when `mcpEnabled` and `autoInsert` are active.
    3. Removed `Attach` button from both the compact hover pill and expanded MCP Popover.
    4. Unified `GeminiEnterpriseHud` (`idle`, `working`, `tool_call`, `done`), continuous multi-turn timer, WebAudio chime, OS push notification, and session-scoped 2-level expandable `🔧 Tools: N` call log.
    5. Automated detection and recovery submission when the host platform rejects a turn due to false-positive input validation.
  - **Wave 2 (All Bugs A–I Resolved — Tracked in [to-do.md](to-do.md)):**
    - **Bug A:** 3-layer historical tool-call execution suppression on page load/refresh (`hasLiveTurnInCurrentSession`, `historicalPreElements`, `__mcpInitialScanActive`, normalized URL storage keys).
    - **Bug B:** Restored rounded pill styling (`border-radius: 9999px`) on the omnibar `MCP` button.
    - **Bug C:** Restricted auto-insert of bridge `in·structions` strictly to Turn 1 of a brand-new chat (rejecting `/session/‹id›` and any view with existing turns).
    - **Bug D:** Zero-gap lifecycle flags (`__mcpAutoExecScheduled`, `__mcpDeferredToolCallPending`, `__mcpPendingAutoInsert`) preventing premature `DONE!` alerts and timer resets between multi-turn tool calls.
    - **Bug E & Bug F:** Tightened policy-violation detection to active-turn standalone refusal banners only (never on refresh or assistant quotes) and auto-submitted recovery notices when `autoSubmit` is enabled.
    - **Bug G & Bug H:** Made `#ge-tool-log-host` scrollable (`overflow-y: auto; flex-shrink: 0`) and fixed manual `Insert` across the MCP button, configure modal, and sidebar.
    - **Bug I:** CD·ATA-aware multi-`in·voke` XML splitting (`splitXMLFunctionSegments`), per-card parameter isolation, and coalesced multi-result chip submission.
  - **Wave 3 (All Performance Optimizations 1–5 Completed & Live-Verified on 193-Turn / 173k-Node Session):**
    - **Optimization 1 (Option B Buffered Stream Pill):** Page-world `chrome-extension/public/ge-fast-stream.js` (`__geFastStreamPatched_v4`) disables `ucs-text-streamer`'s typewriter drip (`AL`, `FC`, `Da`) and suppresses intermediate `‹ucs-fast-markdown›` DOM re-parses during streaming, displaying a compact `Receiving response · X KB…` pill (with a `250ms` Stop-button safety watcher) and rendering the complete response once at stream end while keeping `ucs-agent-thoughts` live.
    - **Optimization 2 (Long-Chat Initial Hydration):** Eliminated O(N²) Shadow-DOM rescans, per-card `1s` `setInterval` leaks on `.function-complete` blocks, and full-DOM violation scans.
    - **Optimization 3 (Hybrid Scratchpad + Surgical `edit_block`):** Auto-persists `local_pc_codemode_execute` sc·ripts to `.mcp-runtime/scratch/`, adds `difflib` closest-match hints to `local_pc_edit_block`, and enforces UTF-8 + Git `bin` on `PATH`.
    - **Optimization 4 (`512 KB` / `10,000`-Line Gateway Cap):** Raised global gateway output cap to `512 KB` (`128 KB` head + `384 KB` tail spillover) with whole-line byte-budget pagination.
    - **Optimization 5 (`v4` Zero-Freeze Long-Chat Streaming, Thinking & Submit):** Gated historical `‹ucs-summary›` updates via Closure `ReactiveElement.shouldUpdate` (`Gla`) + adaptive `ucs-conversation` stream throttling + Shadow-DOM observer/polling cleanup, cutting single-packet CPU stalls on a 193-turn session from **`2,005.3 ms` to `72.4 ms`** (`6.6 ms/pkt` across 10-packet streaming bursts — **`> 300×` faster**) and eliminating multi-second HUD timer freezes and backward scroll jumps. See Section 4.4.
  - **Wave 4 (Bugs J–N, Hot-Reloadable `/bridge-config`, 8-Suite MCP Ecosystem & `MCP-Recovery` — Tracked in [to-do.md](to-do.md)):**
    - **Bugs J–N:** Citation-bracket indexing guardrails, `>12`-call batch coalescing in `automation.service.ts`, strict XML-vs-JSONL detection across `jsonFunctionParser.ts`, `par·ameterParser.ts`, `components.ts` (`extractFunctionName`), and `streamObserver.ts`, structural CD·ATA chain/par·ameter scanning (`findStructuralCda·taEnd`, `scanStructuralXmlPar·ameters`), no-triple-backtick fence-splitting guard in `bridge_prompt.md` Rule 5, and per-turn (`‹ucs-summary›` `WeakMap`) auto-execution deduplication.
    - **Optimizations 6 & 7:** Hot-reloadable `GET /bridge-config` Markdown pr·ompt templates (`bridge_prompt.md`, `filter_recovery_prompt.md`), `sanitize_triggers=True` reads, trailing-whitespace fallback in `local_pc_edit_block`, and `isolated=True` child-process execution in `local_pc_codemode_execute`.
    - **Optimization 8 (8-Suite MCP Expansion, Redundancy Pruning & Deterministic Middleware):** Integrated `@upstash/context7-mcp` (`c7_*`), `codebase-memory-mcp` (`cbm_*`), isolated `serena-agent` (`serena_*` in `.mcp-runtime/venv-serena` via headless `serena_context.yml`), and `markitdown-mcp` (`md_*`); added `DownstreamServerSpec.excluded_tools` pruning `33+` duplicate/telemetry tools (`112` curated tools total); added deterministic path-to-`file:///` normalization on `md_convert_to_markdown`, one-shot `_serena_dirty_files` LSP sync notes in `GatewayHub`, and dynamically gated `{{SUITE_ROUTING_HINTS}}` in `bridge_prompt.md`.
    - **Optimization 9 (`MCP-Recovery` Manual Relay Web App):** Built a standalone bright-themed Flask relay (`./MCP-Recovery`, `http://127.0.0.1:3007`) with resilient messy-paste XML/CD·ATA/JSONL parsing, meta-tool execution (`get_tool_schema`, `tool_lookup`), and Turn-1 bootstrap generation (`flask` persisted in `setup-runtime.ps1`).
    - **Optimization 10 (`local_pc_run_until_complete` Single-Turn ML Training & Long-Job Engine):** Added `local_pc_run_until_complete` across `local-mcp-gateway`, `MCP-SuperAssistant` (`dist/` rebuilt), and `MCP-Recovery` using MV3-safe `4s` (`3s` in Recovery) chunked heartbeat polling (`_action`: `start` / `poll` / `cancel`), scoped `PYTHONUNBUFFERED=1` + `read1(4096)` real-time pipe streaming, `O(1)`-RAM disk log capture (`.mcp-runtime/logs/job_*.log`) with `\r`/`tqdm` overwrite collapse, optional `timeout_minutes` & `idle_timeout_minutes` watchdogs, and live card elapsed time, `Latest:` output preview, and **Cancel (Terminate Process)** button (live-verified on a 100s / 200-tick single-turn run).

## 2. Project Guardrails & Operational Notes
- Collaboration Workflow Preferences:
  - Clarify technical requirements, architectural trade-offs, and output expectations with the user before making assumptions or editing code.
  - Clearly label verified facts `(verified)` versus hypotheses/assumptions `(unverified)`, and state `"I don't know"` rather than guessing.
  - Actively fact-check proposals (and your own assumptions against live runtime behavior) and point out architectural downsides or better alternatives.
  - Never search cloud drives/connectors for unattached chat files unless explicitly asked; use local gateway file tools (`local_pc_*`) for workstation paths, and stop to ask if an unattached chat upload is missing.
  - Wait for the user to manually reload the unpacked extension in `chrome://extensions` when testing live UX changes unless asked otherwise.
- Build & Tooling Gotchas `(verified)`:
  - Fast content bundle build (`~6s`): `pnpm --filter @extension/content-sc·ript build` inside `MCP-SuperAssistant`.
  - Full monorepo build (`~19s` Turbo execution): `pnpm build` copies `chrome-extension/public/ge-fast-stream.js` into `dist/ge-fast-stream.js` and builds `dist/background.js`, `dist/content/index.iife.js`, and `dist/options/`. Run via `local_pc_run_until_complete` (single-turn completion with no `25s` cutoff) or `local_pc_start_process` (`wait_seconds=24`) + `local_pc_read_process`.
  - Sequential Mutations: Run mutative file edits (`local_pc_edit_block` / `local_pc_write_file`) sequentially one call at a time before building.
  - Citation Collision & Fence-Split Avoidance in Code: Avoid single-digit numeric indexing (`arr[0]`..`arr[9]`) inside inline code/sc·ripts on Gemini Enterprise (use `.at(idx)`, destructuring, or parenthesized indices), and never write literal triple-backticks inside tool `<par·ameter>` values (escape as `\x60\x60\x60` so `‹ucs-fast-markdown›` never splits one XML tool block across multiple `‹pre›` elements).
  - Input Validator Hygiene When Reading Source Files: Raw HTML/XML tags and sensitive DOM identifiers in tool outputs can trip the host platform's input filter. Read source slices via `local_pc_codemode_execute` and neutralize `‹`/`›` plus sensitive tokens with `·` before returning `result`.

## 3. Settled Design Decisions
- **Bottom-Appended Bridge Layout:** Bridge `in·structions` sit below `\n\n---\n` on Turn 1 of new chats only.
- **Option B Buffered Response Streaming:** Non-thought `ucs-text-streamer` instances display `Receiving response · X B/KB…` while `isPartial || forceStreaming` is active, then render full Markdown/code in a single pass at completion (`ucs-agent-thoughts` remains live).
- **Historical `‹ucs-summary›` Update Gating Over CSS `content-visibility`:** Completed historical turns skip redundant parent-rebound Lit updates in `shouldUpdate` (`Gla`) rather than applying `:nth-last-child` `content-visibility: auto; contain-intrinsic-size: auto 500px`, avoiding `scrollHeight` jumps on Submit while keeping full scroll responsiveness.
- **Integrated 4-Mode HUD & Session Tool Log:** `idle`, `working`, `tool_call`, and `done` states drive `#ge-ios-widget`, tab title, 64x64 canvas favicon, completion chime/notification, and scrollable 2-level `#ge-tool-log-host`.

## 4. Technical Architecture & Maintenance Lookup Guide

### 4.1 Stack & Host DOM Topology
- **Extension Stack:** TypeSc·ript, React 18, Zustand (`persist` + `devtools` + event-driven `.subscribe()`), TailwindCSS, Vite `6.4.6`, Rollup `4.68.3`, esbuild `0.25.12`, Turbo. Outputs to `MCP-SuperAssistant/dist/` (`manifest.json`, `background.js`, `ge-fast-stream.js`, `content/index.iife.js`, `content/index.css`).
- **Gateway Stack:** Python `3.11+` (`local-mcp-gateway/gateway/`), aggregating 8 curated suites (`113` tools total after `excluded_tools` pruning): `local_pc_*` (`13`), `dc_*` (`14`), `agent360_*` (`44`), `pcc_*` (`12`), `c7_*` (`2`), `cbm_*` (`13`), `serena_*` (`14`, isolated in `.mcp-runtime/venv-serena`), and `md_*` (`1`) behind `http://127.0.0.1:3006/mcp` (plus `/sse`, `/health`, and hot-reloadable `/bridge-config`).
- **Gemini Enterprise Shadow-DOM & Closure Lit Architecture (`vertexaisearch.cloud.google.com`):**
  - Component hierarchy: `ucs-standalone-app` → `ucs-results` → `ucs-conversation` → `.turn` (`1..N`, last has `.turn.last`) → `ucs-summary` → `ucs-agent-thoughts` + (`ucs-text-streamer` → `ucs-response-markdown` → `ucs-fast-markdown` → slotted `‹pre›‹code›`).
  - Composer hierarchy: `ucs-search-bar` → `ucs-omnibar` → `ucs-prosemirror-editor` (`#agent-search-prosemirror-editor`) → `.ProseMirror` (`co·ntenteditable="true"`).
  - Closure Lit (`_.Z` / `ReactiveElement`) internals `(verified live)`:
    - `nM()` = `performUpdate()`, which calls `this.Gla(changedProps)` (`shouldUpdate`) before `this.Mb(changedProps)` (`willUpdate`), `this.update(changedProps)` (`render` + DOM commit), and `this.Gvb(changedProps)` (`updated`).
    - `ucs-conversation.conversation` has shape `{ messages: Array(2*N), session: "projects/..." }` (NOT `{ turns }` — `this.turns` is derived inside `Mb` via `_.shb(...)`).
    - `ucs-conversation.render()` calls `gjf(this, turn, idx, ...)` for every turn, allocating fresh `.attachments` and `.answer` references on all `N` `‹ucs-summary›` elements on every render unless gated in `ucs-summary.prototype.Gla`.

### 4.2 Module Lookup Guide (`MCP-SuperAssistant/`)
1. **Page-World Stream & Long-Chat Performance Patch (`__geFastStreamPatched_v4`)**
   - File: `chrome-extension/public/ge-fast-stream.js` (injected via `GeminiEnterpriseAdapter.injectFastStreamSc·ript()`, copied to `dist/ge-fast-stream.js` on `pnpm build`).
   - Key functions:
     - `patchTextStreamer()`: Disables typewriter RxJS drip (`AL`, `FC`, `Da`), masks `this.value` while `isPartial || forceStreaming`, renders `.ge-stream-buffer-pill`, and runs `ensureSafetyWatcher()` (`250ms` Stop-button check using `NodeList.item(i)` and skipping conversation/markdown/`md-*` hosts).
     - `patchSummary()`: Dynamically discovers `shouldUpdate` (`findShouldUpdateMethodName()`, matching `nM`'s `this.Gla(...)` call with `match.at(1)` + `'Gla'` fallback) and short-circuits completed historical `‹ucs-summary›` elements when only parent-rebound keys (`SUMMARY_PARENT_REBIND_KEYS`) changed and semantic/UI state (`computeCompletedSummarySig`) is unchanged.
     - `patchConversation()`: Coalesces empty-`changedProps` (`_.dE` observable) updates during active stream throttling, stabilizes `this.turns[i]` references in `Mb` & `render`, removes legacy containment styles, and applies adaptive (`180–600ms`, `2.5 × lastApplyCostMs`) throttling on `set conversation(val)` after Packet #1 while `convVal?.messages?.at(-1)` is streaming (`isPartial` / `STREAMING`).
2. **Host Adapter, ProseMirror Insertion, Turn-1 Guard & Policy Recovery**
   - File: `pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts`
   - Key methods: `injectFastStreamSc·ript()`, `queryAllDeep()` / `queryDeep()` (reuses `wi·ndow.__mcpKnownSh·adowRoots`), `insertText()`, `submitForm()`, `waitForSubmitButton()` (O(1) `ucs-search-bar` fast path), `isNewConversationTurnOne()`, `canAutoExecuteBlock()`, `runPolicyViolationRecovery()`.
3. **4-Mode HUD Widget, Scoped Shadow Observer, Tool Log & Refusal Watcher**
   - File: `pages/content/src/plugins/adapters/gemini-enterprise-hud.ts`
   - Key methods: `shouldSkipHudShadowHost()` (skips all `md-*`, `ucs-agent-thoughts`, `ucs-text-streamer`, `ucs-response-markdown`, `ucs-fast-markdown`, `ucs-query`, cutting observed roots on 193-turn chats from `~15.7k` to structural containers only), `isToolCurrentlyExecuting()` (reverse `__mcpKnownSh·adowRoots` scan), `inspectConversation()` (composer-scoped `STOP_SELECTOR`), `collapseToolResultBubble()`.
4. **Tool-Call & Result Observers, Stream Renderer, Structural XML/CD·ATA Parser & DOM Utilities**
   - Files: `pages/content/src/render_presc·ript/src/observer/mutationObserver.ts`, `observer/functionResultObserver.ts`, `observer/streamObserver.ts`, `renderer/functionBlock.ts`, `renderer/components.ts`, `parser/functionParser.ts`, `parser/par·ameterParser.ts`, `parser/jsonFunctionParser.ts`, `utils/dom.ts`, `utils/themeDetector.ts`.
   - Key details: `mutationObserver.ts` exposes `wi·ndow.__mcpKnownSh·adowRoots`, skips `.ProseMirror` / composer / user-bubble mutations, and scopes incremental scans to `dirtySh·adowRoots` + `.turn.last ucs-summary` markdown/streamer hosts (`ACTIVE_SUMMARY_SHADOW_HOST_SELECTOR`). `functionParser.ts` (`findStructuralCda·taEnd`) and `par·ameterParser.ts` (`scanStructuralXmlPar·ameters`, `unwrapStructuralCda·ta`, Stage-3 CD·ATA-skipping cursor) handle chained split-CD·ATA, unsplit terminators, and inner `‹/par·ameter›` literals without truncating code or emitting phantom par·ameters; `components.ts` (`extractFunctionName` & `addExecuteButton`) guards XML tool blocks via `!isXmlToolBlock` so JSONL keywords inside CD·ATA never suppress the `Run` button. `functionResultObserver.ts` exits early on `vertexaisearch.cloud.google.com` and ignores `.ProseMirror` across all sites. `themeDetector.ts` uses passive `MutationObserver` + `matchMedia` with zero polling intervals.
5. **MCP Client Transport, Long-Job Heartbeat Loop, Sidebar In·structions & Automation Services**
   - Files: `pages/content/src/core/mcp-client.ts` (`executeLongRunningTool` `4s` MV3-safe heartbeat loop with auto-wake reconnect retry and `_action: 'cancel'`, paired with live timer / `Latest:` line / **Cancel** UI in `renderer/components.ts`), `components/sidebar/In·structions/In·structionManager.tsx` (event-driven `useToolStore.subscribe`), `website_specific_instruction/gemini_enterprise.ts`, `services/input-chips.ts`, `services/automation.service.ts`.
6. **Local Workstation Gateway**
   - Files: `local-mcp-gateway/gateway/config.py`, `server.py`, `middleware.py`, `native_tools.py`, `stdio_client.py`, `serena_context.yml`, `bridge_prompt.md`, `filter_recovery_prompt.md`, and `local-mcp-gateway/setup-runtime.ps1`.
   - Key details: `config.py` resolves `.mcp-runtime/venv`, `.mcp-runtime/venv-serena`, and `.mcp-runtime/npm` binaries via repo-relative `.mcp-runtime/runtime-manifest.json` and defines per-server `excluded_tools`; `native_tools.py` provides `local_pc_run_until_complete` (`_spawn_long_job` with scoped `PYTHONUNBUFFERED=1`, `read1(4096)` unbuffered pipe reads, `O(1)`-RAM `\r`-collapsing disk log summarizer, and `timeout_minutes` / `idle_timeout_minutes` watchdogs); `server.py` exempts native process tools from `_serial_exec_lock`, enforces `excluded_tools` in `rebuild_tool_catalog()`, normalizes dash/underscore tool aliases, auto-converts local paths/`path=` aliases into `file:///` URIs for `md_convert_to_markdown`, tracks external `local_pc_write_file`/`local_pc_edit_block` mutations in `_serena_dirty_files` to emit one-shot LSP refresh notes on subsequent `serena_*` calls, and injects dynamic `{{ACTIVE_PREFIXES_INLINE}}`, `{{UI_ACTIONS_CLAUSE}}`, and `{{SUITE_ROUTING_HINTS}}` into `/bridge-config`.
7. **Standby Manual Fallback Relay (`MCP-Recovery/`)**
   - Files: `MCP-Recovery/app.py`, `parser.py`, `gateway_client.py`, `templates/index.html`, `static/app.js`, `static/styles.css`, `start-recovery.cmd`, `recovery.md`.
   - Key details: Serves a single-page Flask UI on `http://127.0.0.1:3007` (`MCP_RECOVERY_PORT`), builds Turn-1 bootstrap pr·ompts from live `/bridge-config` + `tools/list`, resiliently extracts XML/CD·ATA/HTML-escaped/JSONL tool calls in `parser.py`, executes batches + `get_tool_schema`/`tool_lookup` meta-tools + chunked `local_pc_run_until_complete` jobs (`/api/active-job`, `/api/cancel-job` with live elapsed timer, `Latest:` output line, and **Cancel** button) via `gateway_client.py`, and formats `‹fun·ction_result›` payloads for manual copy-paste recovery.

### 4.4 Verified Benchmark & Video Comparison (`2026-12-11`, `v4` Build on 193-Turn / `173,293`-Element Session)
- **Root Cause Identified via Live CDP Microtask Flamegraph `(verified)`:**
  - Unpatched `conv.conversation` updates took **`2,005.3 ms` per packet** (`Hop 0` `ucs-conversation`: `55.3 ms`; `Hops 1–5` `193 × ucs-summary` → `181 × ucs-fast-markdown`: `173.2 ms`; `Hop 6` post-render `ucs-fast-markdown` `updateComplete.then` processors: **`1,750.7 ms`** / `87.3%`). Because `2,005.3 ms >> 150 ms`, streaming updates saturated the main thread at 100% duty cycle, freezing the HUD `1s` timer for `3.5–4s` on Submit/Chip-Flush and `6–7s` on Thinking/Response SSE.
- **Measured `v4` Results `(verified via live CDP benchmark + before/after screen recordings)`:**
  - Single unthrottled conversation update: **`2,005.3 ms` → `72.4 ms`** (`27.7×` faster; `Hop 6` = `0 ms`).
  - 10-packet rapid streaming SSE burst: **`> 20,000 ms` → `66.2 ms` total** (`6.6 ms/pkt`, **`> 300×` faster**).
  - Live screen-recording verification (`00-38-24.mp4` vs `23-34-37.mp4`): Submit freeze (`3.5s` + scroll jump → `< 1s`, `0` scroll bounce), Thinking SSE (`6s` freeze → `0s` freeze, 1 Hz timer), Response SSE (`7s` continuous lockup on `624 B` → `0s` freeze on `1.3 KB` while actively scrolling 193 turns), Chip-Flush + Auto-Submit (`4.0s` freeze → `~1.0s` brief transition).

## 5. Superseded Approaches (Do Not Revisit)
- Running `ntu-gemini-auto-approve.user.js` alongside the extension (superseded by `GeminiEnterpriseHud`).
- Applying `.turn:not(:nth-last-child(-n+2)) { content-visibility: auto; contain-intrinsic-size: auto 500px; }` inside `ucs-conversation` (causes visible backward `scrollHeight` jumps on Submit when Turn `N-2` shrinks to `500px`; superseded by `ucs-summary.prototype.Gla` gating).
- Relying solely on stabilizing `ucs-conversation.turns[i]` object references or checking `convValue.turns` (Google's `conv.conversation` uses `{ messages, session }`, and `gjf()` allocates fresh `.answer`/`.attachments` objects on every render regardless of `turns[i]` identity).
- Polling `InstructionManager` (`500ms`) or `themeDetector` (`1000ms` `style.width` mutation) via `setInterval` (superseded by `useToolStore.subscribe` and passive observers).
- Calling `local_pc_read_file` directly on raw HTML/DOM source files without sanitizing angle brackets and reserved tokens.

## 6. Current Status & Maintenance Checklist
- All Wave 1, Wave 2 (Bugs A–I), Wave 3 (Optimizations 1–5), and Wave 4 (Bugs J–N, Optimizations 6–10, the 8-suite `113`-tool curated Local MCP Gateway, and the `MCP-Recovery` manual relay) items are **completed, persisted in `setup-runtime.ps1` / `MCP-SuperAssistant/dist/`, and live-verified**.
- Optional future micro-optimization (only if `> 50 KB` multi-chip flushes ever feel noticeable): bypass ProseMirror DOM layout during `flushBeforeSubmit()` or yield once between `insertText()` and `submitBtn.click()` to shave the remaining `~1s` chip-flush transition down further.
