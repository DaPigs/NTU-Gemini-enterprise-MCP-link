import { CONFIG } from '../core/config';
import { debounce } from '../utils/index';
import { renderFunctionCall, renderedFunctionBlocks, processedElements } from '../renderer/index';
import {
  monitorNode,
  streamingObservers,
  updateQueue,
  streamingLastUpdated,
  startProgressiveUpdates,
} from './streamObserver';
import { streamingContentLengths } from '../parser/index';
import {
  preExistingIncompleteBlocks,
  startStalledStreamDetection,
  stopStalledStreamDetection,
} from './stalledStreamHandler';
import { createLogger } from '@extension/shared/lib/logger';

// State for processing and observers
let isProcessing = false;
let isChunking = false;
let rescanAfterChunk = false;
let microtaskScanQueued = false;
let lastPassHadDeferredCall = false;
let monitoringEpoch = 0;
let functionCallObserver: MutationObserver | null = null;
let rootDiscoveryObserver: MutationObserver | null = null;
let updateThrottleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCompletionWatchTimer: ReturnType<typeof setInterval> | null = null;
let quietTicksAfterStop = 0;

const CHUNK_BUDGET_MS = 12;

const yieldToMain = (): Promise<void> => {
  const win = typeof window !== 'undefined' ? (window as any) : undefined;
  if (win?.scheduler && typeof win.scheduler.yield === 'function') {
    return win.scheduler.yield();
  }
  return new Promise(resolve => setTimeout(resolve, 0));
};

const logger = createLogger('MutationObserver');

const isShadowDomSite = (): boolean =>
  typeof window !== 'undefined' && window.location.hostname.includes('vertexaisearch.cloud.google.com');

const shadowRootObservers = new Map<ShadowRoot, MutationObserver>();

const SKIP_SHADOW_HOSTS = new Set([
  'md-ripple',
  'md-focus-ring',
  'md-elevation',
  'md-icon',
  'md-circular-progress',
  'md-linear-progress',
  'ucs-tooltip',
  'svg',
]);

const SKIP_SHADOW_IDS = new Set([
  'mcp-sidebar-shadow-host',
  'ge-tool-log-host',
  'mcp-input-chips-host',
  'mcp-input-chips-overlay',
]);

const querySelectorAllDeep = <T extends Element = HTMLElement>(selector: string): T[] => {
  if (!isShadowDomSite()) {
    return Array.from(document.querySelectorAll<T>(selector));
  }
  const out: T[] = [];
  const seen = new Set<Element>();

  const queryRoot = (root: Document | ShadowRoot) => {
    try {
      const matches = root.querySelectorAll<T>(selector);
      for (let i = 0; i < matches.length; i++) {
        const el = matches[i];
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    } catch {
      // Ignore selector unsupported on root
    }
  };

  if (shadowRootObservers.size > 0) {
    queryRoot(document);
    for (const [sr, obs] of shadowRootObservers) {
      if (!sr.host?.isConnected) {
        obs.disconnect();
        shadowRootObservers.delete(sr);
        continue;
      }
      queryRoot(sr);
    }
    return out;
  }

  const walk = (root: Document | ShadowRoot) => {
    queryRoot(root);
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.shadowRoot && !SKIP_SHADOW_IDS.has(el.id) && !SKIP_SHADOW_HOSTS.has(el.localName)) {
        walk(el.shadowRoot);
      }
    }
  };
  walk(document);
  return out;
};

const querySelectorDeep = <T extends Element = HTMLElement>(selector: string): T | null => {
  if (!isShadowDomSite()) {
    return document.querySelector<T>(selector);
  }
  try {
    const direct = document.querySelector<T>(selector);
    if (direct) return direct;
  } catch {
    // Ignore
  }
  if (shadowRootObservers.size > 0) {
    for (const [sr, obs] of shadowRootObservers) {
      if (!sr.host?.isConnected) {
        obs.disconnect();
        shadowRootObservers.delete(sr);
        continue;
      }
      try {
        const hit = sr.querySelector<T>(selector);
        if (hit) return hit;
      } catch {
        // Ignore
      }
    }
    return null;
  }
  const found = querySelectorAllDeep<T>(selector);
  return found[0] || null;
};


// Extend window type
declare global {
  interface Window {
    _isProcessing?: boolean;
    _updateQueue?: Map<string, HTMLElement>;
    _stalledStreams?: Set<string>;
    _stalledStreamRetryCount?: Map<string, number>;
    _processUpdateQueue?: () => void;
    preExistingIncompleteBlocks?: Set<string>;
  }
}

/**
 * Process queued updates with stabilization for smoothness
 */
export const processUpdateQueue = (): void => {
  const validUpdates = new Map<string, HTMLElement>();
  updateQueue.forEach((node, blockId) => {
    if (node.isConnected) {
      validUpdates.set(blockId, node);
      // Update the last updated timestamp
      streamingLastUpdated.set(blockId, Date.now());
      // If previously marked as stalled, remove that marker
      if (window._stalledStreams && window._stalledStreams.has(blockId)) {
        window._stalledStreams.delete(blockId);
        const stalledIndicator = querySelectorDeep(`.stalled-indicator[data-stalled-for="${blockId}"]`);
        if (stalledIndicator) stalledIndicator.remove();
      }
    } else {
      if (CONFIG.debug) logger.debug(`Node for block ${blockId} removed, skipping update and cleaning up.`);
      const observer = streamingObservers.get(blockId);
      if (observer) {
        observer.disconnect();
        streamingObservers.delete(blockId);
      }
      renderedFunctionBlocks.delete(blockId);
      // Also drop per-segment cards (multi-call blocks render blockId-s1, blockId-s2, …).
      Array.from(renderedFunctionBlocks.keys())
        .filter(k => k.startsWith(`${blockId}-s`))
        .forEach(k => renderedFunctionBlocks.delete(k));
      streamingLastUpdated.delete(blockId);
      if (window._stalledStreams) window._stalledStreams.delete(blockId);
      // Clean up keys starting with blockId- from streamingContentLengths
      Array.from(streamingContentLengths.keys())
        .filter(key => key.startsWith(`${blockId}-`))
        .forEach(key => streamingContentLengths.delete(key));
    }
  });

  if (validUpdates.size === 0) {
    updateQueue.clear();
    if (isProcessing) {
      isProcessing = false;
      window._isProcessing = false;
    }
    return;
  }

  updateQueue.clear();
  validUpdates.forEach((node, blockId) => updateQueue.set(blockId, node));

  if (isProcessing) return;
  isProcessing = true;
  window._isProcessing = true;

  try {
    updateQueue.forEach((node, blockId) => {
      if (CONFIG.debug) logger.debug(`Processing update for block: ${blockId}`);
      renderFunctionCall(node as HTMLPreElement, { current: isProcessing });
    });

    updateQueue.clear();

    const hasLargeStreaming = Array.from(streamingContentLengths.values()).some(
      length => length > CONFIG.largeContentThreshold,
    );

    if (hasLargeStreaming) {
      startProgressiveUpdates();
    }
  } catch (e) {
    logger.error('Error processing update queue:', e);
  } finally {
    isProcessing = false;
    window._isProcessing = false;
  }
};

// Expose shared state to window
if (typeof window !== 'undefined') {
  window._isProcessing = isProcessing;
  window._updateQueue = updateQueue;
  window._stalledStreams = window._stalledStreams || new Set<string>();
  window._stalledStreamRetryCount = window._stalledStreamRetryCount || new Map<string, number>();
  window.preExistingIncompleteBlocks = preExistingIncompleteBlocks;
  window._processUpdateQueue = processUpdateQueue;
}

/**
 * Process all function calls in the document
 */
export const processFunctionCalls = (isInitialScan = false): number => {
  const processedCount = checkForUnprocessedFunctionCalls(isInitialScan);
  return processedCount;
};


/**
 * Lightweight 200ms post-Stop completion watcher for Gemini Enterprise.
 * Only active while the host is actively generating or an incomplete tool-call block was deferred.
 */
// Tracks incomplete tool-like <pre> blocks once Stop is gone so truncated/aborted history blocks
// never re-trigger deferredCall or hold __mcpDeferredToolCallPending in an infinite loop.
const postStopIncompleteChecks = new WeakMap<Element, { text: string; count: number }>();
const abandonedToolText = new WeakMap<Element, string>();

const ensurePendingCompletionWatcher = (): void => {
  if (!isShadowDomSite()) return;
  const currentlyGenerating = !!(window as any).mcpAdapter?.isGenerating?.();
  if (currentlyGenerating || pendingCompletionWatchTimer === null) {
    quietTicksAfterStop = 0;
  }
  if (pendingCompletionWatchTimer !== null) return;

  pendingCompletionWatchTimer = setInterval(() => {
    try {
      const generating = !!(window as any).mcpAdapter?.isGenerating?.();
      if (!isProcessing && !isChunking) {
        checkForUnprocessedFunctionCalls();
      }

      if (generating) {
        quietTicksAfterStop = 0;
      } else if (lastPassHadDeferredCall && quietTicksAfterStop < 3) {
        // Hold __mcpDeferredToolCallPending briefly (<=600ms) after Stop disappears while the
        // completed <pre> finishes rendering; if still incomplete after 3 ticks, release it.
        quietTicksAfterStop++;
      } else {
        (window as any).__mcpDeferredToolCallPending = false;
        quietTicksAfterStop++;
        // Keep watching for ~2s (10 * 200ms) after Stop disappears, then go idle until next turn
        if (quietTicksAfterStop >= 10 && pendingCompletionWatchTimer !== null) {
          clearInterval(pendingCompletionWatchTimer);
          pendingCompletionWatchTimer = null;
        }
      }
    } catch (err) {
      logger.error('Error in post-Stop completion watcher:', err);
    }
  }, 200);
};

if (typeof window !== 'undefined') {
  (window as any).__mcpSchedulePendingCompletionWatch = ensurePendingCompletionWatcher;
}

// element -> textContent at which renderFunctionCall last declined it (not a tool call).
const nonToolText = new WeakMap<Element, string>();

const processSingleTargetElement = (
  element: HTMLElement,
  isSiteGenerating: boolean,
): { rendered: boolean; deferredCall: boolean } => {
  if (processedElements.has(element) || !element.isConnected || element.closest('.function-block')) {
    return { rendered: false, deferredCall: false };
  }

  const text = element.textContent ?? '';
  if (abandonedToolText.get(element) === text) {
    return { rendered: false, deferredCall: false };
  }

  const looksLikeToolCall = hasCallPattern(text);
  if (!looksLikeToolCall && nonToolText.get(element) === text) {
    return { rendered: false, deferredCall: false };
  }

  const blockId =
    element.getAttribute('data-block-id') || `block-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  const result = renderFunctionCall(element as HTMLPreElement, { current: false }, isSiteGenerating);
  if (result) {
    postStopIncompleteChecks.delete(element);
    abandonedToolText.delete(element);
    const actualBlockId = element.getAttribute('data-block-id') || blockId;
    const renderedCard = renderedFunctionBlocks.get(actualBlockId);
    const allComplete =
      Boolean(renderedCard?.classList.contains('function-complete')) &&
      (!element.hasAttribute('data-mcp-multi') || element.getAttribute('data-mcp-all-complete') === 'true');
    if (!allComplete) {
      monitorNode(element, actualBlockId);
    }
    return { rendered: true, deferredCall: false };
  }

  if (!processedElements.has(element)) {
    if (looksLikeToolCall && isShadowDomSite()) {
      if ((window as any).__mcpInitialScanActive === true && !isSiteGenerating) {
        // Pre-existing incomplete/aborted <pre> on page load will never finish streaming
        abandonedToolText.set(element, text);
        return { rendered: false, deferredCall: false };
      }
      if (!isSiteGenerating) {
        const prev = postStopIncompleteChecks.get(element);
        const nextCount = prev && prev.text === text ? prev.count + 1 : 1;
        postStopIncompleteChecks.set(element, { text, count: nextCount });
        if (nextCount >= 3) {
          abandonedToolText.set(element, text);
          postStopIncompleteChecks.delete(element);
          return { rendered: false, deferredCall: false };
        }
      } else {
        postStopIncompleteChecks.delete(element);
      }
      return { rendered: false, deferredCall: true };
    }
    nonToolText.set(element, text);
  }
  return { rendered: false, deferredCall: false };
};

const continueChunkedProcessing = async (
  unprocessed: HTMLElement[],
  startIndex: number,
  initialGenerating: boolean,
  initialDeferred: boolean,
  epoch: number,
  isInitialScan = false,
): Promise<void> => {
  let sawDeferred = initialDeferred;
  try {
    await yieldToMain();
    if (epoch !== monitoringEpoch) return;
    let deadline = performance.now() + CHUNK_BUDGET_MS;
    const isSiteGenerating = isShadowDomSite()
      ? Boolean((window as any).mcpAdapter?.isGenerating?.())
      : initialGenerating;

    for (let i = startIndex; i < unprocessed.length; i++) {
      if (epoch !== monitoringEpoch) return;
      if (isInitialScan) (window as any).__mcpInitialScanActive = true;
      let deferredCall = false;
      try {
        ({ deferredCall } = processSingleTargetElement(unprocessed[i], isSiteGenerating));
      } finally {
        if (isInitialScan) (window as any).__mcpInitialScanActive = false;
      }
      if (deferredCall) sawDeferred = true;

      if (i < unprocessed.length - 1 && performance.now() >= deadline) {
        await yieldToMain();
        if (epoch !== monitoringEpoch) return;
        deadline = performance.now() + CHUNK_BUDGET_MS;
      }
    }
  } catch (err) {
    logger.error('Error in chunked function-call processing:', err);
  } finally {
    if (epoch === monitoringEpoch) {
      const stillGenerating = isShadowDomSite() ? Boolean((window as any).mcpAdapter?.isGenerating?.()) : false;
      lastPassHadDeferredCall = sawDeferred;
      (window as any).__mcpDeferredToolCallPending = sawDeferred && (stillGenerating || quietTicksAfterStop < 3);
      if (sawDeferred) {
        ensurePendingCompletionWatcher();
      }
      isChunking = false;
      if (rescanAfterChunk) {
        rescanAfterChunk = false;
        scheduleMicrotaskScan();
      }
    }
  }
};

const scheduleMicrotaskScan = (): void => {
  if (isChunking) {
    rescanAfterChunk = true;
    return;
  }
  if (microtaskScanQueued) return;
  microtaskScanQueued = true;
  queueMicrotask(() => {
    microtaskScanQueued = false;
    if (isChunking) {
      rescanAfterChunk = true;
      return;
    }
    if (!isProcessing) {
      checkForUnprocessedFunctionCalls();
    }
  });
};

/**
 * Check for unprocessed function calls in the document
 */
export const checkForUnprocessedFunctionCalls = (isInitialScan = false): number => {
  if (isChunking) {
    rescanAfterChunk = true;
    return 0;
  }

  let processedCount = 0;

  // Prune orphaned cards whose source was swapped/removed, in O(rendered cards) instead of O(entire DOM)
  for (const [cardId, card] of renderedFunctionBlocks) {
    if (!cardId.startsWith('block-')) continue;
    if (!card.isConnected) {
      if (!card._mcpSource?.isConnected) {
        renderedFunctionBlocks.delete(cardId);
      }
      continue;
    }
    if (card._mcpSource?.isConnected) continue;
    const sourceId = cardId.replace(/-s\d+$/, '');
    const rootNode = card.getRootNode();
    const localMatch =
      (rootNode instanceof ShadowRoot || rootNode instanceof Document) &&
      rootNode.querySelector(`[data-block-id="${sourceId}"]:not(.function-block)`);
    if (!localMatch && !querySelectorDeep(`[data-block-id="${sourceId}"]:not(.function-block)`)) {
      card.remove();
      renderedFunctionBlocks.delete(cardId);
    }
  }

  // Get all pre/code elements in the document that might contain function calls
  const unprocessed: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const selector of CONFIG.targetSelectors) {
    const found = querySelectorAllDeep<HTMLElement>(selector);
    for (let i = 0; i < found.length; i++) {
      const el = found[i];
      if (!seen.has(el) && !processedElements.has(el) && !el.closest('.function-block')) {
        seen.add(el);
        unprocessed.push(el);
      }
    }
  }

  if (unprocessed.length === 0) {
    lastPassHadDeferredCall = false;
    (window as any).__mcpDeferredToolCallPending = false;
    return 0;
  }

  // Compute host generation state ONCE per scan pass (avoids N full-DOM walks for N tool blocks)
  const isSiteGenerating = isShadowDomSite() ? Boolean((window as any).mcpAdapter?.isGenerating?.()) : false;
  let sawDeferredCall = false;
  const deadline = performance.now() + CHUNK_BUDGET_MS;

  for (let i = 0; i < unprocessed.length; i++) {
    if (isInitialScan) (window as any).__mcpInitialScanActive = true;
    let rendered = false;
    let deferredCall = false;
    try {
      ({ rendered, deferredCall } = processSingleTargetElement(unprocessed[i], isSiteGenerating));
    } finally {
      if (isInitialScan) (window as any).__mcpInitialScanActive = false;
    }
    if (rendered) processedCount++;
    if (deferredCall) sawDeferredCall = true;

    // If hydrating a huge historical chat exceeds the frame budget, yield and continue in chunks
    if (i < unprocessed.length - 1 && performance.now() >= deadline) {
      isChunking = true;
      void continueChunkedProcessing(
        unprocessed,
        i + 1,
        isSiteGenerating,
        sawDeferredCall,
        monitoringEpoch,
        isInitialScan,
      );
      return processedCount;
    }
  }

  lastPassHadDeferredCall = sawDeferredCall;
  (window as any).__mcpDeferredToolCallPending = sawDeferredCall && (isSiteGenerating || quietTicksAfterStop < 3);
  if (sawDeferredCall) {
    ensurePendingCompletionWatcher();
  }

  return processedCount;
};

// XML or (lenient, possibly partial/streaming) JSON function-call text. textContent is read once by
// the caller; the regex avoids trim() copying large subtrees' text.
const hasCallPattern = (text: string, allowArray = false): boolean =>
  text.includes('<function_calls>') ||
  text.includes('<invoke') ||
  (text.includes('"type"') && (text.includes('function_call') || text.includes('parameter'))) ||
  (text.length < 50 && (allowArray ? /^\s*[{[]/ : /^\s*\{/).test(text));

/**
 * Start direct monitoring of content for function calls
 */
export const startDirectMonitoring = (): void => {
  if (!CONFIG.enableDirectMonitoring) return;

  // Start with a clean slate
  stopDirectMonitoring();

  // Set up stalled stream detection
  startStalledStreamDetection();

  // Define a function to observe DOM changes and process new function calls
  const handleDomChanges = debounce(() => {
    if (!isProcessing && !isChunking) {
      const processedCount = checkForUnprocessedFunctionCalls();
      if (processedCount > 0 && CONFIG.debug) {
        logger.debug(`Processed ${processedCount} new function blocks`);
      }
    } else if (isChunking) {
      rescanAfterChunk = true;
    }
  }, CONFIG.updateThrottle);

  const targetSel = CONFIG.targetSelectors;
  const targetSelJoined = targetSel.join(',');
  const streamSel = CONFIG.streamingContainerSelectors;
  const streamSelJoined = streamSel.join(',');

  // Create a mutation observer to watch for changes to the DOM
  functionCallObserver = new MutationObserver(mutations => {
    let shouldProcess = false;
    let potentialFunctionCall = false;

    for (const mutation of mutations) {
      // Per-block observers own already-monitored subtrees; the doc observer only needs
      // to detect *new* blocks. Skip mutations inside a monitored node or rendered block
      // so streaming chunks don't trigger a full-document rescan (O(n²) with chat length).
      const t: Node = mutation.target;
      const el = t.nodeType === Node.ELEMENT_NODE ? (t as Element) : t.parentElement;
      if (el && (el.closest('[data-monitored-node]') || el.closest('.function-block'))) continue;

      // Check if any added nodes might contain function calls
      if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
        for (let i = 0; i < mutation.addedNodes.length; i++) {
          const node = mutation.addedNodes[i];
          if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node as Element;
            if (element.classList.contains('function-block') || element.tagName === 'STYLE') continue;

            // Cheapest selector checks first; avoid serializing huge container textContent unless small/matched
            if (
              targetSel.some(sel => element.matches(sel)) ||
              element.querySelector(targetSelJoined) ||
              streamSel.some(sel => element.matches(sel)) ||
              element.querySelector(streamSelJoined) ||
              (element.childElementCount === 0 && hasCallPattern(element.textContent || ''))
            ) {
              potentialFunctionCall = true;
              shouldProcess = true;
              break;
            }
          } else if (node.nodeType === Node.TEXT_NODE && hasCallPattern(node.textContent || '')) {
            potentialFunctionCall = true;
            shouldProcess = true;
            break;
          }
        }
      } else if (mutation.type === 'characterData' && hasCallPattern(mutation.target.textContent || '', true)) {
        potentialFunctionCall = true;
        shouldProcess = true;
      }

      if (shouldProcess) break;
    }

    if (shouldProcess) {
      if (potentialFunctionCall && CONFIG.debug) {
        logger.debug('Potential function call detected, processing DOM changes');
      }
      if (!isProcessing) scheduleMicrotaskScan();
      else handleDomChanges();
    }
  });

  // Configure the observer to watch for changes to the document (and open ShadowRoots on Gemini Enterprise)
  const observerInit: MutationObserverInit = {
    childList: true,
    subtree: true,
    characterData: true,
  };
  functionCallObserver.observe(document.body, observerInit);

  if (isShadowDomSite()) {
    const attachShadowObservers = (root: Document | ShadowRoot | Element) => {
      if (root instanceof Element) {
        if (
          SKIP_SHADOW_IDS.has(root.id) ||
          SKIP_SHADOW_HOSTS.has(root.localName) ||
          root.classList.contains('function-block') ||
          root.tagName === 'STYLE'
        ) {
          return;
        }
        if (root.shadowRoot) {
          if (!shadowRootObservers.has(root.shadowRoot)) {
            const srObs = new MutationObserver(mutations => {
              let hasRelevantMutation = false;
              for (let i = 0; i < mutations.length; i++) {
                const m = mutations[i];
                const t = m.target;
                const el = t.nodeType === Node.ELEMENT_NODE ? (t as Element) : t.parentElement;
                if (
                  el &&
                  (el.tagName === 'STYLE' ||
                    el.closest('[data-monitored-node]') ||
                    el.closest('.function-block'))
                ) {
                  continue;
                }

                if (m.type === 'childList') {
                  for (let j = 0; j < m.addedNodes.length; j++) {
                    const n = m.addedNodes[j];
                    if (n.nodeType === Node.ELEMENT_NODE) {
                      const addedEl = n as Element;
                      if (
                        addedEl.tagName === 'STYLE' ||
                        addedEl.classList.contains('function-block') ||
                        SKIP_SHADOW_IDS.has(addedEl.id)
                      ) {
                        continue;
                      }
                      attachShadowObservers(addedEl);
                      hasRelevantMutation = true;
                    } else if (n.nodeType === Node.TEXT_NODE) {
                      hasRelevantMutation = true;
                    }
                  }
                } else if (m.type === 'characterData') {
                  if (el && (el.closest(targetSelJoined) || hasCallPattern(m.target.textContent || '', true))) {
                    hasRelevantMutation = true;
                  }
                }
              }

              if (hasRelevantMutation) {
                scheduleMicrotaskScan();
              }
            });
            srObs.observe(root.shadowRoot, observerInit);
            shadowRootObservers.set(root.shadowRoot, srObs);
          }
          attachShadowObservers(root.shadowRoot);
        }
      }

      const children = root.querySelectorAll?.('*');
      if (children) {
        for (let i = 0; i < children.length; i++) {
          const child = children[i];
          if (child.shadowRoot && !SKIP_SHADOW_IDS.has(child.id) && !SKIP_SHADOW_HOSTS.has(child.localName)) {
            attachShadowObservers(child);
          }
        }
      }
    };

    (window as any).__mcpAttachShadowObservers = () => attachShadowObservers(document);
    attachShadowObservers(document);

    // Catch newly hydrated Lit custom elements whose shadowRoot attaches after initial scan
    rootDiscoveryObserver = new MutationObserver(mutations => {
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (n.nodeType === Node.ELEMENT_NODE) {
            attachShadowObservers(n as Element);
          }
        }
      }
    });
    rootDiscoveryObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  // Process existing function calls once after ShadowRoot observers are registered (marked as initial scan)
  processFunctionCalls(true);

  if (isShadowDomSite() && (window as any).mcpAdapter?.isGenerating?.()) {
    ensurePendingCompletionWatcher();
  }

  if (CONFIG.debug) logger.debug('Direct monitoring started for function calls');
};

/**
 * Stop direct monitoring of content for function calls
 */
export const stopDirectMonitoring = (): void => {
  // Disconnect the main mutation observer
  if (functionCallObserver) {
    functionCallObserver.disconnect();
    functionCallObserver = null;
  }
  if (rootDiscoveryObserver) {
    rootDiscoveryObserver.disconnect();
    rootDiscoveryObserver = null;
  }
  shadowRootObservers.forEach(obs => obs.disconnect());
  shadowRootObservers.clear();

  // Disconnect all streaming observers
  streamingObservers.forEach(observer => observer.disconnect());
  streamingObservers.clear();

  // Clear the streaming update timer
  if (updateThrottleTimer) {
    clearTimeout(updateThrottleTimer);
    updateThrottleTimer = null;
  }
  if (pendingCompletionWatchTimer) {
    clearInterval(pendingCompletionWatchTimer);
    pendingCompletionWatchTimer = null;
  }

  monitoringEpoch++;
  isChunking = false;
  rescanAfterChunk = false;
  microtaskScanQueued = false;

  // Stop stalled stream detection
  stopStalledStreamDetection();

  if (CONFIG.debug) logger.debug('Direct monitoring stopped for function calls');
};

/**
 * Initialize the observer for function calls
 */
export const initializeObserver = (): void => {
  if (CONFIG.enableDirectMonitoring) {
    startDirectMonitoring();
  }
};
