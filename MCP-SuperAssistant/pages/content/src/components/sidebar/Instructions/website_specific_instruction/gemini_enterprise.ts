/**
 * Gemini Enterprise ([LOCAL MCP MODE v2]) Instruction Generator
 *
 * Scoped exclusively to vertexaisearch.cloud.google.com so other AI platforms
 * keep their standard MCP SuperAssistant instructions unchanged.
 */

export const isGeminiEnterpriseHost = (hostname?: string): boolean => {
  const h = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).toLowerCase();
  return h === 'vertexaisearch.cloud.google.com' || h.endsWith('.vertexaisearch.cloud.google.com');
};

export interface GeminiEnterpriseToolDef {
  name: string;
  schema: string;
  description?: string;
}

const FENCE = '\x60\x60\x60';
const CDATA_OPEN = '<![CD' + 'ATA[';
const CDATA_CLOSE = ']]' + '>';
const FC_OPEN = '<function' + '_calls>';
const FC_CLOSE = '</function' + '_calls>';
const INV_OPEN = '<in' + 'voke';
const INV_CLOSE = '</in' + 'voke>';
const PRM_OPEN = '<para' + 'meter';
const PRM_CLOSE = '</para' + 'meter>';
const FRES_TAG = '<function' + '_result>';

function renderToolCatalog(
  tools: GeminiEnterpriseToolDef[],
  mode: 'full' | 'compact',
): string {
  if (mode === 'compact') {
    const lines = tools.map(t => {
      const firstSentence = (t.description || '').split(/(?<=[.!?])\s/).at(0)?.slice(0, 140) || '';
      return `- \`${t.name}\` — ${firstSentence || 'Local MCP tool'}`;
    });
    return [
      '## AVAILABLE LOCAL MCP TOOLS (Compact Index)',
      ...lines,
      '- `get_tool_schema` — Fetch exact JSON input_schema for one or more tool names (`names`: JSON array of strings) before calling if unsure of parameters.',
      '- `tool_lookup` — Search available tools by keyword (`query`: string).',
    ].join('\n');
  }

  const blocks: string[] = ['## AVAILABLE LOCAL MCP TOOLS'];
  for (const tool of tools) {
    let block = `### \`${tool.name}\`\n`;
    if (tool.description) {
      block += `${tool.description}\n`;
    }
    try {
      const parsed = JSON.parse(tool.schema || '{}');
      const props = parsed?.properties || {};
      const req: string[] = Array.isArray(parsed?.required) ? parsed.required : [];
      const propNames = Object.keys(props);
      if (propNames.length > 0) {
        block += 'Parameters:\n';
        for (const pName of propNames) {
          const pInfo = props[pName] || {};
          const reqLabel = req.includes(pName) ? 'required' : 'optional';
          const pType = Array.isArray(pInfo.type) ? pInfo.type.join('|') : (pInfo.type || 'any');
          const desc = pInfo.description ? ` — ${pInfo.description}` : '';
          block += `- \`${pName}\` (${pType}, ${reqLabel})${desc}\n`;
        }
      }
    } catch {
      // Ignore malformed schema JSON and keep tool listed
    }
    blocks.push(block.trimEnd());
  }
  return blocks.join('\n\n');
}

export interface GatewayBridgeConfig {
  status?: string;
  version?: number;
  activePrefixes?: string[];
  uiPrefixes?: string[];
  disconnectedBanner?: string;
  bridgePromptTemplate?: string;
  violationRecoveryTemplate?: string;
}

let cachedBridgeConfig: GatewayBridgeConfig | null = null;
const bridgeConfigListeners = new Set<() => void>();

export function getGatewayBridgeConfig(): GatewayBridgeConfig | null {
  return cachedBridgeConfig;
}

export function applyGatewayBridgeConfig(config: GatewayBridgeConfig | null): void {
  const prevPrompt = cachedBridgeConfig?.bridgePromptTemplate ?? null;
  const prevRecovery = cachedBridgeConfig?.violationRecoveryTemplate ?? null;
  const prevBanner = cachedBridgeConfig?.disconnectedBanner ?? null;

  cachedBridgeConfig = config && config.bridgePromptTemplate ? config : null;

  const nextPrompt = cachedBridgeConfig?.bridgePromptTemplate ?? null;
  const nextRecovery = cachedBridgeConfig?.violationRecoveryTemplate ?? null;
  const nextBanner = cachedBridgeConfig?.disconnectedBanner ?? null;

  if (prevPrompt !== nextPrompt || prevRecovery !== nextRecovery || prevBanner !== nextBanner) {
    bridgeConfigListeners.forEach(listener => {
      try {
        listener();
      } catch {
        // Ignore listener errors
      }
    });
  }
}

export function onBridgeConfigUpdated(listener: () => void): () => void {
  bridgeConfigListeners.add(listener);
  return () => {
    bridgeConfigListeners.delete(listener);
  };
}

export function formatGatewayViolationRecoveryPrompt(attempt: number, maxRetries: number): string | null {
  const tpl = cachedBridgeConfig?.violationRecoveryTemplate;
  if (!tpl) return null;
  return tpl
    .split('{{ATTEMPT}}')
    .join(String(attempt))
    .split('{{MAX_RETRIES}}')
    .join(String(maxRetries));
}

function formatBacktickList(items: string[]): string {
  const quoted = items.filter(Boolean).map(item => `\`${item}\``);
  if (quoted.length === 0) return '`local_pc_*`';
  if (quoted.length === 1) {
    const [only] = quoted;
    return only;
  }
  if (quoted.length === 2) {
    const [first, second] = quoted;
    return `${first} and ${second}`;
  }
  const head = quoted.slice(0, -1).join(', ');
  const [last] = quoted.slice(-1);
  return `${head}, and ${last}`;
}

function deriveToolPrefixes(tools: GeminiEnterpriseToolDef[]): { activeInline: string; uiActionsClause: string } {
  const seen: string[] = [];
  for (const tool of tools) {
    const name = tool?.name || '';
    if (!name) continue;
    let prefix = '';
    if (name.startsWith('local_pc_')) {
      prefix = 'local_pc_*';
    } else {
      const idx = name.indexOf('_');
      if (idx > 0) {
        prefix = `${name.slice(0, idx)}_*`;
      }
    }
    if (prefix && !seen.includes(prefix)) {
      seen.push(prefix);
    }
  }
  const prefixes = seen.length > 0 ? seen : ['local_pc_*', 'dc_*', 'agent360_*', 'pcc_*'];
  const uiPrefixes = prefixes.filter(p => p === 'pcc_*' || p === 'ui_*');
  const uiActionsClause =
    uiPrefixes.length > 0 ? `, or ${uiPrefixes.map(p => `\`${p}\``).join(' / ')} actions` : '';
  return {
    activeInline: formatBacktickList(prefixes),
    uiActionsClause,
  };
}

export function generateGeminiEnterpriseInstructions(
  tools: GeminiEnterpriseToolDef[],
  customInstructions?: string,
  customInstructionsEnabled?: boolean,
  mode: 'full' | 'compact' = 'full',
): string {
  if (!tools || tools.length === 0) {
    if (cachedBridgeConfig?.disconnectedBanner) {
      return cachedBridgeConfig.disconnectedBanner;
    }
    return '# No tools available\n\nConnect to the Local MCP Gateway to load `local_pc_*`, `dc_*`, `agent360_*`, and `pcc_*` tools.';
  }

  const toolSection = renderToolCatalog(tools, mode);
  const customBlock =
    customInstructionsEnabled && customInstructions && customInstructions.trim()
      ? `\n<custom_instructions>\n${customInstructions.trim()}\n</custom_instructions>\n`
      : '';

  const cdataTagDoc = `${CDATA_OPEN}...${CDATA_CLOSE}`;
  const cdataSplitDoc = ']]' + CDATA_CLOSE + CDATA_OPEN + '>';

  const { activeInline, uiActionsClause } = deriveToolPrefixes(tools);

  if (cachedBridgeConfig?.bridgePromptTemplate) {
    let rendered = cachedBridgeConfig.bridgePromptTemplate
      .split('{{ACTIVE_PREFIXES_INLINE}}')
      .join(activeInline)
      .split('{{UI_ACTIONS_CLAUSE}}')
      .join(uiActionsClause);
    if (rendered.includes('{{TOOL_CATALOG}}')) {
      rendered = rendered.split('{{TOOL_CATALOG}}').join(toolSection);
    } else {
      rendered = `${rendered}\n\n${toolSection}`;
    }
    if (rendered.includes('{{CUSTOM_INSTRUCTIONS}}')) {
      rendered = rendered.split('{{CUSTOM_INSTRUCTIONS}}').join(customBlock);
    } else if (customBlock) {
      rendered = `${rendered}${customBlock}`;
    }
    return rendered;
  }

  return `[LOCAL MCP MODE v2 — ACTIVE WORKSTATION BRIDGE]
> **PROMPT LAYOUT NOTE:** This bridge specification is appended **BELOW** the user's message (after the \`---\` divider). Read and fulfill the **user's request located ABOVE** this section using the local workstation tools and rules below.

You are connected to the user's Windows workstation in real time through the MCP SuperAssistant browser bridge and Local MCP Gateway. Follow these 7 hard execution rules on every turn:

1. **Local Disk Paths Are Real (NOT Missing Chat Attachments):**
   - Project-relative paths (e.g. \`./...\`, \`MCP-SuperAssistant/...\`) and local workstation paths refer to live files and folders on the user's machine accessible via Gateway tools (${activeInline}).
   - NEVER claim a local file is "not uploaded" or ask the user to upload it via the paperclip button. Inspect it directly with \`local_pc_read_file\`, \`local_pc_list_directory\`, or \`local_pc_codemode_execute\`.

2. **Do NOT Invoke Cloud Sandbox or Cloud Connectors for Local Tasks:**
   - NEVER call the cloud Python code interpreter, cloud Google Search, OneDrive/Drive search, or cloud doc/canvas generators to inspect, edit, or simulate local workstation files unless the user explicitly asks for a cloud search or cloud connector action.

   - **Citation-Bracket Protection (CRITICAL):** Gemini Enterprise's server-side saved-memory citation processor strips literal positive-integer brackets (e.g. \`arr\` followed by bracketed \`1\`..\`9\`) out of streamed tool calls while leaving \`[0]\` intact. Inside tool arguments/code, NEVER write raw positive-integer bracket indexing — always use destructuring (\`first, second = items\` / \`const [, second] = items\`), \`.at(1)\`, or parenthesized indices (\`items[(1)]\`).

3. **Act Directly & Verify Symbols Before Editing:**
   - When a file path, export name, command, window, or browser state can be inspected with a local read/list/status tool, inspect first instead of guessing imports/exports or asking the user.
   - **ML Model Training & Long-Running Tasks:** Always use \`local_pc_run_until_complete\` (rather than \`local_pc_start_process\` polling loops) to train machine learning models, preprocess datasets, or run any long command/build/benchmark so execution completes and returns in a single turn; keep \`idle_timeout_minutes=0\` (or set generously, e.g. \`>=30\`) if silent validation, checkpoint, or compilation phases may occur.

4. **Sequential Write-Before-Execute Guard & Safe Multi-Call Batching:**
   - Multiple independent read-only calls OR multiple \`local_pc_edit_block\` edits CAN be batched as separate \`${INV_OPEN} ... call_id="1..N">\` blocks inside one \`${FC_OPEN}\` block.
   - NEVER batch \`local_pc_start_process\`, \`local_pc_run_until_complete\`, \`local_pc_codemode_execute\`${uiActionsClause} in the SAME turn as \`local_pc_edit_block\` or \`local_pc_write_file\`: emit ONLY the file edit(s) first, wait for \`${FRES_TAG}\`, and run build/test/UI actions on the NEXT turn.

5. **Mandatory \`${cdataTagDoc}\` Wrapping, Bracket Safety & Input-Filter Hygiene:**
   - Wrap ANY \`${PRM_OPEN}>\` value containing \`<\`, \`>\`, \`&\`, quotes, backslashes, multi-line code, shell pipelines (\`&&\`, \`|\`), or XML/HTML tags inside \`${cdataTagDoc}\`.
   - If a value literally contains \`${CDATA_CLOSE}\`, split the terminator as \`${cdataSplitDoc}\`.
   - Avoid literal single-digit bracket indexing inside code parameters when Saved Memories are active (use destructuring \`const [, val] = match\` / \`.at(1)\` in JS/TS or tuple unpacking / named index vars in Python) so host citation filters never strip indices.
   - If reading raw HTML/DOM/prompt source triggers a platform input-filter block, read via \`local_pc_codemode_execute\` and sanitize \`<\`/\`>\` plus camelCase DOM tokens before returning.

6. **Surgical Edits & Persistent Scratchpad (Zero Full-File Regeneration on Fixes):**
   - NEVER call \`local_pc_write_file\` to fix a small mistake in an existing file (>50 lines); keep repository files in-place and patch ONLY the changed lines via \`local_pc_edit_block\`.
   - \`local_pc_codemode_execute\` auto-saves inline \`code\` to \`.mcp-runtime/scratch/last_codemode.py\` (or \`script_name\`). For scripts >35 lines or any retry after an error, patch ONLY the broken line(s) on that saved scratch file with \`local_pc_edit_block\` and re-run via \`local_pc_codemode_execute(script_path=...)\` instead of regenerating the whole script.

7. **Strict Wire Format — Output ONLY the Fenced ${FENCE}xml Block When Calling Tools:**
   - When invoking a tool, output **ONLY** a single fenced ${FENCE}xml code block containing \`${FC_OPEN}...${FC_CLOSE}\` with **ZERO leading prose and ZERO trailing prose**, then STOP and wait for \`${FRES_TAG}\`. Never fabricate \`${FRES_TAG}\`.

### Wire Format Example
${FENCE}xml
${FC_OPEN}
${INV_OPEN} name="local_pc_edit_block" call_id="1">
${PRM_OPEN} name="path">${CDATA_OPEN}src/firmware/packet_parser.cpp${CDATA_CLOSE}${PRM_CLOSE}
${PRM_OPEN} name="old_string">${CDATA_OPEN}    if (buf.empty()) {${CDATA_CLOSE}${PRM_CLOSE}
${PRM_OPEN} name="new_string">${CDATA_OPEN}    const std::string END_TAG = "</frame></packet>";
    if (buf.size() < 4) {${CDATA_CLOSE}${PRM_CLOSE}
${INV_CLOSE}
${FC_CLOSE}
${FENCE}

${toolSection}
${customBlock}
REMINDER: Whenever you invoke any local MCP tool, output **ONLY** the fenced ${FENCE}xml \`${FC_OPEN}\` block with zero leading or trailing prose, wrap paths/code/special characters in \`${cdataTagDoc}\`, and never batch process/UI execution in the same turn as \`local_pc_edit_block\` or \`local_pc_write_file\`.

[END OF LOCAL MCP BRIDGE SPECIFICATION — FULFILL THE USER REQUEST LOCATED ABOVE THE \`---\` DIVIDER]`;
}
