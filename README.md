# Gemini Enterprise + MCP SuperAssistant Link

A real-time local workstation bridge that connects **Google Gemini Enterprise** (`vertexaisearch.cloud.google.com`) and other web AI chat interfaces to local files, terminals, desktop apps, and browser tabs—combining a customized **MCP SuperAssistant (`v0.7.3`)** Chrome MV3 extension with a unified **Local MCP Gateway** (`http://localhost:3006/mcp`).

![MCP SuperAssistant Running on Gemini Enterprise](./example.png)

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
| `windrise_*` | **Browser MCP** (`@agent360/browser-mcp`) | Chrome tab automation: navigate, click, fill forms, scroll virtualized lists, take screenshots, read console/network logs, and run page JavaScript. |
| `ui_*` | **PC-Control** (`./MCP-Servers/PC-Control`) | Low-overhead Windows UI Automation: inspect open windows, read UI trees / WinRT OCR, and click/type/scroll apps without stealing window focus. |

---

## 2. How to Install & Run

### Prerequisites (Windows 10 / 11)
1. **Google Chrome**
2. **Python 3.10+** — [python.org/downloads](https://www.python.org/downloads/) *(check **"Add python.exe to PATH"** during setup)*
3. **Node.js 20+ LTS (includes npm)** — [nodejs.org](https://nodejs.org/)

### Step 1 — Run the One-Click Runtime & MCP Server Installer
1. Clone or download this repository to any folder on your PC.
2. Double-click **`setup-mcp.cmd`** in the project root *(or run `.\setup-mcp.cmd` in PowerShell / Command Prompt)*.
   - Creates `.mcp-runtime/venv` and installs the Gateway packages + bundled `PC-Control` (`ui_*`).
   - Installs `@wonderwhy-er/desktop-commander` (`dc_*`) and `@agent360/browser-mcp` (`windrise_*`) into `.mcp-runtime/npm`.
   - Generates `.mcp-runtime/runtime-manifest.json` using portable relative paths and verifies all downstream servers.

### Step 2 — Add the Extension(s) to Chrome
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the **`MCP-SuperAssistant\dist`** folder inside this repository *(no build step needed)*.
4. *(Optional — required only for `windrise_*` browser automation tools):* Install the companion **[Agent360 Browser MCP](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl)** extension from the Chrome Web Store.

### Step 3 — Start the Local Gateway & Connect
1. Double-click **`local-mcp-gateway\start-gateway.cmd`** *(keep this terminal window open while using local tools)*.
2. Open **Gemini Enterprise** (`https://vertexaisearch.cloud.google.com`).
3. Open the **MCP SuperAssistant** right sidebar (or click the **MCP** pill in the prompt bar), set the connection type to **Streamable HTTP** with URL **`http://localhost:3006/mcp`**, and click **Connect**.

---

## Adding Additional MCP Servers (Optional)
1. Install the server package into `.mcp-runtime\npm` (`npm install --prefix .mcp-runtime\npm <pkg>`) or `.mcp-runtime\venv` (`.\.mcp-runtime\venv\Scripts\pip install <pkg>`).
2. Append a `DownstreamServerSpec(key=..., prefix=..., command=..., args=[...])` entry inside `load_gateway_config()` in `./local-mcp-gateway/gateway/config.py`.
3. Restart `local-mcp-gateway\start-gateway.cmd` and click **Reconnect** in the MCP SuperAssistant sidebar.
