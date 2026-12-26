(() => {
  "use strict";

  const chatFeed = document.getElementById("chat-feed");
  const composerInput = document.getElementById("composer-input");
  const sendBtn = document.getElementById("btn-send");
  const refreshBtn = document.getElementById("btn-refresh");
  const resetBtn = document.getElementById("btn-reset-chat");
  const filterRecBtn = document.getElementById("btn-filter-recovery");
  const statusPill = document.getElementById("gw-status-pill");
  const statusText = document.getElementById("gw-status-text");

  let bootstrapMode = "compact";
  let cachedViolationPrompt = "";

  function makeSvgCopyIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.6");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", "5.5");
    rect.setAttribute("y", "5.5");
    rect.setAttribute("width", "8.5");
    rect.setAttribute("height", "8.5");
    rect.setAttribute("rx", "1.6");

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M10.5 5.5V3.4A1.4 1.4 0 0 0 9.1 2H3.4A1.4 1.4 0 0 0 2 3.4v5.7a1.4 1.4 0 0 0 1.4 1.4h2.1");

    svg.appendChild(rect);
    svg.appendChild(path);
    return svg;
  }

  function makeSvgCheckIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    const poly = document.createElementNS(ns, "polyline");
    poly.setAttribute("points", "2.5 8.5 6.2 12.2 13.5 4.2");
    svg.appendChild(poly);
    return svg;
  }

  async function writeClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  // Exact `[copy_icon] | Copy` button structure
  function createCopyPillButton(getTextFn, labelText = "Copy") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-pill-btn";

    const iconWrap = document.createElement("span");
    iconWrap.className = "copy-pill-icon";
    iconWrap.appendChild(makeSvgCopyIcon());

    const sep = document.createElement("span");
    sep.className = "copy-pill-sep";
    sep.textContent = "|";

    const lbl = document.createElement("span");
    lbl.className = "copy-pill-label";
    lbl.textContent = labelText;

    btn.appendChild(iconWrap);
    btn.appendChild(sep);
    btn.appendChild(lbl);

    let resetTimer = null;
    btn.addEventListener("click", async () => {
      const payload = typeof getTextFn === "function" ? getTextFn() : String(getTextFn || "");
      await writeClipboard(payload);
      btn.classList.add("copied");
      iconWrap.replaceChildren(makeSvgCheckIcon());
      lbl.textContent = "Copied";
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        btn.classList.remove("copied");
        iconWrap.replaceChildren(makeSvgCopyIcon());
        lbl.textContent = labelText;
      }, 1500);
    });

    return btn;
  }

  function scrollToBottom() {
    chatFeed.scrollTop = chatFeed.scrollHeight;
  }

  async function refreshStatusBadge() {
    try {
      const resp = await fetch("/api/status");
      const data = await resp.json();
      if (data.connected) {
        statusPill.className = "status-pill connected";
        statusText.textContent = `Gateway Connected · ${data.total_tools} tools`;
      } else {
        statusPill.className = "status-pill disconnected";
        statusText.textContent = "Gateway Offline (start-gateway.cmd)";
      }
    } catch (_err) {
      statusPill.className = "status-pill disconnected";
      statusText.textContent = "Gateway Offline";
    }
  }

  function buildBootstrapCard(bootData) {
    const row = document.createElement("div");
    row.className = "msg-row assistant";
    row.dataset.bootstrapCard = "true";

    const card = document.createElement("div");
    card.className = "msg-card";

    const header = document.createElement("div");
    header.className = "msg-header";

    const meta = document.createElement("div");
    meta.className = "msg-meta";

    const roleTag = document.createElement("span");
    roleTag.className = "role-tag";
    roleTag.textContent = "Turn-1 MCP Bridge Instructions";

    const countBadge = document.createElement("span");
    countBadge.className = bootData.connected ? "msg-badge ok" : "msg-badge err";
    countBadge.textContent = bootData.connected
      ? `${bootData.tool_count} tools · ${bootData.mode}`
      : "Gateway Disconnected";

    meta.appendChild(roleTag);
    meta.appendChild(countBadge);

    const controls = document.createElement("div");
    controls.className = "msg-controls";

    const modeSelect = document.createElement("select");
    modeSelect.className = "mode-select";
    modeSelect.title = "Choose Compact Index (recommended) or Full JSON Schemas";
    for (const optDef of [
      { val: "compact", text: "Compact Index" },
      { val: "full", text: "Full Schemas" },
    ]) {
      const opt = document.createElement("option");
      opt.value = optDef.val;
      opt.textContent = optDef.text;
      if (optDef.val === bootData.mode) opt.selected = true;
      modeSelect.appendChild(opt);
    }

    const promptInput = document.createElement("input");
    promptInput.type = "text";
    promptInput.placeholder = "Optional: type Turn-1 prompt here to prepend above --- on Copy";
    promptInput.style.cssText =
      "width:100%;margin-bottom:8px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px;background:#f8fafc;color:#0f172a;";

    const computeCopyPayload = () => {
      const userFirst = promptInput.value.trim();
      return userFirst
        ? `${userFirst}\n\n${bootData.instructions_text}`
        : bootData.instructions_text;
    };

    controls.appendChild(modeSelect);
    controls.appendChild(createCopyPillButton(computeCopyPayload));

    header.appendChild(meta);
    header.appendChild(controls);

    const note = document.createElement("p");
    note.className = "msg-note";
    note.textContent =
      "Step 1: Copy this Turn-1 specification (with or without an optional prompt above) and send it in Gemini Enterprise. Step 2: Paste Gemini's raw tool-call reply below.";

    const pre = document.createElement("pre");
    pre.className = "payload-box compact-preview";
    pre.textContent = bootData.instructions_text;

    modeSelect.addEventListener("change", async () => {
      bootstrapMode = modeSelect.value;
      const fresh = await fetch(`/api/bootstrap?mode=${encodeURIComponent(bootstrapMode)}`).then((r) => r.json());
      if (fresh.violation_recovery_text) cachedViolationPrompt = fresh.violation_recovery_text;
      const replacement = buildBootstrapCard(fresh);
      row.replaceWith(replacement);
    });

    card.appendChild(header);
    card.appendChild(note);
    card.appendChild(promptInput);
    card.appendChild(pre);
    row.appendChild(card);
    return row;
  }

  function appendUserBubble(rawText) {
    const row = document.createElement("div");
    row.className = "msg-row user";

    const card = document.createElement("div");
    card.className = "msg-card";

    const header = document.createElement("div");
    header.className = "msg-header";

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const role = document.createElement("span");
    role.className = "role-tag";
    role.textContent = "Pasted from Gemini Enterprise";
    meta.appendChild(role);

    header.appendChild(meta);
    header.appendChild(createCopyPillButton(() => rawText));

    const pre = document.createElement("pre");
    pre.className = "payload-box compact-preview";
    pre.textContent = rawText;

    card.appendChild(header);
    card.appendChild(pre);
    row.appendChild(card);
    chatFeed.appendChild(row);
    scrollToBottom();
  }

  function appendAssistantResultBubble(respData) {
    const row = document.createElement("div");
    row.className = "msg-row assistant";

    const card = document.createElement("div");
    card.className = "msg-card";

    const header = document.createElement("div");
    header.className = "msg-header";

    const meta = document.createElement("div");
    meta.className = "msg-meta";

    const role = document.createElement("span");
    role.className = "role-tag";

    if (respData.kind === "no_tool_calls") {
      role.textContent = "Turn-1 Prompt Combiner (No Tool Calls Detected)";
      const warnBadge = document.createElement("span");
      warnBadge.className = "msg-badge warn";
      warnBadge.textContent = "No invoke tags found";
      meta.appendChild(role);
      meta.appendChild(warnBadge);

      header.appendChild(meta);
      header.appendChild(createCopyPillButton(() => respData.combined_turn1_text || ""));

      const note = document.createElement("p");
      note.className = "msg-note";
      note.textContent = respData.message;

      const pre = document.createElement("pre");
      pre.className = "payload-box compact-preview";
      pre.textContent = respData.combined_turn1_text || "";

      card.appendChild(header);
      card.appendChild(note);
      card.appendChild(pre);
      row.appendChild(card);
      chatFeed.appendChild(row);
      scrollToBottom();
      return;
    }

    role.textContent = "Gateway Tool Result (Paste into Gemini Enterprise)";
    const statusBadge = document.createElement("span");
    statusBadge.className = respData.all_ok ? "msg-badge ok" : "msg-badge err";
    statusBadge.textContent = respData.all_ok
      ? `${respData.call_count} call(s) succeeded`
      : `${respData.call_count} call(s) · error reported`;

    meta.appendChild(role);
    meta.appendChild(statusBadge);

    const controls = document.createElement("div");
    controls.className = "msg-controls";

    const wafLabel = document.createElement("label");
    wafLabel.style.cssText = "display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:#475569;cursor:pointer;";
    const wafCheck = document.createElement("input");
    wafCheck.type = "checkbox";
    wafLabel.appendChild(wafCheck);
    wafLabel.appendChild(document.createTextNode("WAF-safe tokens"));

    const pre = document.createElement("pre");
    pre.className = "payload-box";
    pre.textContent = respData.paste_back_text;

    wafCheck.addEventListener("change", () => {
      pre.textContent = wafCheck.checked
        ? respData.waf_safe_paste_back_text
        : respData.paste_back_text;
    });

    const getActiveResultText = () =>
      wafCheck.checked ? respData.waf_safe_paste_back_text : respData.paste_back_text;

    controls.appendChild(wafLabel);
    controls.appendChild(createCopyPillButton(getActiveResultText));

    header.appendChild(meta);
    header.appendChild(controls);

    const pillsWrap = document.createElement("div");
    pillsWrap.className = "call-pills";
    for (const c of respData.calls || []) {
      const det = document.createElement("details");
      det.className = "call-detail";
      const sum = document.createElement("summary");
      const icon = c.is_error ? "✗" : "✓";
      sum.textContent = `${icon} ${c.name} (call_id="${c.call_id}") · ${c.duration_ms} ms`;
      const argPre = document.createElement("pre");
      argPre.textContent = "Arguments:\n" + JSON.stringify(c.arguments, null, 2);
      det.appendChild(sum);
      det.appendChild(argPre);
      pillsWrap.appendChild(det);
    }

    const footer = document.createElement("div");
    footer.className = "msg-footer";
    footer.appendChild(createCopyPillButton(getActiveResultText));

    card.appendChild(header);
    card.appendChild(pillsWrap);
    card.appendChild(pre);
    card.appendChild(footer);
    row.appendChild(card);
    chatFeed.appendChild(row);
    scrollToBottom();
  }

  function formatClock(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => (n < 10 ? `0${n}` : String(n));
    return hrs > 0 ? `${hrs}h ${pad(mins)}m ${pad(secs)}s` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(2)} MB`;
  }

  function appendPendingBubble() {
    const row = document.createElement("div");
    row.className = "msg-row assistant";
    const card = document.createElement("div");
    card.className = "msg-card";

    const top = document.createElement("div");
    top.className = "pending-job-header";

    const statusLbl = document.createElement("span");
    statusLbl.className = "pending-job-title";
    statusLbl.textContent = "Executing tool call(s) on Local MCP Gateway · 00:00";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cancel-job-btn";
    cancelBtn.style.display = "none";
    cancelBtn.textContent = "Cancel (Terminate Process)";

    top.appendChild(statusLbl);
    top.appendChild(cancelBtn);

    const latestBox = document.createElement("div");
    latestBox.className = "pending-job-latest";
    latestBox.style.display = "none";
    latestBox.textContent = "Waiting for command output…";

    card.appendChild(top);
    card.appendChild(latestBox);
    row.appendChild(card);
    chatFeed.appendChild(row);
    scrollToBottom();

    const startedMs = Date.now();
    let activePid = null;
    let totalBytes = 0;
    let isLongJob = false;
    let cancelling = false;

    const updateTitle = () => {
      if (cancelling) return;
      const sec = (Date.now() - startedMs) / 1000;
      if (isLongJob) {
        const pidStr = activePid ? ` (PID ${activePid})` : "";
        const byteStr = totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : "";
        statusLbl.textContent = `Running until complete${pidStr} · ${formatClock(sec)}${byteStr}`;
      } else {
        statusLbl.textContent = `Executing tool call(s) on Local MCP Gateway · ${formatClock(sec)}`;
      }
    };

    cancelBtn.addEventListener("click", async () => {
      if (cancelling) return;
      cancelling = true;
      cancelBtn.disabled = true;
      cancelBtn.textContent = "Terminating…";
      statusLbl.textContent = activePid
        ? `Terminating process tree (PID ${activePid})…`
        : "Cancelling command…";
      try {
        await fetch("/api/cancel-job", { method: "POST" });
      } catch (_e) {
        // Ignore network hiccup; backend poll will clean up
      }
    });

    const clockTimer = setInterval(updateTitle, 1000);
    const pollTimer = setInterval(async () => {
      try {
        const r = await fetch("/api/active-job");
        const j = await r.json();
        if (j && j.running) {
          isLongJob = true;
          activePid = j.pid || activePid;
          totalBytes = j.total_bytes || 0;
          cancelBtn.style.display = "inline-flex";
          latestBox.style.display = "block";
          if (j.latest_line) {
            latestBox.textContent = `Latest: ${j.latest_line}`;
            latestBox.title = j.latest_line;
          }
          updateTitle();
        }
      } catch (_err) {
        // Ignore transient poll errors
      }
    }, 1500);

    return {
      remove() {
        clearInterval(clockTimer);
        clearInterval(pollTimer);
        row.remove();
      },
    };
  }

  async function initChat() {
    chatFeed.replaceChildren();
    await refreshStatusBadge();
    try {
      const resp = await fetch(`/api/bootstrap?mode=${encodeURIComponent(bootstrapMode)}`);
      const boot = await resp.json();
      if (boot.violation_recovery_text) cachedViolationPrompt = boot.violation_recovery_text;
      chatFeed.appendChild(buildBootstrapCard(boot));
    } catch (err) {
      chatFeed.appendChild(
        buildBootstrapCard({
          connected: false,
          mode: bootstrapMode,
          tool_count: 0,
          instructions_text: `Failed to reach MCP-Recovery backend: ${err}`,
        })
      );
    }
  }

  async function handleSend() {
    const raw = composerInput.value;
    if (!raw.trim()) return;
    composerInput.value = "";
    sendBtn.disabled = true;

    appendUserBubble(raw);
    const pendingRow = appendPendingBubble();

    try {
      const resp = await fetch("/api/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw_text: raw }),
      });
      const data = await resp.json();
      pendingRow.remove();
      appendAssistantResultBubble(data);
    } catch (err) {
      pendingRow.remove();
      appendAssistantResultBubble({
        kind: "executed",
        all_ok: false,
        call_count: 0,
        calls: [],
        paste_back_text: `Request to /api/process failed: ${err}`,
        waf_safe_paste_back_text: `Request to /api/process failed: ${err}`,
      });
    } finally {
      sendBtn.disabled = false;
      composerInput.focus();
    }
  }

  sendBtn.addEventListener("click", handleSend);
  composerInput.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      ev.preventDefault();
      handleSend();
    }
  });

  refreshBtn.addEventListener("click", async () => {
    await refreshStatusBadge();
    const existingBoot = chatFeed.querySelector('[data-bootstrap-card="true"]');
    const resp = await fetch(`/api/bootstrap?mode=${encodeURIComponent(bootstrapMode)}`);
    const boot = await resp.json();
    if (boot.violation_recovery_text) cachedViolationPrompt = boot.violation_recovery_text;
    const freshCard = buildBootstrapCard(boot);
    if (existingBoot) existingBoot.replaceWith(freshCard);
    else chatFeed.prepend(freshCard);
  });

  resetBtn.addEventListener("click", () => {
    initChat();
  });

  filterRecBtn.addEventListener("click", () => {
    const text =
      cachedViolationPrompt ||
      "[Filter-Recovery Notice] Your previous reply triggered a false-positive security filter due to raw HTML/DOM/XML tokens. Please re-read or emit using sanitized tokens (replace angle brackets or neutralize DOM keywords).";
    const row = document.createElement("div");
    row.className = "msg-row assistant";
    const card = document.createElement("div");
    card.className = "msg-card";
    const header = document.createElement("div");
    header.className = "msg-header";
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const role = document.createElement("span");
    role.className = "role-tag";
    role.textContent = "Security Filter Recovery Prompt";
    meta.appendChild(role);
    header.appendChild(meta);
    header.appendChild(createCopyPillButton(() => text));
    const pre = document.createElement("pre");
    pre.className = "payload-box compact-preview";
    pre.textContent = text;
    card.appendChild(header);
    card.appendChild(pre);
    row.appendChild(card);
    chatFeed.appendChild(row);
    scrollToBottom();
  });

  initChat();
})();
