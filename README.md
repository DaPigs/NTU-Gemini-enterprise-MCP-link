# Gemini Enterprise + MCP SuperAssistant Link

A real-time local workstation bridge that connects **Google Gemini Enterprise** (`vertexaisearch.cloud.google.com`) and other web AI chat interfaces to local files, terminals, desktop apps, and browser tabs—combining a customized **MCP SuperAssistant (`v0.7.3`)** Chrome MV3 extension with a unified **Local MCP Gateway** (`http://localhost:3006/mcp`).

![MCP SuperAssistant Running on Gemini Enterprise](./example.png)

---

## Credits, Third-Party Licenses & Modifications

### Project Roles & Engineering Attribution
- **DaPigs** — Product Management, Requirements Direction, Integration Testing & QA (`Copyright (c) 2026 DaPigs`, [MIT License](./LICENSE)).
- **Google Gemini Enterprise** — AI Engineering & Implementation (authored **100% of the codebase edits**, including the Gemini Enterprise Shadow-DOM adapter, 4-state HUD & tool call inspector, `v4` zero-freeze long-chat stream engine, `local-mcp-gateway`, one-click runtime installer, and project documentation).

### Upstream Open-Source Projects & Licenses
- **[MCP SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) (`MIT License`)** — Created by **Saurabh Patel** (`Copyright (c) 2025 Saurabh Patel`; see [`./MCP-SuperAssistant/LICENSE`](./MCP-SuperAssistant/LICENSE) and [`./MCP-SuperAssistant/dist/THIRD_PARTY_NOTICES.txt`](./MCP-SuperAssistant/dist/THIRD_PARTY_NOTICES.txt)).
  - **Modification Notice:** `./MCP-SuperAssistant/` (and its pre-built `./MCP-SuperAssistant/dist/` bundle) is an **unofficial customized fork (`v0.7.3`)** modified specifically for Google Gemini Enterprise. Please do **not** report issues or bugs from this fork on the upstream `srbhptl39/MCP-SuperAssistant` repository.
- **[PC-Control](https://github.com/VortexJer/PC-Control) (`MIT License`)** — Created by **VortexJer & PC-Control contributors** (`Copyright (c) 2026 PC-Control contributors`; see [`./MCP-Servers/PC-Control/LICENSE`](./MCP-Servers/PC-Control/LICENSE)). Bundled **unmodified** in `./MCP-Servers/PC-Control/`.
- **Independent Downstream MCP Servers & SDKs (Unmodified, Installed via `setup-mcp.cmd`):**
  - **[Desktop Commander MCP](https://github.com/wonderwhy-er/DesktopCommanderMCP)** (`@wonderwhy-er/desktop-commander`) by **Eduard Ruzga / Desktop Commander SIA** — `MIT License`.
  - **[Agent360 Browser MCP](https://github.com/Agent360dk/browser-mcp)** (`@agent360/browser-mcp` & companion Chrome Web Store extension) by **Agent360 Group ApS / Gustav Louv** — `MIT License`.
  - **[Context7 MCP](https://github.com/upstash/context7)** (`@upstash/context7-mcp`) by **Upstash** — `MIT License`.
  - **[Codebase Memory MCP](https://github.com/DeusData/codebase-memory-mcp)** (`codebase-memory-mcp`) by **DeusData** — `MIT License`.
  - **[Serena](https://github.com/oraios/serena)** (`serena-agent`) by **Oraios AI** — `GPL-3.0-or-later` *(executed strictly as an isolated out-of-process stdio server inside `.mcp-runtime/venv-serena/`; never linked or redistributed in this repository)*.
  - **[MarkItDown & MarkItDown-MCP](https://github.com/microsoft/markitdown)** (`markitdown-mcp`, `markitdown[all]`) by **Microsoft / AutoGen Team** — `MIT License`.
  - **[ppt-mcp](https://github.com/ykuwai/ppt-mcp)** (`ppt-mcp`) by **ykuwai** — `MIT License`.
  - **[Model Context Protocol Python SDK](https://github.com/modelcontextprotocol/python-sdk)** (`mcp`) by **Anthropic, PBC & MCP contributors** — `MIT License`.
  - *Note:* These downstream packages are fetched dynamically via `npm` and `pip` into the git-ignored `.mcp-runtime/` folder during local setup and are not redistributed in this repository. All third-party product names, logos, and trademarks remain the property of their respective owners.

### Repository License Scope
The root [`./LICENSE`](./LICENSE) (`MIT License`) governs the original code in this repository (`./local-mcp-gateway/`, `./MCP-Recovery/`, `./setup-mcp.cmd`, and the Gemini Enterprise extension patches), while bundled third-party directories (`./MCP-SuperAssistant/` and `./MCP-Servers/PC-Control/`) retain their respective upstream MIT copyrights and licenses.

---

## 1. Functionalities & Included MCP Servers

### Key Extension & Bridge Features
- **Pre-Built Chrome Extension Included:** `MCP-SuperAssistant/dist` is committed directly in this repository—no `pnpm install` or `pnpm build` required to install.
- **Full Multi-Tool Automation Loop:** Supports `Auto Execute`, `Auto Insert`, and `Auto Submit` across single and multi-call batches, staging large tool outputs as compact removable omnibar chips (`MCP Instructions`, `Tool result #N`) instead of cluttering the text box.
- **Unified 3-State HUD & Session Tool Log:** Floating glass status widget (`🌙 idle`, `🔴 working...`, `🟠 tool call...`, `✅ DONE!`) with live tab-title/favicon badges, continuous multi-turn timer, completion chime + desktop notification, and a scrollable 2-level **`🔧 Tools: N`** call inspector.
- **Zero-Freeze Long-Chat Streaming & Hardened XML/CDATA Parser:** Buffers active response streams behind a lightweight `Receiving response` progress pill (rendering the complete markdown/code output in a single pass while keeping live thought streams intact), gates completed historical turns so 200+ turn sessions stay lag-free, blocks historical tool calls from re-running on page refresh, parses chained/nested `CDATA` and JSONL-keyword payloads without dropping `Run` buttons, and automatically recovers from false-positive platform input-filter blocks.
- **Single-Turn ML Training & Long-Job Engine (`local_pc_run_until_complete`):** Executes multi-minute or multi-hour commands (ML model training, dataset preprocessing, full test/benchmark suites) and returns once on completion via MV3-safe `4s` heartbeat polling—complete with unbuffered real-time streaming (`PYTHONUNBUFFERED=1` + `read1`), `O(1)`-RAM `.mcp-runtime/logs/` disk capture, `tqdm`/`\r` progress-bar collapse, optional `timeout_minutes` / `idle_timeout_minutes` watchdogs, and a live card timer, latest output line preview, and **Cancel (Terminate Process)** button.
- **Standby Manual Relay Web App (`./MCP-Recovery`):** Includes a bright-themed single-page Flask relay (`http://127.0.0.1:3007`, launched via `MCP-Recovery\start-recovery.cmd`) with live long-job telemetry & cancellation that generates Turn-1 bridge bootstrap prompts, parses messy pasted XML/CDATA/JSONL tool calls, executes multi-call batches against `localhost:3006`, and formats ready-to-paste results whenever upstream Gemini Enterprise UI updates temporarily break browser extension DOM hooks.

### Included MCP Servers & Tool Suites
All nine tool suites (`116` curated tools after cross-suite redundancy and telemetry stripping) are aggregated behind a single local Streamable HTTP / SSE gateway (`local-mcp-gateway`) with hot-reloadable `/bridge-config` prompt templates, a `512 KB` (`10,000`-line) output cap, and automatic spillover logging to `.mcp-runtime/logs/`:

| Tool Prefix | Server / Package | Capabilities Provided |
|---|---|---|
| `local_pc_*` | **Native Gateway Tools** (`local-mcp-gateway`) | `13` tools: atomic UTF-8 file read/write, surgical `local_pc_edit_block` (with fuzzy closest-match & trailing-whitespace fallback), Excel (`.xlsx`) & Word (`.docx`) editing, single-turn blocking `local_pc_run_until_complete` (for ML training & long jobs with `\r` progress collapse + live Cancel UI), `<=25s` background PowerShell processes, and persistent/isolated `.mcp-runtime/scratch/` Python `codemode` execution. |
| `dc_*` | **Desktop Commander** (`@wonderwhy-er/desktop-commander`) | `14` tools (pruned of duplicate single-file/config/telemetry bloat): multi-file reads, streaming file/content search, file metadata, PDF creation, and interactive stdin REPL sessions. |
| `agent360_*` | **Browser MCP** (`@agent360/browser-mcp`) | `44` tools: Chrome tab automation—navigate, click, fill forms, scroll virtualized lists, capture screenshots/videos/PDFs, inspect console/network logs, and execute page JavaScript. |
| `pcc_*` | **PC-Control** (`./MCP-Servers/PC-Control`) | `12` tools: low-overhead Windows UI Automation—inspect open windows, read UI trees / WinRT OCR, and click/type/scroll desktop apps without stealing focus. |
| `c7_*` | **Context7** (`@upstash/context7-mcp`) | `2` tools (`c7_resolve-library-id`, `c7_query-docs` with dash/underscore alias support): live, version-accurate official documentation and code snippets for libraries, SDKs, and frameworks. |
| `cbm_*` | **Codebase Memory** (`codebase-memory-mcp`) | `13` tools (pruned of raw grep/snippet/ADR overlaps): native Tree-sitter static AST indexing, BM25/Cypher call-graph queries, multi-hop caller/callee path tracing, architecture summaries, and Git diff impact mapping. |
| `serena_*` | **Serena LSP** (`serena-agent` in isolated `.mcp-runtime/venv-serena`) | `14` pure-LSP tools (headless `serena_context.yml`, stripped of generic file/shell/memory bloat): type-aware symbol overview, declaration/reference/implementation lookup, file & symbol diagnostics, symbol-body edits, and workspace-wide `serena_rename_symbol` (paired with gateway external-edit dirty tracking). |
| `md_*` | **MarkItDown** (`markitdown-mcp` + `markitdown[all]`) | `1` tool (`md_convert_to_markdown` with automatic local Windows/relative path-to-`file:///` normalization): converts `.pdf`, `.pptx`, `.docx`, `.xlsx`, `.html`, `.epub`, `.zip`, and URLs into clean Markdown. |
| `ppt_*` | **PowerPoint MCP** (`ppt-mcp` in isolated `.mcp-runtime/venv-ppt`) | `3` catalog meta-tools (`ppt_describe`, `ppt_run`, `ppt_run_steps` wrapping `160` live COM tools in `~700` tokens): auto-launches or attaches to Microsoft PowerPoint in the background to create/edit slides, templates, tables, charts, SVG icons, and layouts (`$prev`/`$2` multi-step batching). |

---

## 2. How to Install & Run

### Prerequisites (Windows 10 / 11)
1. **Google Chrome**
2. **Python 3.10+** — [python.org/downloads](https://www.python.org/downloads/) *(check **"Add python.exe to PATH"** during setup)*
3. **Node.js 20+ LTS (includes npm)** — [nodejs.org](https://nodejs.org/)

### Step 1 — Run the One-Click Runtime & MCP Server Installer
1. Clone or download this repository to any folder on your PC.
2. Double-click **`setup-mcp.cmd`** in the project root *(or run `.\setup-mcp.cmd` in PowerShell / Command Prompt)*.
   - Creates `.mcp-runtime/venv` and installs the Gateway packages, `flask` (for `MCP-Recovery`), `markitdown-mcp` + `markitdown[all]` (`md_*`), and bundled `PC-Control` (`pcc_*`).
   - Creates isolated `.mcp-runtime/venv-serena` (`serena-agent`, `serena_*`) and `.mcp-runtime/venv-ppt` (`ppt-mcp`, `ppt_*`) environments so their pinned `mcp 2.x` dependencies never conflict with the main gateway runtime.
   - Installs `@wonderwhy-er/desktop-commander` (`dc_*`), `@agent360/browser-mcp` (`agent360_*`), `@upstash/context7-mcp` (`c7_*`), and `codebase-memory-mcp` (`cbm_*`) into `.mcp-runtime/npm`.
   - Generates `.mcp-runtime/runtime-manifest.json` using portable repo-relative paths and verifies that all 8 downstream MCP servers resolve cleanly.

### Step 2 — Add the Extension(s) to Chrome
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the **`MCP-SuperAssistant\dist`** folder inside this repository *(no build step needed)*.
4. *(Optional — required only for `agent360_*` browser automation tools):* Install the companion **[Agent360 Browser MCP](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl)** extension from the Chrome Web Store.

### Step 3 — Start the Local Gateway & Connect
1. Double-click **`local-mcp-gateway\start-gateway.cmd`** *(keep this terminal window open while using local tools)*.
2. Open **Gemini Enterprise** (`https://vertexaisearch.cloud.google.com`).
3. Open the **MCP SuperAssistant** right sidebar (or click the **MCP** pill in the prompt bar), set the connection type to **Streamable HTTP** with URL **`http://localhost:3006/mcp`**, and click **Connect**.

### Emergency Manual Relay (`MCP-Recovery` — Optional Fallback)
If a Google Gemini Enterprise frontend update ever breaks the Chrome extension's Shadow-DOM selectors before an extension patch is applied:
1. Keep `local-mcp-gateway\start-gateway.cmd` running on `http://127.0.0.1:3006`.
2. Double-click **`MCP-Recovery\start-recovery.cmd`** and open **`http://127.0.0.1:3007`** in your browser.
3. Use **Copy Turn-1 Bootstrap** to start a chat, then paste raw assistant tool-call outputs into the relay box to execute tools against `localhost:3006` and copy formatted results back into Gemini Enterprise. See [`./MCP-Recovery/recovery.md`](./MCP-Recovery/recovery.md) for full architecture and usage details.

---

## Configuring Suites & Adding Additional MCP Servers (Optional)
- **Toggling Built-In Suites:** Any downstream suite can be disabled via environment variables before launching `start-gateway.cmd` (`ENABLE_DESKTOP_COMMANDER=0`, `ENABLE_BROWSER_MCP=0`, `ENABLE_PC_CONTROL=0`, `ENABLE_CONTEXT7=0`, `ENABLE_CODEBASE_MEMORY=0`, `ENABLE_SERENA=0`, `ENABLE_MARKITDOWN=0`, `ENABLE_PPT_MCP=0`; `PPT_TOOL_MODE` defaults to `catalog`). Dynamic prompt placeholders (`GET /bridge-config`) automatically adapt to enabled suites.
- **Optional Context7 API Key:** Context7 works without credentials; set `CONTEXT7_API_KEY` in your environment if you want higher rate limits.
- **Adding Custom MCP Servers:**
  1. Install the server package into `.mcp-runtime\npm` (`npm install --prefix .mcp-runtime\npm <pkg>`) or `.mcp-runtime\venv` (`.\.mcp-runtime\venv\Scripts\pip install <pkg>`).
  2. Append a `DownstreamServerSpec(key=..., prefix=..., command=..., args=[...], excluded_tools=[...])` entry inside `load_gateway_config()` in `./local-mcp-gateway/gateway/config.py`.
  3. Restart `local-mcp-gateway\start-gateway.cmd` and click **Reconnect** in the MCP SuperAssistant sidebar.
