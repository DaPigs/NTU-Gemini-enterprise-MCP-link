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
  - **[Model Context Protocol Python SDK](https://github.com/modelcontextprotocol/python-sdk)** (`mcp`) by **Anthropic, PBC & MCP contributors** — `MIT License`.
  - *Note:* These downstream packages are fetched dynamically via `npm` and `pip` into the git-ignored `.mcp-runtime/` folder during local setup and are not redistributed in this repository. All third-party product names, logos, and trademarks remain the property of their respective owners.

### Repository License Scope
The root [`./LICENSE`](./LICENSE) (`MIT License`) governs the original code in this repository (`./local-mcp-gateway/`, `./setup-mcp.cmd`, and the Gemini Enterprise extension patches), while bundled third-party directories (`./MCP-SuperAssistant/` and `./MCP-Servers/PC-Control/`) retain their respective upstream MIT copyrights and licenses.

---

## 1. Functionalities & Included MCP Servers

### Key Extension & Bridge Features
- **Pre-Built Chrome Extension Included:** `MCP-SuperAssistant/dist` is committed directly in this repository—no `pnpm install` or `pnpm build` required to install.
- **Full Multi-Tool Automation Loop:** Supports `Auto Execute`, `Auto Insert`, and `Auto Submit` across single and multi-call batches, staging large tool outputs as compact removable omnibar chips (`MCP Instructions`, `Tool result #N`) instead of cluttering the text box.
- **Unified 3-State HUD & Session Tool Log:** Floating glass status widget (`🌙 idle`, `🔴 working...`, `🟠 tool call...`, `✅ DONE!`) with live tab-title/favicon badges, continuous multi-turn timer, completion chime + desktop notification, and a scrollable 2-level **`🔧 Tools: N`** call inspector.
- **Zero-Freeze Long-Chat Streaming & Safety Guards:** Buffers active response streams behind a lightweight `Receiving response` progress pill (rendering the complete markdown/code output in a single pass while keeping live thought streams intact), gates completed historical turns so 200+ turn sessions stay lag-free, blocks historical tool calls from re-running on page refresh, and automatically recovers from false-positive platform input-filter blocks.

### Included MCP Servers & Tool Suites
All four tool suites are aggregated behind a single local Streamable HTTP / SSE gateway (`local-mcp-gateway`) with a `512 KB` (`10,000`-line) output cap and automatic spillover logging to `.mcp-runtime/logs/`:

| Tool Prefix | Server / Package | Capabilities Provided |
|---|---|---|
| `local_pc_*` | **Native Gateway Tools** (`local-mcp-gateway`) | Atomic UTF-8 file read/write, surgical `local_pc_edit_block` (with fuzzy closest-match hints), Excel (`.xlsx`) & Word (`.docx`) editing, non-blocking PowerShell processes, and persistent `.mcp-runtime/scratch/` Python `codemode` execution. |
| `dc_*` | **Desktop Commander** (`@wonderwhy-er/desktop-commander`) | Streaming file/text search, directory & file metadata, PDF creation, and interactive REPL/terminal session management. |
| `agent360_*` | **Browser MCP** (`@agent360/browser-mcp`) | Chrome tab automation: navigate, click, fill forms, scroll virtualized lists, take screenshots, read console/network logs, and run page JavaScript. |
| `pcc_*` | **PC-Control** (`./MCP-Servers/PC-Control`) | Low-overhead Windows UI Automation: inspect open windows, read UI trees / WinRT OCR, and click/type/scroll apps without stealing window focus. |

---

## 2. How to Install & Run

### Prerequisites (Windows 10 / 11)
1. **Google Chrome**
2. **Python 3.10+** — [python.org/downloads](https://www.python.org/downloads/) *(check **"Add python.exe to PATH"** during setup)*
3. **Node.js 20+ LTS (includes npm)** — [nodejs.org](https://nodejs.org/)

### Step 1 — Run the One-Click Runtime & MCP Server Installer
1. Clone or download this repository to any folder on your PC.
2. Double-click **`setup-mcp.cmd`** in the project root *(or run `.\setup-mcp.cmd` in PowerShell / Command Prompt)*.
   - Creates `.mcp-runtime/venv` and installs the Gateway packages + bundled `PC-Control` (`pcc_*`).
   - Installs `@wonderwhy-er/desktop-commander` (`dc_*`) and `@agent360/browser-mcp` (`agent360_*`) into `.mcp-runtime/npm`.
   - Generates `.mcp-runtime/runtime-manifest.json` using portable relative paths and verifies all downstream servers.

### Step 2 — Add the Extension(s) to Chrome
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the **`MCP-SuperAssistant\dist`** folder inside this repository *(no build step needed)*.
4. *(Optional — required only for `agent360_*` browser automation tools):* Install the companion **[Agent360 Browser MCP](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl)** extension from the Chrome Web Store.

### Step 3 — Start the Local Gateway & Connect
1. Double-click **`local-mcp-gateway\start-gateway.cmd`** *(keep this terminal window open while using local tools)*.
2. Open **Gemini Enterprise** (`https://vertexaisearch.cloud.google.com`).
3. Open the **MCP SuperAssistant** right sidebar (or click the **MCP** pill in the prompt bar), set the connection type to **Streamable HTTP** with URL **`http://localhost:3006/mcp`**, and click **Connect**.

---

## Adding Additional MCP Servers (Optional)
1. Install the server package into `.mcp-runtime\npm` (`npm install --prefix .mcp-runtime\npm <pkg>`) or `.mcp-runtime\venv` (`.\.mcp-runtime\venv\Scripts\pip install <pkg>`).
2. Append a `DownstreamServerSpec(key=..., prefix=..., command=..., args=[...])` entry inside `load_gateway_config()` in `./local-mcp-gateway/gateway/config.py`.
3. Restart `local-mcp-gateway\start-gateway.cmd` and click **Reconnect** in the MCP SuperAssistant sidebar.
