(() => {
  const FLAG = '__geFastStreamPatched_v5';
  if (window[FLAG]) return;
  window[FLAG] = true;
  window.__geFastStreamPatched_v4 = true;

  const PILL_STYLE_ID = 'ge-stream-buffer-pill-style';
  const PILL_CSS = `
    .ge-stream-buffer-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin: 6px 0;
      padding: 6px 12px;
      border-radius: 999px;
      font-family: 'Google Sans', Roboto, system-ui, -apple-system, sans-serif;
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1.3;
      color: inherit;
      opacity: 0.88;
      background: rgba(128, 134, 139, 0.12);
      border: 1px solid rgba(128, 134, 139, 0.24);
      user-select: none;
      pointer-events: none;
    }
    .ge-stream-buffer-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #1a73e8;
      flex-shrink: 0;
      animation: ge-stream-pulse 1s ease-in-out infinite;
    }
    @keyframes ge-stream-pulse {
      0%, 100% { opacity: 0.35; transform: scale(0.88); }
      50% { opacity: 1; transform: scale(1.12); }
    }
  `;

  const activeBufferedStreamers = new Set();
  const throttledConversations = new Set();
  let safetyWatchTimer = null;
  let cachedSearchBar = null;

  const isThoughtStreamer = el => {
    if (!el) return false;
    if (el.thoughtsDensity || el.hasAttribute?.('thoughts-density')) return true;
    let cur = el;
    while (cur) {
      if (cur.localName === 'ucs-agent-thoughts' || cur.localName === 'ucs-agent-thoughts-header') {
        return true;
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = cur.getRootNode?.();
        cur = root && root.host ? root.host : null;
      }
    }
    return false;
  };

  const flushBufferedStreamerValue = (el, origValueSet, forceNonPartial = false) => {
    const buffered = el.__geBufferedVal;
    el.__geBufferedVal = undefined;
    el.__gePendingConnectFlush = false;
    removeBufferPill(el);
    if (buffered !== undefined && typeof origValueSet === 'function') {
      const nextVal =
        forceNonPartial && buffered && (buffered.isPartial || buffered.forceStreaming)
          ? { ...buffered, isPartial: false, forceStreaming: false }
          : buffered;
      origValueSet.call(el, nextVal);
    }
  };

  const measureBufferedChars = val => {
    if (!val) return 0;
    if (typeof val.text === 'string' && val.text.length > 0) {
      return val.text.length;
    }
    if (Array.isArray(val.segments)) {
      let total = 0;
      for (let i = 0; i < val.segments.length; i++) {
        const seg = val.segments.at(i);
        if (seg && typeof seg.text === 'string') {
          total += seg.text.length;
        }
      }
      return total;
    }
    return 0;
  };

  const formatSize = bytes => {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  };

  const updateBufferPill = (el, val, force = false) => {
    const sr = el.shadowRoot;
    if (!sr) return;

    const now = performance.now();
    if (!force && el.__gePillEl && now - (el.__geLastPillUpdate || 0) < 150) {
      return;
    }
    el.__geLastPillUpdate = now;

    if (!sr.getElementById?.(PILL_STYLE_ID) && !sr.querySelector(`style[data-id="${PILL_STYLE_ID}"]`)) {
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-id', PILL_STYLE_ID);
      styleEl.textContent = PILL_CSS;
      sr.appendChild(styleEl);
    }

    let pill = el.__gePillEl;
    if (!pill || !pill.isConnected) {
      pill = document.createElement('div');
      pill.className = 'ge-stream-buffer-pill';
      const dot = document.createElement('span');
      dot.className = 'ge-stream-buffer-dot';
      const label = document.createElement('span');
      label.className = 'ge-stream-buffer-label';
      pill.appendChild(dot);
      pill.appendChild(label);
      sr.appendChild(pill);
      el.__gePillEl = pill;
      el.__gePillLabel = label;
    }

    const byteEstimate = measureBufferedChars(val);
    const nextText = `Receiving response \u00b7 ${formatSize(byteEstimate)}\u2026`;
    if (el.__gePillLabel && el.__gePillLabel.textContent !== nextText) {
      el.__gePillLabel.textContent = nextText;
    }
  };

  const removeBufferPill = el => {
    if (el.__gePillEl) {
      try {
        el.__gePillEl.remove();
      } catch {
        // ignore
      }
      el.__gePillEl = null;
      el.__gePillLabel = null;
    }
    el.__geLastPillUpdate = 0;
    activeBufferedStreamers.delete(el);
  };

  const shouldSkipSearchBarWalk = el => {
    const tag = el?.localName || '';
    return (
      !tag ||
      tag === 'ucs-conversation' ||
      tag === 'ucs-summary' ||
      tag === 'ucs-fast-markdown' ||
      tag === 'ucs-agent-thoughts' ||
      tag === 'svg' ||
      tag.startsWith('md-')
    );
  };

  const findSearchBarDeep = (root, depth = 0) => {
    if (!root || depth > 10) return null;
    const direct = root.querySelector?.('ucs-search-bar');
    if (direct) return direct;
    const all = root.querySelectorAll?.('*');
    if (!all) return null;
    for (let i = 0; i < all.length; i++) {
      const child = typeof all.item === 'function' ? all.item(i) : all[i];
      if (child && child.shadowRoot && !shouldSkipSearchBarWalk(child)) {
        const hit = findSearchBarDeep(child.shadowRoot, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };

  const isHostStopVisible = () => {
    if (!cachedSearchBar || !cachedSearchBar.isConnected) {
      cachedSearchBar = findSearchBarDeep(document);
    }
    const sr = cachedSearchBar?.shadowRoot;
    if (sr) {
      const btn = sr.querySelector('button[aria-label="Stop"], [data-aria-label="Stop"]');
      if (btn && btn.getClientRects().length > 0) return true;
    }
    return Boolean(window.mcpAdapter?.isGenerating?.());
  };

  const ensureSafetyWatcher = origValueSet => {
    if (safetyWatchTimer !== null) return;
    safetyWatchTimer = window.setInterval(() => {
      if (activeBufferedStreamers.size === 0) {
        clearInterval(safetyWatchTimer);
        safetyWatchTimer = null;
        return;
      }
      const stopVisible = isHostStopVisible();
      const convThrottlePending = throttledConversations.size > 0;
      for (const el of Array.from(activeBufferedStreamers)) {
        if (!el.isConnected) {
          el.__geBufferedVal = undefined;
          el.__gePendingConnectFlush = false;
          removeBufferPill(el);
          continue;
        }
        const buffered = el.__geBufferedVal;
        const stillPartial = Boolean(buffered && (buffered.isPartial || buffered.forceStreaming));
        if (!stillPartial) {
          flushBufferedStreamerValue(el, origValueSet, false);
          continue;
        }
        updateBufferPill(el, buffered, true);
        if (stopVisible || convThrottlePending) {
          el.__geNoStopTicks = 0;
        } else if (Date.now() - (el.__geBufferStartedAt || 0) > 1200) {
          el.__geNoStopTicks = (el.__geNoStopTicks || 0) + 1;
          // User clicked Stop or stream aborted without flipping isPartial -> flush as completed
          // so ucs-text-streamer hits its native single-pass completion path and notifies ucs-summary!
          if (el.__geNoStopTicks >= 4) {
            el.__geStreamForceFlush = true;
            flushBufferedStreamerValue(el, origValueSet, true);
          }
        }
      }
    }, 250);
  };

  // Closure-rename-proof stream buffering: gate at the public `value` / `thoughtsDensity` Lit
  // property boundary instead of touching minified typewriter internals (Da / AL->CL / FC->NC).
  // Holding back partial chunks from `origValueSet` keeps ucs-text-streamer out of typewriter
  // mode completely during streaming, and passing the final `isPartial: false` value once at
  // completion executes Google's native instant-completion path (rendering full Markdown in one
  // pass AND firing the completion event that unlocks <ucs-summary>'s bottom action bar/options).
  const patchTextStreamer = ctor => {
    if (!ctor || !ctor.prototype || ctor.prototype.__geFastStreamPatchedV3) return;
    const proto = ctor.prototype;
    proto.__geFastStreamPatchedV3 = true;
    proto.__geFastStreamPatchedV2 = true;

    const origValueDesc = Object.getOwnPropertyDescriptor(proto, 'value');
    const origValueGet = origValueDesc?.get;
    const origValueSet = origValueDesc?.set;

    if (origValueDesc && origValueDesc.configurable && origValueGet && origValueSet) {
      Object.defineProperty(proto, 'value', {
        configurable: true,
        enumerable: origValueDesc.enumerable,
        get() {
          return origValueGet.call(this);
        },
        set(val) {
          if (!val) {
            this.__geLastValId = '';
            this.__geStreamForceFlush = false;
            this.__geNoStopTicks = 0;
            this.__geBufferStartedAt = 0;
            this.__geBufferedVal = undefined;
            this.__gePendingConnectFlush = false;
            removeBufferPill(this);
            origValueSet.call(this, val);
            return;
          }

          const nextId = val.id ?? '';
          const isStreamingChunk = Boolean(val.isPartial || val.forceStreaming);
          if (nextId !== this.__geLastValId) {
            this.__geLastValId = nextId;
            this.__geStreamForceFlush = false;
            this.__geNoStopTicks = 0;
            this.__geBufferStartedAt = 0;
          } else if (!isStreamingChunk) {
            this.__geStreamForceFlush = false;
          }

          if (isThoughtStreamer(this)) {
            this.__geBufferedVal = undefined;
            this.__gePendingConnectFlush = false;
            removeBufferPill(this);
            origValueSet.call(this, val);
            return;
          }

          if (isStreamingChunk && !this.__geStreamForceFlush) {
            this.__geBufferedVal = val;
            if (!this.__geBufferStartedAt) {
              this.__geBufferStartedAt = Date.now();
              this.__geNoStopTicks = 0;
            }
            if (!this.isConnected) {
              // Wait until connectedCallback so sibling bindings (.thoughtsDensity) & host ancestors are attached
              this.__gePendingConnectFlush = true;
              return;
            }
            activeBufferedStreamers.add(this);
            updateBufferPill(this, val, false);
            ensureSafetyWatcher(origValueSet);
            return;
          }

          this.__geBufferedVal = undefined;
          this.__gePendingConnectFlush = false;
          removeBufferPill(this);
          const finalVal =
            this.__geStreamForceFlush && isStreamingChunk
              ? { ...val, isPartial: false, forceStreaming: false }
              : val;
          origValueSet.call(this, finalVal);
        },
      });
    }

    const tdDesc = Object.getOwnPropertyDescriptor(proto, 'thoughtsDensity');
    if (tdDesc && tdDesc.configurable && typeof tdDesc.set === 'function') {
      Object.defineProperty(proto, 'thoughtsDensity', {
        configurable: true,
        enumerable: tdDesc.enumerable,
        get: tdDesc.get,
        set(val) {
          tdDesc.set.call(this, val);
          if (val && this.__geBufferedVal !== undefined) {
            flushBufferedStreamerValue(this, origValueSet, false);
          }
        },
      });
    }

    const origConnected = proto.connectedCallback;
    if (typeof origConnected === 'function') {
      proto.connectedCallback = function (...args) {
        if (this.__geBufferedVal !== undefined && isThoughtStreamer(this)) {
          const pending = this.__geBufferedVal;
          this.__geBufferedVal = undefined;
          this.__gePendingConnectFlush = false;
          removeBufferPill(this);
          if (origValueSet) {
            origValueSet.call(this, pending);
          }
        }
        const res = origConnected.apply(this, args);
        if (this.__geBufferedVal !== undefined && !isThoughtStreamer(this)) {
          this.__gePendingConnectFlush = false;
          activeBufferedStreamers.add(this);
          updateBufferPill(this, this.__geBufferedVal, true);
          ensureSafetyWatcher(origValueSet);
        }
        return res;
      };
    }

    const origDisconnected = proto.disconnectedCallback;
    if (typeof origDisconnected === 'function') {
      proto.disconnectedCallback = function (...args) {
        removeBufferPill(this);
        return origDisconnected.apply(this, args);
      };
    }

    const origRender = proto.render;
    if (typeof origRender === 'function') {
      proto.render = function (...args) {
        const out = origRender.apply(this, args);
        if (this.__geBufferedVal !== undefined && !isThoughtStreamer(this)) {
          updateBufferPill(this, this.__geBufferedVal, false);
        }
        return out;
      };
    }
  };

  const LEGACY_CONV_STYLE_ID = 'ge-conv-perf-style';
  const CONV_STREAM_THROTTLE_MS = 180;

  const removeLegacyConvPerfStyles = el => {
    const legacy = el?.shadowRoot?.querySelector?.(`style[data-id="${LEGACY_CONV_STYLE_ID}"]`);
    if (legacy) {
      try {
        legacy.remove();
      } catch {
        // ignore
      }
    }
  };

  // Discover Closure-minified ReactiveElement.shouldUpdate (e.g. 'Gla') by inspecting performUpdate ('nM')
  const findShouldUpdateMethodName = proto => {
    if (!proto) return null;
    if (typeof proto.shouldUpdate === 'function') return 'shouldUpdate';
    let cur = proto;
    for (let depth = 0; depth < 8 && cur && cur !== HTMLElement.prototype; depth++) {
      const names = Object.getOwnPropertyNames(cur);
      for (let i = 0; i < names.length; i++) {
        const key = names[i];
        if (key === 'constructor') continue;
        const desc = Object.getOwnPropertyDescriptor(cur, key);
        if (!desc || typeof desc.value !== 'function') continue;
        try {
          const src = Function.prototype.toString.call(desc.value);
          // Matches Closure Lit performUpdate: (a=this.Gla(b))?(this.Mb(b),...,this.update(b)):this.PHa()
          const match = src.match(/this\.([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+\)\)\s*\?\s*\(this\.[A-Za-z0-9_$]+\(/);
          const candidateKey = match ? match.at(1) : null;
          if (candidateKey && typeof proto[candidateKey] === 'function') {
            return candidateKey;
          }
        } catch {
          // ignore
        }
      }
      cur = Object.getPrototypeOf(cur);
    }
    if (typeof proto.Gla === 'function') return 'Gla';
    return null;
  };

  // Parent-rebound properties passed by ucs-conversation's gjf() template on every render
  const SUMMARY_PARENT_REBIND_KEYS = new Set([
    'answer',
    'reply',
    'parentQuery',
    'attachments',
    'actions',
    'artifact',
    'artifacts',
    'artifactQueryConfig',
    'conversationAgentsSpec',
    'conversationToolsSpec',
    'feedbackReasons',
    'positiveFeedbackReasons',
    'hasConnectorNudge',
    'io',
  ]);

  const computeCompletedSummarySig = inst => {
    const ans = inst?.answer;
    if (!ans) return '';
    const segLen = Array.isArray(ans.segments) ? ans.segments.length : 0;
    const charLen = measureBufferedChars(ans);
    const authLen = Array.isArray(ans.requiredAuthorizations) ? ans.requiredAuthorizations.length : 0;
    const attLen = Array.isArray(inst.attachments) ? inst.attachments.length : 0;
    const actLen = Array.isArray(inst.actions) ? inst.actions.length : 0;
    return (
      `${inst.currentTurnId ?? ''}|${inst.turnIndex ?? -1}|${inst.questionIndex ?? -1}|` +
      `${ans.name ?? ''}|${ans.requestId ?? ''}|${ans.state ?? ''}|${ans.hasError ? 1 : 0}|` +
      `${segLen}|${charLen}|${authLen}|${attLen}|${actLen}|` +
      `${inst.isDarkMode ? 1 : 0}|${inst.isCompactDensity ? 1 : 0}|${inst.isCanvasMode ? 1 : 0}|` +
      `${inst.hideThoughts ? 1 : 0}|${inst.expandedFinalThoughts ? 1 : 0}|${inst.expandedCitationId ?? ''}|` +
      `${inst.expandInlineCitations ? 1 : 0}|${inst.collapseAnswerMode ?? ''}|` +
      `${inst.deletable ? 1 : 0}|${inst.isEmailSent ? 1 : 0}`
    );
  };

  const patchSummary = ctor => {
    if (!ctor || !ctor.prototype || ctor.prototype.__geSummaryPerfPatchedV1) return;
    const proto = ctor.prototype;
    proto.__geSummaryPerfPatchedV1 = true;

    const shouldUpdateKey = findShouldUpdateMethodName(proto);
    if (!shouldUpdateKey || typeof proto[shouldUpdateKey] !== 'function') return;

    const origShouldUpdate = proto[shouldUpdateKey];
    proto[shouldUpdateKey] = function (changedProps, ...rest) {
      const ans = this.answer;
      const sr = this.shadowRoot;
      const hasRenderedDom = Boolean(sr && sr.childElementCount > 0);
      const inLastTurn = Boolean(this.closest?.('.turn')?.classList.contains('last'));
      const hasGeneratingUi = Boolean(
        sr?.querySelector?.('.status-icon.generating, .working-on-it-footer, ucs-search-skeleton-loader'),
      );
      const isCompletedHistorical =
        hasRenderedDom &&
        !inLastTurn &&
        !hasGeneratingUi &&
        this.isLastMessage === false &&
        this.isLatestReply !== true &&
        this.isLastReply !== true &&
        this.isLastVisibleTurn !== true &&
        this.loading === false &&
        !this.forceStreaming &&
        Boolean(ans) &&
        ans.isPartial === false &&
        ans.state !== 'STREAMING';

      const sig = isCompletedHistorical ? computeCompletedSummarySig(this) : '';

      if (
        isCompletedHistorical &&
        sig &&
        this.__geSealedSummarySig === sig &&
        changedProps &&
        typeof changedProps.keys === 'function'
      ) {
        let onlyParentRebinds = true;
        for (const k of changedProps.keys()) {
          if (!SUMMARY_PARENT_REBIND_KEYS.has(k)) {
            onlyParentRebinds = false;
            break;
          }
        }
        if (onlyParentRebinds) {
          return false;
        }
      }

      const allow = origShouldUpdate.call(this, changedProps, ...rest);
      if (allow) {
        this.__geSealedSummarySig = isCompletedHistorical ? sig : '';
      }
      return allow;
    };
  };

  const isSameCompletedHistoricalTurn = (prev, next) => {
    if (!prev || !next) return false;
    if (prev === next) return true;
    if (prev.reply?.answer?.isPartial === true || next.reply?.answer?.isPartial === true) return false;
    if (prev.isPartial === true || next.isPartial === true) return false;
    if ((prev.turnPairId ?? '') !== (next.turnPairId ?? '')) return false;
    if (prev.editing !== next.editing || prev.isCollapsed !== next.isCollapsed) {
      return false;
    }
    if ((prev.query?.text ?? '') !== (next.query?.text ?? '')) return false;
    const prevAns = prev.reply?.answer;
    const nextAns = next.reply?.answer;
    if ((prevAns?.name ?? '') !== (nextAns?.name ?? '')) return false;
    if ((prevAns?.requestId ?? '') !== (nextAns?.requestId ?? '')) return false;
    if ((prevAns?.state ?? '') !== (nextAns?.state ?? '')) return false;
    if (prevAns?.state === 'STREAMING' || nextAns?.state === 'STREAMING') return false;
    const prevSegs = Array.isArray(prevAns?.segments) ? prevAns.segments.length : 0;
    const nextSegs = Array.isArray(nextAns?.segments) ? nextAns.segments.length : 0;
    if (prevSegs !== nextSegs) return false;
    return measureBufferedChars(prevAns) === measureBufferedChars(nextAns);
  };

  const getConvSessionKey = (inst, convVal) =>
    String(convVal?.session ?? inst?.conversation?.session ?? inst?.session ?? '');

  const isConvValueStreaming = convVal => {
    const msgs = convVal?.messages;
    if (Array.isArray(msgs) && msgs.length > 0) {
      const last = msgs.at(-1);
      if (last?.type === 'reply') {
        return Boolean(last.answer?.isPartial === true || last.answer?.state === 'STREAMING');
      }
      return false;
    }
    const turns = convVal?.turns;
    if (Array.isArray(turns) && turns.length > 0) {
      return Boolean(turns.at(-1)?.reply?.answer?.isPartial === true);
    }
    return false;
  };

  const stabilizeHistoricalTurns = inst => {
    const turns = inst?.turns;
    if (!Array.isArray(turns)) return;
    const sessionKey = getConvSessionKey(inst, inst?.conversation);
    const prevTurns = inst.__geStableSession === sessionKey ? inst.__geStableTurns : null;
    if (Array.isArray(prevTurns) && turns.length > 1 && inst.__geLastStabilizedRef !== turns) {
      const historicalLimit = turns.length - 1;
      for (let i = 0; i < historicalLimit; i++) {
        const prev = i < prevTurns.length ? prevTurns[i] : undefined;
        const next = turns[i];
        if (prev && isSameCompletedHistoricalTurn(prev, next)) {
          turns[i] = prev;
        }
      }
    }
    inst.__geLastStabilizedRef = turns;
    inst.__geStableTurns = turns.slice();
    inst.__geStableSession = sessionKey;
  };

  const findWillUpdateMethodName = proto => {
    if (typeof proto.Mb === 'function') {
      try {
        const src = Function.prototype.toString.call(proto.Mb);
        if (src.includes('conversation') && src.includes('turns')) return 'Mb';
      } catch {
        // ignore
      }
    }
    const names = Object.getOwnPropertyNames(proto);
    for (let i = 0; i < names.length; i++) {
      const key = names[i];
      if (key === 'constructor' || key === 'render') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const src = Function.prototype.toString.call(desc.value);
        if (src.includes('"conversation"') && src.includes('.turns')) {
          return key;
        }
      } catch {
        // ignore
      }
    }
    return null;
  };

  const patchConversation = ctor => {
    if (!ctor || !ctor.prototype || ctor.prototype.__geConvPerfPatchedV2) return;
    const proto = ctor.prototype;
    proto.__geConvPerfPatchedV2 = true;
    proto.__geConvPerfPatchedV1 = true;

    // 1. Suppress duplicate empty-changedProps observable updates while a stream-throttle timer is pending
    const shouldUpdateKey = findShouldUpdateMethodName(proto);
    if (shouldUpdateKey && typeof proto[shouldUpdateKey] === 'function') {
      const origConvShouldUpdate = proto[shouldUpdateKey];
      proto[shouldUpdateKey] = function (changedProps, ...rest) {
        if (
          this.__geConvThrottleTimer &&
          changedProps &&
          typeof changedProps.size === 'number' &&
          changedProps.size === 0
        ) {
          this.__geDroppedEmptyUpdate = true;
          return false;
        }
        return origConvShouldUpdate.call(this, changedProps, ...rest);
      };
    }

    // 2. Stabilize completed historical turn references inside willUpdate (Mb) & track update cost
    const willUpdateKey = findWillUpdateMethodName(proto);
    if (willUpdateKey && typeof proto[willUpdateKey] === 'function') {
      const origWillUpdate = proto[willUpdateKey];
      proto[willUpdateKey] = function (changedProps, ...rest) {
        const t0 = performance.now();
        const res = origWillUpdate.call(this, changedProps, ...rest);
        if (changedProps && typeof changedProps.has === 'function' && changedProps.has('conversation')) {
          stabilizeHistoricalTurns(this);
        }
        this.__geLastWillUpdateMs = performance.now() - t0;
        return res;
      };
    }

    // 3. Stabilize turns, clean legacy containment styles, and record render duration for adaptive throttling
    const origConvRender = proto.render;
    if (typeof origConvRender === 'function') {
      proto.render = function (...args) {
        const t0 = performance.now();
        stabilizeHistoricalTurns(this);
        removeLegacyConvPerfStyles(this);
        try {
          return origConvRender.apply(this, args);
        } finally {
          const totalApplyMs = (this.__geLastWillUpdateMs || 0) + (performance.now() - t0);
          this.__geLastApplyCostMs = totalApplyMs;
        }
      };
    }

    // 4. Adaptive throttle (~180ms..600ms) on SSE conversation updates ONLY after first partial packet is mounted
    const convDesc = Object.getOwnPropertyDescriptor(proto, 'conversation');
    if (convDesc && convDesc.configurable && typeof convDesc.get === 'function' && typeof convDesc.set === 'function') {
      const origConvGet = convDesc.get;
      const origConvSet = convDesc.set;

      Object.defineProperty(proto, 'conversation', {
        configurable: true,
        enumerable: convDesc.enumerable,
        get() {
          return origConvGet.call(this);
        },
        set(val) {
          const clearThrottleState = () => {
            if (this.__geConvThrottleTimer) {
              clearTimeout(this.__geConvThrottleTimer);
              this.__geConvThrottleTimer = null;
            }
            throttledConversations.delete(this);
            this.__gePendingConv = undefined;
          };

          const applyConvValue = nextVal => {
            const prevVal = origConvGet.call(this);
            const hadDroppedEmpty = Boolean(this.__geDroppedEmptyUpdate);
            this.__geDroppedEmptyUpdate = false;
            this.__geLastConvApplyAt = performance.now();
            origConvSet.call(this, nextVal);
            if (hadDroppedEmpty || (nextVal && Object.is(prevVal, nextVal))) {
              this.requestUpdate?.();
            }
          };

          const sessionKey = getConvSessionKey(this, val);
          if (this.__geThrottleSession !== sessionKey) {
            clearThrottleState();
            this.__geThrottleSession = sessionKey;
            applyConvValue(val);
            return;
          }

          const incomingPartial = isConvValueStreaming(val);
          const currentPartial =
            isConvValueStreaming(origConvGet.call(this)) ||
            Boolean(
              Array.isArray(this.turns) &&
                this.turns.length > 0 &&
                (this.turns.at(-1)?.reply?.answer?.isPartial === true ||
                  this.turns.at(-1)?.reply?.answer?.state === 'STREAMING'),
            );

          // Apply immediately on: null/clear, Submit (query message), first partial reply packet, or stream completion!
          if (!val || !incomingPartial || !currentPartial) {
            clearThrottleState();
            applyConvValue(val);
            return;
          }

          const adaptiveInterval = Math.max(
            CONV_STREAM_THROTTLE_MS,
            Math.min(600, Math.round((this.__geLastApplyCostMs || 0) * 2.5)),
          );
          const now = performance.now();
          const elapsed = now - (this.__geLastConvApplyAt || 0);
          if (elapsed >= adaptiveInterval && !this.__geConvThrottleTimer) {
            applyConvValue(val);
            return;
          }

          this.__gePendingConv = val;
          if (!this.__geConvThrottleTimer) {
            throttledConversations.add(this);
            const delay = Math.max(24, adaptiveInterval - elapsed);
            this.__geConvThrottleTimer = window.setTimeout(() => {
              this.__geConvThrottleTimer = null;
              throttledConversations.delete(this);
              const pending = this.__gePendingConv;
              this.__gePendingConv = undefined;
              if (pending !== undefined) {
                applyConvValue(pending);
              } else if (this.__geDroppedEmptyUpdate) {
                this.__geDroppedEmptyUpdate = false;
                this.requestUpdate?.();
              }
            }, delay);
          }
        },
      });
    }
  };

  const installWhenDefined = (tagName, patchFn) => {
    const existing = customElements.get(tagName);
    if (existing) {
      patchFn(existing);
    } else {
      customElements.whenDefined(tagName).then(() => {
        patchFn(customElements.get(tagName));
      });
    }
  };

  installWhenDefined('ucs-text-streamer', patchTextStreamer);
  installWhenDefined('ucs-summary', patchSummary);
  installWhenDefined('ucs-conversation', patchConversation);
})();
