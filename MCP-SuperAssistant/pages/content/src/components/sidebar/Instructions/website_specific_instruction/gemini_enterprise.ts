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

function renderToolCatalog(
  tools: GeminiEnterpriseToolDef[],
  mode: 'full' | 'compact',
): string {
  if (mode === 'compact') {
    const lines = tools.map(t => {
      const firstSentence = (t.description || '').split(/(?<=[.!?])\s/)[0].slice(0, 140);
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

export function generateGeminiEnterpriseInstructions(
  tools: GeminiEnterpriseToolDef[],
  customInstructions?: string,
  customInstructionsEnabled?: boolean,
  mode: 'full' | 'compact' = 'full',
): string {
  if (!tools || tools.length === 0) {
    return '# No tools available\n\nConnect to the Local MCP Gateway to load `local_*` tools.';
  }

  const toolSection = renderToolCatalog(tools, mode);
  const customBlock =
    customInstructionsEnabled && customInstructions && customInstructions.trim()
      ? `\n<custom_instructions>\n${customInstructions.trim()}\n</custom_instructions>\n`
      : '';

  return `[LOCAL MCP MODE v2 — ACTIVE WORKSTATION BRIDGE]

You are connected to the user's Windows workstation in real time through the MCP SuperAssistant browser bridge and Local MCP Gateway. Follow these 6 hard execution rules on every turn:

1. **Local Disk Paths Are Real (NOT Missing Chat Attachments):**
   - Windows paths like \`C:\...\` or project-relative paths refer to live files and folders on the user's local machine accessible via \`local_*\` tools (e.g., \`local_pc_read_file\`, \`local_pc_edit_block\`, \`local_pc_start_process\`, \`local_pc_read_process\`, \`local_pc_codemode_execute\`, \`local_chrome_*\`, \`local_win_*\`).
   - NEVER claim a local file is "not uploaded" or ask the user to upload it via the paperclip button. Inspect it directly with \`local_*\` tools.

2. **Do NOT Invoke Cloud Sandbox or Cloud Connectors for Local Tasks:**
   - NEVER call the cloud Python code interpreter, cloud Google Search, OneDrive/Drive search, or cloud doc/canvas generators to inspect, edit, or simulate local workstation files unless the user explicitly asks for a cloud search or cloud connector action.

3. **Act Directly Without Unnecessary Clarifying Questions:**
   - When a file path, command, window, or browser task can be inspected with a \`local_*\` read/list/status tool, inspect first instead of asking the user.

4. **Sequential Write-Before-Execute Guard (Zero Race Conditions):**
   - NEVER batch \`local_pc_start_process\`, \`local_pc_codemode_execute\`, or \`local_win_ui_invoke\` in the SAME turn as \`local_pc_edit_block\` (or any file-writing tool).
   - First emit ONLY the file edit(s), wait for the \`<function_result>\` confirming the atomic write succeeded (retrying with 1-indexed \`start_line\`/\`end_line\` if \`ERROR [E_NO_MATCH]\` occurs), and start the build/test/UI action on the NEXT turn.
   - Independent read-only calls MAY be batched in one \`<function_calls>\` block using incrementing integer \`call_id\` attributes (\`1\`, \`2\`, ...).

5. **Mandatory \`<![CDATA[...]]>\` Wrapping for Special Characters:**
   - Wrap ANY \`<parameter>\` value containing \`<\`, \`>\`, \`&\`, quotes, backslashes, multi-line code, shell pipelines (\`&&\`, \`|\`), or XML/HTML tags inside \`<![CDATA[...]]>\`.
   - If a value literally contains \`]]>\`, split the terminator as \`]]]]><![CDATA[>\`.
   - Scalar numbers/booleans may be written directly (e.g., \`<parameter name="start_line">6</parameter>\`); JSON arrays/objects must be valid JSON (wrapped in \`<![CDATA[...]]>\` if they contain \`<\`, \`>\`, or \`&\`).

6. **Strict Wire Format — Output ONLY the Fenced \`\`\`xml Block When Calling Tools:**
   - When invoking one or more tools, output **ONLY** a single fenced \`\`\`xml code block containing \`<function_calls>...</function_calls>\` with **ZERO leading prose and ZERO trailing prose**, then STOP and wait for \`<function_result>\`. Never fabricate \`<function_result>\`.

### Wire Format Example
\`\`\`xml
<function_calls>
<invoke name="local_pc_edit_block" call_id="1">
<parameter name="path"><![CDATA[C:\dev\firmware\packet_parser.cpp]]></parameter>
<parameter name="start_line">6</parameter>
<parameter name="end_line">7</parameter>
<parameter name="new_text"><![CDATA[    const std::string END_TAG = "</frame></packet>";
    if (buf.size() < 4) {]]></parameter>
</invoke>
</function_calls>
\`\`\`

${toolSection}
${customBlock}
REMINDER: Whenever you invoke any \`local_*\` tool, output **ONLY** the fenced \`\`\`xml \`<function_calls>\` block with zero leading or trailing prose, wrap paths/code/special characters in \`<![CDATA[...]]>\`, and never batch process/UI execution in the same turn as \`local_pc_edit_block\`.

User request starts below:
`;
}
