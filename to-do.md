# Project To-Do List (Gemini Enterprise + MCP SuperAssistant)
Updated: 2026-12-10 | Companion to `about.md`

> Note for AI Maintainers: See `about.md` for architecture, file lookup guide, and build/validator guardrails.

---

## 1. Bugs to Fix

- [ ] **Bug A — Historical Tool Calls Re-Execute on Page Refresh/Load**
  - **User Report:** *"When I refresh the page, it will execute all the tool calls in chat history again and insert the tool results, it should not execute any tool calls on page load, even if all 3 auto modes are on."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/render_prescript/src/observer/mutationObserver.ts`, `renderer/functionBlock.ts` (`AutoExecutionUtils`), `mcpexecute/storage.ts`.

- [ ] **Bug B — MCP Omnibar Button Corner Style Regression**
  - **User Report:** *"In your new update, you have changed the style of the MCP button (or new changes broke its style) and it is now a rectangle with sharp corners, revert its style to the previous rounded version."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts` (`injectMCPPopover()`), `components/mcpPopover/mcpPopover.tsx`, `plugins/adapters/gemini.adapter.ts` (`.mcp-gemini-button-base`).

- [ ] **Bug C — Existing-Chat Prompt Auto-Inserts Bridge Instructions**
  - **User Report:** *"When I am sending prompts to an existing chat, it should not auto insert instructions into the query."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts` (`isNewConversationTurnOne()`).

- [ ] **Bug D — Premature Completion Notification & Timer Reset Between Tool Calls**
  - **User Report:** *"The notification is incorrectly firing off between tool calls, the timer also resets. It should only fire notification or stop the timer when the AI is not calling any tools."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise-hud.ts` (`scanConversation()`).

- [ ] **Bug E — False-Positive Security Policy Violation Recovery Trigger**
  - **Context:** Automated filter-recovery notice fired twice when assistant prose merely quoted the refusal text or while historical turns hydrated on reload.
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise-hud.ts` (`findViolationLeafElements()`, `checkNewPolicyViolations()`).

- [ ] **Bug F — Violation Recovery Prompt Inserted But Not Automatically Sent**
  - **User Report:** *"One more bug discovered, when violation is triggered, the prompt is automically in the prompt text box but it is not automatically sent."*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/plugins/adapters/gemini-enterprise.adapter.ts` (`runPolicyViolationRecovery()`, `submitForm()`, `waitForSubmitButton()`), `services/input-chips.ts`.

---

## 2. Performance Optimizations & Architecture Questions

- [x] **Optimization 1 — Suppress Slow Gradual Word-by-Word Rendering (Keep Thought Process Intact)**
  - **Status (2026-12-10):** Implemented in `chrome-extension/public/ge-fast-stream.js` + `gemini-enterprise.adapter.ts` and built to `dist/ge-fast-stream.js` & `dist/content/index.iife.js` (**pending live Chrome verification** — reload unpacked extension from `MCP-SuperAssistant/dist` and test streaming a long code response).
  - **User Report:** *"I realised that when Gemini is generating long chunks of code, its responses tend to finish faster than it is loaded / displayed... suppress the gradual loading of response (especially for code chunks) (but do not suppress the thought process)..."* (User chose immediate chunk rendering with no artificial typewriter delay.)

- [ ] **Optimization 3 — Avoid Full-File Regeneration on Minor Code Fixes (Architecture Proposal)**
  - **User Report:** *"When it makes a small mistake in its code, it will tend to regenerate the entire file. Should we have a folder for each conversation for it to keep files there, so it does not repeated regenerate 99.9% of the code just because of the 0.1% mistake? Are there better approaches?"*
  - **Where to Look:** `MCP-SuperAssistant/pages/content/src/components/sidebar/Instructions/website_specific_instruction/gemini_enterprise.ts` and `local-mcp-gateway/gateway/native_tools.py` (`local_pc_edit_block`).

- [x] **Optimization 4 — Increase File-Read / Tool-Result Max Length Safely**
  - **Done (2026-12-10):** Raised single global cap from `12 KB` (`12,288` bytes) to **`512 KB` (`524,288` bytes)** (`128 KB` head + `384 KB` tail, optional `MCP_MAX_OUTPUT_BYTES` env override) in `local-mcp-gateway/gateway/config.py` and `middleware.py`, kept inline-only, raised `local_pc_read_file` default `length` to **`10,000` lines**, and added whole-line byte-budget pagination in `native_tools.py` (restart Local MCP Gateway to pick up changes).
