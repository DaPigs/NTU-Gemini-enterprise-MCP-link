import { BaseAdapterPlugin } from './base.adapter';
import type { AdapterCapability, PluginContext, ChipAnchors } from '../plugin-types';
import { inputChips, type ChipSource } from '../../services/input-chips';
import { GeminiEnterpriseHud } from './gemini-enterprise-hud';
import { useUIStore } from '../../stores/ui.store';
import { useToolStore } from '../../stores/tool.store';
import { instructionsState } from '../../components/sidebar/Instructions/InstructionManager';
import {
  generateGeminiEnterpriseInstructions,
  onBridgeConfigUpdated,
} from '../../components/sidebar/Instructions/website_specific_instruction/gemini_enterprise';
import { createLogger } from '@extension/shared/lib/logger';

const logger = createLogger('GeminiEnterpriseAdapter');

/**
 * Specialized Adapter for Google Cloud Gemini Enterprise (vertexaisearch.cloud.google.com)
 *
 * Key engineering guarantees:
 * 1. Traverses nested open Lit/Web-Component ShadowRoots (7+ levels deep).
 * 2. Appends plain text strictly at the bottom of the inner ProseMirror editor (never splicing
 *    mid-sentence) while preserving exact single \n line breaks without \n\n paragraph doubling.
 * 3. Automatically appends [LOCAL MCP MODE v2] bridge instructions on Turn 1 of a new chat
 *    when MCP + Auto-Insert are enabled.
 * 4. Hosts the unified GeminiEnterpriseHud (3-state tab status/favicon/widget, continuous
 *    multi-turn timer, clickable 🔧 Tools: N two-level log, and policy-violation auto-recovery).
 */
export class GeminiEnterpriseAdapter extends BaseAdapterPlugin {
  readonly name = 'GeminiEnterpriseAdapter';
  readonly version = '2.1.0';
  readonly hostnames = ['vertexaisearch.cloud.google.com'];
  readonly capabilities: AdapterCapability[] = [
    'text-insertion',
    'form-submission',
    'file-attachment',
    'dom-manipulation',
  ];

  private static readonly STOP_SELECTOR = 'button[aria-label="Stop"], [data-aria-label="Stop"]';
  private static readonly SUBMIT_SELECTOR =
    'md-filled-tonal-icon-button.send-button.submit, md-filled-tonal-icon-button[data-aria-label="Submit"], md-icon-button[data-aria-label="Submit"], [data-aria-label="Submit"], button[aria-label="Submit"]';
  private static readonly COMPOSER_HOST_SELECTOR = '#agent-search-prosemirror-editor, ucs-prosemirror-editor';
  private static readonly PROSEMIRROR_SELECTOR =
    '.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"]';

  private lastUrl = '';
  private lastChatKey = '';
  private urlCheckInterval: ReturnType<typeof setInterval> | null = null;
  private injectionInterval: ReturnType<typeof setInterval> | null = null;
  private mcpPopoverContainer: HTMLElement | null = null;
  private hud: GeminiEnterpriseHud | null = null;
  private unsubscribeBridgeConfig: (() => void) | null = null;
  private cachedSearchBar: HTMLElement | null = null;
  private cachedEditor: HTMLElement | null = null;
  private lastGeneratingCheckAt = 0;
  private lastGeneratingResult = false;

  // Turn-1 New-Conversation Auto-Insert, Page-Load History Guard & Violation Recovery guards
  private isInterceptingTurnOne = false;
  private isViolationRecoveryRunning = false;
  private turnOneAutoInsertedSession = '';
  private hasLiveTurnInCurrentSession = false;
  private historicalPreElements = new WeakSet<Element>();

  private boundTurnOneKeydown = (e: KeyboardEvent) => {
    void this.handleTurnOneKeydown(e);
  };
  private boundTurnOneClick = (e: MouseEvent) => {
    void this.handleTurnOneSubmitClick(e);
  };

  // ============================================================================
  // Lifecycle
  // ============================================================================

  async initialize(context: PluginContext): Promise<void> {
    if (this.currentStatus === 'initializing' || this.currentStatus === 'active') {
      return;
    }
    await super.initialize(context);
    this.lastUrl = window.location.href;
    this.lastChatKey = this.currentChatKey();
    this.setupUrlTracking();
  }

  async activate(): Promise<void> {
    if (this.currentStatus === 'active') return;
    await super.activate();
    (window as any).mcpAdapter = this;
    this.lastUrl = window.location.href;
    this.lastChatKey = this.currentChatKey();
    this.hasLiveTurnInCurrentSession = false;
    this.sealExistingPreBlocksAsHistorical();
    logger.debug('[GeminiEnterpriseAdapter] Activated on', window.location.href);

    this.injectFastStreamScript();
    this.injectMCPPopoverWithRetry();
    this.startPeriodicCheck();

    window.addEventListener('keydown', this.boundTurnOneKeydown, true);
    window.addEventListener('click', this.boundTurnOneClick, true);

    this.unsubscribeBridgeConfig?.();
    this.unsubscribeBridgeConfig = onBridgeConfigUpdated(() => {
      this.refreshCachedGlobalInstructions();
    });

    if (!this.hud) {
      this.hud = new GeminiEnterpriseHud({
        isAutoLoopEnabled: () => {
          const ui = useUIStore.getState();
          return Boolean(ui.mcpEnabled && ui.preferences?.autoInsert && ui.preferences?.autoSubmit);
        },
        isAutoSubmitEnabled: () => {
          const ui = useUIStore.getState();
          return Boolean(ui.mcpEnabled && ui.preferences?.autoSubmit);
        },
        onTriggerViolationRecovery: async (recoveryPrompt: string, shouldAutoSubmit: boolean) => {
          return this.runPolicyViolationRecovery(recoveryPrompt, shouldAutoSubmit);
        },
        onLiveTurnInitiated: () => {
          this.markLiveTurnStarted();
        },
        isLiveTurnActive: () => this.hasLiveTurnInCurrentSession,
      });
    }
    this.hud.start();

    this.context.eventBus.emit('adapter:activated', {
      pluginName: this.name,
      timestamp: Date.now(),
    });
  }

  async deactivate(): Promise<void> {
    if (this.currentStatus === 'inactive' || this.currentStatus === 'disabled') return;
    await super.deactivate();

    if (this.injectionInterval !== null) {
      clearInterval(this.injectionInterval);
      this.injectionInterval = null;
    }
    window.removeEventListener('keydown', this.boundTurnOneKeydown, true);
    window.removeEventListener('click', this.boundTurnOneClick, true);

    this.unsubscribeBridgeConfig?.();
    this.unsubscribeBridgeConfig = null;

    this.hud?.stop();
    this.removeMCPPopover();
    inputChips.teardown();

    this.context.eventBus.emit('adapter:deactivated', {
      pluginName: this.name,
      timestamp: Date.now(),
    });
  }

  async cleanup(): Promise<void> {
    await super.cleanup();
    if (this.urlCheckInterval !== null) {
      clearInterval(this.urlCheckInterval);
      this.urlCheckInterval = null;
    }
    if (this.injectionInterval !== null) {
      clearInterval(this.injectionInterval);
      this.injectionInterval = null;
    }
    window.removeEventListener('keydown', this.boundTurnOneKeydown, true);
    window.removeEventListener('click', this.boundTurnOneClick, true);

    this.unsubscribeBridgeConfig?.();
    this.unsubscribeBridgeConfig = null;

    this.hud?.stop();
    this.removeMCPPopover();
    inputChips.teardown();
  }

  isSupported(): boolean {
    const host = window.location.hostname.toLowerCase();
    return host === 'vertexaisearch.cloud.google.com' || host.endsWith('.vertexaisearch.cloud.google.com');
  }

  private injectFastStreamScript(): void {
    try {
      if (document.getElementById('ge-fast-stream-script')) return;
      const script = document.createElement('script');
      script.id = 'ge-fast-stream-script';
      script.src = chrome.runtime.getURL('ge-fast-stream.js');
      script.async = false;
      (document.head || document.documentElement)?.appendChild(script);
    } catch (err) {
      logger.warn('[GeminiEnterpriseAdapter] Failed to inject ge-fast-stream.js:', err);
    }
  }

  private syncUrlTrackingState(): void {
    const current = window.location.href;
    const nextChatKey = this.currentChatKey();
    if (current === this.lastUrl && nextChatKey === this.lastChatKey) {
      return;
    }

    const prevUrl = this.lastUrl;
    const prevChatKey = this.lastChatKey;
    this.lastUrl = current;
    this.lastChatKey = nextChatKey;

    if (nextChatKey === '__new_chat__') {
      this.turnOneAutoInsertedSession = '';
      this.hasLiveTurnInCurrentSession = false;
    } else if (prevChatKey !== nextChatKey) {
      // Keep live-turn permission ONLY when Turn 1 on /home or /session/- just received its /session/<id> URL
      const isTurnOneAcquiringSession =
        prevChatKey === '__new_chat__' && this.hasLiveTurnInCurrentSession;
      if (!isTurnOneAcquiringSession) {
        this.hasLiveTurnInCurrentSession = false;
        this.sealExistingPreBlocksAsHistorical();
      }
    }

    if (prevUrl && prevUrl !== current) {
      logger.debug(`[GeminiEnterpriseAdapter] URL changed: ${prevUrl} -> ${current}`);
      setTimeout(() => this.checkAndRestorePopover(), 600);
    }
  }

  private setupUrlTracking(): void {
    if (this.urlCheckInterval !== null) return;
    this.urlCheckInterval = setInterval(() => {
      this.syncUrlTrackingState();
    }, 1000);
  }

  private sealExistingPreBlocksAsHistorical(): void {
    try {
      const existing = this.queryAllDeep('pre, code');
      for (const el of existing) {
        this.historicalPreElements.add(el);
      }
    } catch {
      // Ignore transient DOM traversal errors during early hydration
    }
  }

  private findClosestHostTag(el: Element | null, tagNameLower: string): Element | null {
    let cur: Element | null = el;
    while (cur) {
      if (cur.localName === tagNameLower) {
        return cur;
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = cur.getRootNode();
        cur = root instanceof ShadowRoot ? root.host : null;
      }
    }
    return null;
  }

  public markLiveTurnStarted(): void {
    this.syncUrlTrackingState();
    if (!this.hasLiveTurnInCurrentSession) {
      // Seal every <pre>/<code> already in the DOM BEFORE the new live response streams in
      this.sealExistingPreBlocksAsHistorical();
      this.hasLiveTurnInCurrentSession = true;
    }
  }

  /**
   * Authoritative Bug A guard: returns true ONLY if `block` belongs to a live assistant turn
   * initiated during this session view (never on page load, refresh, or SPA switch to old chats).
   */
  public canAutoExecuteBlock(block: HTMLElement): boolean {
    this.syncUrlTrackingState();
    if (!this.hasLiveTurnInCurrentSession) {
      return false;
    }
    if (this.historicalPreElements.has(block)) {
      return false;
    }
    const ownerSummary = this.findClosestHostTag(block, 'ucs-summary');
    if (ownerSummary) {
      const summaries = this.queryAllDeep('ucs-summary');
      if (summaries.length > 0 && summaries.at(-1) !== ownerSummary) {
        return false;
      }
    }
    return true;
  }

  // ============================================================================
  // Deep Shadow-DOM Traversal Helpers
  // ============================================================================

  private static readonly SKIP_SHADOW_HOSTS = new Set([
    'md-ripple',
    'md-focus-ring',
    'md-elevation',
    'md-icon',
    'md-circular-progress',
    'md-linear-progress',
    'ucs-tooltip',
    'svg',
  ]);

  private static readonly SKIP_SHADOW_IDS = new Set([
    'mcp-sidebar-shadow-host',
    'ge-tool-log-host',
    'mcp-input-chips-host',
    'mcp-input-chips-overlay',
  ]);

  private getSearchBar(): HTMLElement | null {
    if (this.cachedSearchBar && this.cachedSearchBar.isConnected) {
      return this.cachedSearchBar;
    }
    this.cachedSearchBar = this.queryDeep<HTMLElement>('ucs-search-bar');
    return this.cachedSearchBar;
  }

  private queryAllDeep<T extends Element = HTMLElement>(
    selector: string,
    root: Document | ShadowRoot | Element = document,
  ): T[] {
    const results: T[] = [];
    const seen = new Set<Element>();

    const collectFrom = (node: Document | ShadowRoot | Element) => {
      try {
        const matched = node.querySelectorAll<T>(selector);
        for (let i = 0; i < matched.length; i++) {
          const m = matched[i];
          if (!seen.has(m)) {
            seen.add(m);
            results.push(m);
          }
        }
      } catch {
        // Ignore invalid selector on intermediate root
      }
    };

    // Fast path: reuse cached open ShadowRoots map when available instead of O(DOM) querySelectorAll('*')
    const knownRoots = (window as any).__mcpKnownShadowRoots as Map<ShadowRoot, unknown> | undefined;
    if (root === document && knownRoots && knownRoots.size > 0) {
      collectFrom(document);
      for (const sr of knownRoots.keys()) {
        if (sr.host?.isConnected) {
          collectFrom(sr);
        }
      }
      const sb =
        selector === 'ucs-search-bar'
          ? (this.cachedSearchBar?.isConnected ? this.cachedSearchBar : null)
          : this.getSearchBar();
      if (sb?.shadowRoot) {
        collectFrom(sb.shadowRoot);
        const pmHost = sb.shadowRoot.querySelector('ucs-prosemirror-editor');
        if (pmHost?.shadowRoot) {
          collectFrom(pmHost.shadowRoot);
        }
      }
      return results;
    }

    const visit = (node: Document | ShadowRoot | Element) => {
      collectFrom(node);
      if (node instanceof Element && node.childElementCount === 0) {
        return;
      }
      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        const el = all[i];
        const tag = el.localName || '';
        if (
          el.shadowRoot &&
          !GeminiEnterpriseAdapter.SKIP_SHADOW_IDS.has(el.id) &&
          !GeminiEnterpriseAdapter.SKIP_SHADOW_HOSTS.has(tag) &&
          !tag.startsWith('md-')
        ) {
          visit(el.shadowRoot);
        }
      }
    };

    visit(root);
    return results;
  }

  private queryDeep<T extends Element = HTMLElement>(
    selector: string,
    root: Document | ShadowRoot | Element = document,
  ): T | null {
    const all = this.queryAllDeep<T>(selector, root);
    for (const el of all) {
      if (this.isElementVisible(el)) return el;
    }
    return all.at(0) ?? null;
  }

  private composedParent(el: Element | null): Element | null {
    if (!el) return null;
    if ((el as HTMLElement).assignedSlot) return (el as HTMLElement).assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  }

  private isElementVisible(el: Element | null): boolean {
    if (!el || !el.isConnected || el.getClientRects().length === 0) return false;
    for (let cur: Element | null = el; cur; cur = this.composedParent(cur)) {
      const htmlEl = cur as HTMLElement;
      const style = window.getComputedStyle(cur);
      if (
        htmlEl.hidden ||
        cur.getAttribute('aria-hidden') === 'true' ||
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        style.opacity === '0' ||
        (style as any).contentVisibility === 'hidden'
      ) {
        return false;
      }
    }
    return el.getClientRects().length > 0;
  }

  public isGenerating(): boolean {
    const now = performance.now();
    if (now - this.lastGeneratingCheckAt < 100) {
      return this.lastGeneratingResult;
    }
    this.lastGeneratingCheckAt = now;

    const sbRoot = this.getSearchBar()?.shadowRoot;
    if (sbRoot) {
      const localStops = sbRoot.querySelectorAll<HTMLElement>(GeminiEnterpriseAdapter.STOP_SELECTOR);
      for (let i = 0; i < localStops.length; i++) {
        if (this.isElementVisible(localStops[i])) {
          this.lastGeneratingResult = true;
          return true;
        }
      }
    }

    const stops = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.STOP_SELECTOR);
    this.lastGeneratingResult = stops.some(btn => this.isElementVisible(btn));
    return this.lastGeneratingResult;
  }

  private findProseMirrorEditor(explicitTarget?: HTMLElement): HTMLElement | null {
    if (explicitTarget) {
      if (explicitTarget.matches?.('[contenteditable="true"]')) return explicitTarget;
      const inner =
        explicitTarget.shadowRoot?.querySelector<HTMLElement>('[contenteditable="true"]') ??
        explicitTarget.querySelector<HTMLElement>('[contenteditable="true"]');
      if (inner) return inner;
    }

    if (this.cachedEditor && this.cachedEditor.isConnected && this.isElementVisible(this.cachedEditor)) {
      return this.cachedEditor;
    }

    const sbRoot = this.getSearchBar()?.shadowRoot;
    if (sbRoot) {
      const pmHost = sbRoot.querySelector<HTMLElement>('ucs-prosemirror-editor');
      const pm = (pmHost?.shadowRoot || sbRoot).querySelector<HTMLElement>(
        GeminiEnterpriseAdapter.PROSEMIRROR_SELECTOR,
      );
      if (pm && this.isElementVisible(pm)) {
        this.cachedEditor = pm;
        return pm;
      }
    }

    const hosts = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.COMPOSER_HOST_SELECTOR);
    for (const host of hosts) {
      const root = host.shadowRoot || host;
      const pm = root.querySelector<HTMLElement>(GeminiEnterpriseAdapter.PROSEMIRROR_SELECTOR);
      if (pm && this.isElementVisible(pm)) {
        this.cachedEditor = pm;
        return pm;
      }
    }

    const candidates = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.PROSEMIRROR_SELECTOR);
    const found = candidates.find(el => this.isElementVisible(el)) ?? candidates.at(0) ?? null;
    if (found) this.cachedEditor = found;
    return found;
  }

  private isSearchBarMarkedEmpty(): boolean {
    const searchBar = this.getSearchBar();
    const mainDiv = searchBar?.shadowRoot?.querySelector('div.main');
    return Boolean(mainDiv?.classList.contains('is-empty'));
  }

  private hasEditorContentFast(editor: HTMLElement): boolean {
    if (this.isSearchBarMarkedEmpty()) return false;
    const raw = (editor.textContent ?? '').replace(/\u200b/g, '').trim();
    if (!raw || raw === 'Ask Gemini Enterprise' || raw === 'Ask a follow-up') return false;
    return true;
  }

  private async flushMicrotasks(ticks = 12): Promise<void> {
    for (let i = 0; i < ticks; i++) {
      await new Promise<void>(resolve => {
        const mc = new MessageChannel();
        mc.port1.onmessage = () => resolve();
        mc.port2.postMessage(null);
      });
    }
  }

  private clearEditorSafely(editor: HTMLElement): void {
    const p = document.createElement('p');
    const br = document.createElement('br');
    br.className = 'ProseMirror-trailingBreak';
    p.appendChild(br);
    editor.replaceChildren(p);
    editor.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        composed: true,
        inputType: 'deleteContentBackward',
      }),
    );
  }

  private readEditorPlainText(editor: HTMLElement): string {
    if (this.isSearchBarMarkedEmpty()) return '';
    // Zero-clone, zero-reflow extraction (avoids cloning/laying out thousands of <p> lines on large pastes)
    const blocks: string[] = [];
    const children = editor.children;
    if (children.length > 0) {
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (
          child.classList.contains('placeholder') ||
          child.classList.contains('ProseMirror-widget') ||
          child.getAttribute('aria-hidden') === 'true' ||
          child.getAttribute('contenteditable') === 'false'
        ) {
          continue;
        }
        blocks.push(child.textContent ?? '');
      }
    } else {
      blocks.push(editor.textContent ?? '');
    }
    const text = blocks.join('\n').replace(/\u200b/g, '').trim();
    if (text === 'Ask Gemini Enterprise' || text === 'Ask a follow-up') return '';
    return text;
  }

  /**
   * Provide chip-bar anchor points so `inputChips` renders compact removable chips above the omnibar.
   * Note: On Gemini Enterprise, `<ucs-prosemirror-editor>` and `<ucs-search-bar>` do not render arbitrary
   * light-DOM children (`0x0` px); prepending inside `ucs-search-bar.shadowRoot`'s `div.form-elements`
   * renders chips cleanly at the top of the omnibar card.
   */
  getChipAnchors(): ChipAnchors | null {
    const input = this.findProseMirrorEditor();
    if (!input) return null;

    const searchBar = this.getSearchBar();
    const formElements = searchBar?.shadowRoot?.querySelector<HTMLElement>('div.form-elements');
    const container =
      formElements ||
      this.queryDeep<HTMLElement>('ucs-omnibar') ||
      this.queryDeep<HTMLElement>('ucs-agent-bar') ||
      searchBar?.parentElement ||
      input.parentElement;
    if (!container) return null;

    return {
      input,
      container,
      submitButtonSelector: GeminiEnterpriseAdapter.SUBMIT_SELECTOR,
    };
  }

  // ============================================================================
  // Turn-1 New-Conversation Auto-Insert & Policy Violation Recovery
  // ============================================================================

  private currentChatKey(): string {
    const pathname = window.location.pathname;
    const m = pathname.match(/\/session\/(?!-\/?$)([^/?#]+)/);
    if (m && m.at(1)) return `session:${m.at(1)}`;
    return '__new_chat__';
  }

  private isNewConversationTurnOne(): boolean {
    this.syncUrlTrackingState();
    // Bug C fix: any /session/<real-id> URL is an existing conversation — never auto-insert instructions
    if (this.currentChatKey() !== '__new_chat__') {
      return false;
    }
    const pathname = window.location.pathname;
    const isLandingUrl = /\/home(?:\/|\$|\?)/.test(pathname) || /\/session\/-\/?\$/.test(pathname);
    if (!isLandingUrl) {
      return false;
    }
    if (this.turnOneAutoInsertedSession !== '' || this.hasLiveTurnInCurrentSession) {
      return false;
    }
    // Reject if a conversation turn summary is already rendered in the current view
    if (this.queryAllDeep('ucs-summary').some(el => this.isElementVisible(el))) {
      return false;
    }
    return true;
  }

  private buildFreshBridgeInstructions(): string {
    const toolStore = useToolStore.getState();
    const uiStore = useUIStore.getState();
    const enabledTools = toolStore.availableTools
      .filter(t => toolStore.isToolEnabled(t.name))
      .map(t => ({
        name: t.name,
        schema: typeof t.schema === 'string' ? t.schema : JSON.stringify((t as any).inputSchema || t.schema || {}),
        description: t.description || '',
      }));

    if (enabledTools.length === 0) return '';
    const mode = uiStore.preferences?.promptMode === 'compact' ? 'compact' : 'full';
    return generateGeminiEnterpriseInstructions(
      enabledTools,
      uiStore.preferences?.customInstructions,
      uiStore.preferences?.customInstructionsEnabled,
      mode,
    );
  }

  private refreshCachedGlobalInstructions(): void {
    const current = (instructionsState.instructions || '').trim();
    if (!current) return;
    if (!current.startsWith('[LOCAL MCP MODE') && !current.startsWith('# No tools available')) {
      return;
    }
    const fresh = this.buildFreshBridgeInstructions();
    if (fresh && fresh !== current) {
      instructionsState.setInstructions(fresh);
    }
  }

  private resolveBridgeInstructions(): string {
    const fromGlobalState = (instructionsState.instructions || '').trim();
    if (fromGlobalState) return fromGlobalState;

    // Fallback when Sidebar InstructionManager has not mounted yet on a brand-new tab
    return this.buildFreshBridgeInstructions();
  }

  private shouldInterceptTurnOneSubmission(editor: HTMLElement | null): boolean {
    if (!editor || this.isInterceptingTurnOne || this.isViolationRecoveryRunning) return false;
    if (inputChips.hasInstructionsChip()) return false;

    const ui = useUIStore.getState();
    if (!ui.mcpEnabled || !ui.preferences?.autoInsert) return false;
    if (!this.isNewConversationTurnOne()) return false;

    const currentText = this.readEditorPlainText(editor);
    if (!currentText) return false;
    if (currentText.includes('[LOCAL MCP MODE')) return false;

    return true;
  }

  private async interceptAndSubmitTurnOne(): Promise<void> {
    if (this.isInterceptingTurnOne) return;
    const instructions = this.resolveBridgeInstructions();
    if (!instructions) return;

    this.isInterceptingTurnOne = true;
    this.turnOneAutoInsertedSession = this.currentChatKey();

    try {
      logger.debug('[GeminiEnterpriseAdapter] Turn 1 of new chat with MCP + Auto-Insert ON -> appending bridge instructions');
      const captured = inputChips.tryCapture(this, instructions, { source: 'instructions' });
      if (!captured) {
        await this.insertText(`\n\n---\n${instructions}`);
      }
      this.markLiveTurnStarted();
      this.markLiveTurnStarted();
      this.hud?.notifySubmissionStarted(true);
      await this.submitForm();
    } catch (err) {
      logger.error('[GeminiEnterpriseAdapter] Turn-1 auto-insert failed:', err);
    } finally {
      window.setTimeout(() => {
        this.isInterceptingTurnOne = false;
      }, 600);
    }
  }

  private async handleTurnOneKeydown(event: KeyboardEvent): Promise<void> {
    if (
      !event.isTrusted ||
      event.key !== 'Enter' ||
      event.isComposing ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const path = event.composedPath?.() ?? [];
    const inComposer = path.some(
      n =>
        n instanceof Element &&
        n.matches('#agent-search-prosemirror-editor, ucs-prosemirror-editor, .ProseMirror[contenteditable="true"]'),
    );
    if (!inComposer) return;

    const editor = this.findProseMirrorEditor();
    if (!this.shouldInterceptTurnOneSubmission(editor)) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    await this.interceptAndSubmitTurnOne();
  }

  private async handleTurnOneSubmitClick(event: MouseEvent): Promise<void> {
    if (!event.isTrusted) return;
    const path = (event.composedPath?.() ?? []).filter((n): n is Element => n instanceof Element);
    const clickedSubmit = path.some(n => n.matches(GeminiEnterpriseAdapter.SUBMIT_SELECTOR));
    const insideCard = path.some(n => n.matches('.session-request-info-container'));
    if (!clickedSubmit || insideCard) return;

    const editor = this.findProseMirrorEditor();
    if (!this.shouldInterceptTurnOneSubmission(editor)) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    await this.interceptAndSubmitTurnOne();
  }

  private async runPolicyViolationRecovery(recoveryPrompt: string, shouldAutoSubmit = true): Promise<boolean> {
    if (this.isViolationRecoveryRunning) return false;
    const ui = useUIStore.getState();
    if (!ui.mcpEnabled) return false;

    this.isViolationRecoveryRunning = true;
    try {
      inputChips.teardown();
      if (document.hidden) {
        await this.flushMicrotasks(20);
      } else {
        await new Promise(r => setTimeout(r, 250));
      }

      const editor = this.findProseMirrorEditor();
      if (!editor) return false;

      if (this.readEditorPlainText(editor).length > 0) {
        this.clearEditorSafely(editor);
        await this.flushMicrotasks(10);
      }

      // Pass undefined options so recoveryPrompt inserts directly into .ProseMirror (not as a chip)
      const inserted = await this.insertText(recoveryPrompt);
      if (!inserted) return false;

      await this.flushMicrotasks(15);

      // Bug F: Only auto-submit when the user has Auto Submit enabled
      if (!shouldAutoSubmit) {
        return true;
      }

      if (!document.hidden) {
        await new Promise(r => setTimeout(r, 150));
      }
      return await this.submitForm();
    } catch (err) {
      logger.error('[GeminiEnterpriseAdapter] Error running policy-violation recovery:', err);
      return false;
    } finally {
      if (document.hidden) {
        void this.flushMicrotasks(25).then(() => {
          this.isViolationRecoveryRunning = false;
        });
      } else {
        window.setTimeout(() => {
          this.isViolationRecoveryRunning = false;
        }, 800);
      }
    }
  }

  // ============================================================================
  // Text Insertion, Form Submission & File Attachment
  // ============================================================================

  /**
   * Place selection strictly at the end of the ProseMirror editor across both
   * ShadowRoot.getSelection() and window.getSelection(), then wait a micro-tick
   * so ProseMirror's DOMObserver updates EditorState.selection before paste.
   */
  private async moveCaretToEditorEnd(editor: HTMLElement): Promise<void> {
    try {
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);

      const rootNode = editor.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
      const shadowSel = typeof rootNode.getSelection === 'function' ? rootNode.getSelection() : null;
      if (shadowSel) {
        shadowSel.removeAllRanges();
        shadowSel.addRange(range.cloneRange());
      }

      const winSel = window.getSelection();
      if (winSel && winSel !== shadowSel) {
        winSel.removeAllRanges();
        winSel.addRange(range);
      }

      document.dispatchEvent(new Event('selectionchange'));
      await new Promise(r => setTimeout(r, 30));
    } catch {
      // Fall back to anti-splice verification below
    }
  }

  /**
   * Insert plain text into ProseMirror while guaranteeing it is ALWAYS appended at the
   * very bottom of any existing user prompt (never spliced mid-sentence).
   */
  async insertText(
    text: string,
    options?: {
      targetElement?: HTMLElement;
      source?: ChipSource;
      label?: string;
    },
  ): Promise<boolean> {
    if (options?.source && inputChips.tryCapture(this, text, options)) {
      return true;
    }

    const normalized = text.replace(/\r\n/g, '\n');
    const editor = this.findProseMirrorEditor(options?.targetElement);
    if (!editor) {
      logger.error('[GeminiEnterpriseAdapter] Could not find ProseMirror editor inside Shadow DOM');
      return false;
    }

    try {
      const existing = this.readEditorPlainText(editor);
      const payload = existing ? `\n${normalized}` : normalized;

      editor.focus();
      await this.moveCaretToEditorEnd(editor);

      // Strategy 1: Synthetic ClipboardEvent('paste') with text/plain + anti-splice verification
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', payload);
        const pasteEvt = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        editor.dispatchEvent(pasteEvt);
        await new Promise(r => setTimeout(r, 50));

        if (existing.length === 0) {
          if (this.hasEditorContentFast(editor)) {
            this.context.eventBus.emit('adapter:text-inserted', { text: normalized, adapter: this.name });
            return true;
          }
        } else {
          const afterPaste = this.readEditorPlainText(editor);
          if (afterPaste.length > existing.length && afterPaste.startsWith(existing)) {
            this.context.eventBus.emit('adapter:text-inserted', { text: normalized, adapter: this.name });
            return true;
          }
          if (!afterPaste.startsWith(existing)) {
            logger.warn('[GeminiEnterpriseAdapter] Mid-sentence paste splice detected; rewriting cleanly at bottom');
          }
        }
      } catch (pasteErr) {
        logger.debug('[GeminiEnterpriseAdapter] Synthetic paste failed, using fallback:', pasteErr);
      }

      // Strategy 2: execCommand('insertText') only when editor was empty
      if (existing.length === 0) {
        try {
          const ok = document.execCommand('insertText', false, normalized);
          await new Promise(r => setTimeout(r, 40));
          if (ok && this.readEditorPlainText(editor).length > 0) {
            this.context.eventBus.emit('adapter:text-inserted', { text: normalized, adapter: this.name });
            return true;
          }
        } catch {
          // Fall through to Strategy 3
        }
      }

      // Strategy 3: Deterministic single-<p> + <br> DOM construction — guarantees existing user
      // prompt remains intact at the top and appended payload sits strictly at the bottom!
      const fullText = existing.length > 0 ? `${existing}\n${normalized}` : normalized;
      const p = document.createElement('p');
      const lines = fullText.split('\n');
      lines.forEach((line, idx) => {
        if (line.length > 0) {
          p.appendChild(document.createTextNode(line));
        }
        if (idx < lines.length - 1) {
          p.appendChild(document.createElement('br'));
        }
      });
      if (lines.at(lines.length - 1) === '') {
        const trailing = document.createElement('br');
        trailing.className = 'ProseMirror-trailingBreak';
        p.appendChild(trailing);
      }

      // Trusted-Types CSP safe DOM replacement (never assign raw HTML on vertexaisearch.cloud.google.com)
      editor.replaceChildren(p);
      editor.dispatchEvent(
        new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText' }),
      );
      editor.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      await this.flushMicrotasks(12);

      this.context.eventBus.emit('adapter:text-inserted', { text: normalized, adapter: this.name });
      return true;
    } catch (error) {
      logger.error('[GeminiEnterpriseAdapter] Failed to insert text:', error);
      return false;
    }
  }

  private async waitForSubmitButton(timeoutMs = 1800): Promise<HTMLElement | null> {
    await this.flushMicrotasks(12);
    const deadline = Date.now() + timeoutMs;
    let polls = 0;
    while (Date.now() < deadline || polls === 0) {
      polls++;
      // O(1) fast path: check inside <ucs-search-bar>'s shadowRoot before scanning the conversation DOM
      const sbRoot = this.getSearchBar()?.shadowRoot;
      if (sbRoot) {
        const localHosts = sbRoot.querySelectorAll<HTMLElement>(
          'md-filled-tonal-icon-button.send-button.submit, md-filled-tonal-icon-button[data-aria-label="Submit"], md-icon-button[data-aria-label="Submit"]',
        );
        for (let i = 0; i < localHosts.length; i++) {
          const host = localHosts[i];
          if (host.classList.contains('microphone') || host.getAttribute('data-aria-label') === 'Use microphone') {
            continue;
          }
          if (this.isElementVisible(host) && !(host as any).disabled) {
            const inner = host.shadowRoot?.querySelector<HTMLButtonElement>('button');
            if (inner && !inner.disabled) return inner;
            return host;
          }
        }
      }

      const innerButtons = this.queryAllDeep<HTMLButtonElement>('button[aria-label="Submit"]');
      for (const btn of innerButtons) {
        const insideCard = Boolean(btn.closest('.session-request-info-container'));
        if (!insideCard && !btn.disabled && this.isElementVisible(btn)) {
          return btn;
        }
      }

      const mdHosts = this.queryAllDeep<HTMLElement>(
        'md-filled-tonal-icon-button.send-button.submit, md-filled-tonal-icon-button[data-aria-label="Submit"], md-icon-button[data-aria-label="Submit"]',
      );
      for (const host of mdHosts) {
        if (host.classList.contains('microphone') || host.getAttribute('data-aria-label') === 'Use microphone') {
          continue;
        }
        if (this.isElementVisible(host) && !(host as any).disabled) {
          const inner = host.shadowRoot?.querySelector<HTMLButtonElement>('button');
          if (inner && !inner.disabled) return inner;
          return host;
        }
      }

      if (document.hidden) {
        await this.flushMicrotasks(15);
        if (polls >= 8) break;
      } else {
        await new Promise(r => setTimeout(r, 60));
      }
    }
    return null;
  }

  async submitForm(): Promise<boolean> {
    try {
      await inputChips.flushBeforeSubmit(this);
      if (document.hidden) {
        await this.flushMicrotasks(18);
      } else {
        await new Promise(r => setTimeout(r, 180));
      }

      const editor = this.findProseMirrorEditor();
      if (!editor || !this.hasEditorContentFast(editor)) {
        logger.warn('[GeminiEnterpriseAdapter] Refusing to submit empty ProseMirror editor');
        return false;
      }

      this.markLiveTurnStarted();
      this.hud?.notifySubmissionStarted(false);

      const submitBtn = await this.waitForSubmitButton(1400);
      if (submitBtn) {
        submitBtn.click();
        this.context.eventBus.emit('adapter:form-submitted', { adapter: this.name, success: true });
        return true;
      }

      // Fallback: Enter key event on ProseMirror editor
      editor.focus();
      editor.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      this.context.eventBus.emit('adapter:form-submitted', { adapter: this.name, success: true });
      return true;
    } catch (error) {
      logger.error('[GeminiEnterpriseAdapter] Error submitting form:', error);
      return false;
    }
  }

  async attachFile(file: File): Promise<boolean> {
    try {
      const fileInputs = this.queryAllDeep<HTMLInputElement>('input[type="file"]');
      for (const input of fileInputs) {
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return true;
      }

      const editor = this.findProseMirrorEditor();
      if (editor) {
        const dt = new DataTransfer();
        dt.items.add(file);
        editor.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
        editor.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        return true;
      }
      return false;
    } catch (error) {
      logger.error('[GeminiEnterpriseAdapter] Error attaching file:', error);
      return false;
    }
  }

  // ============================================================================
  // MCP Popover Pill Injection
  // ============================================================================

  private findOmnibarAnchor(): { parent: HTMLElement; referenceNode: Node | null } | null {
    const actionBars = this.queryAllDeep<HTMLElement>(
      '.actions-wrapper, .omnibar-actions, .toolbar-actions, .input-actions, .bottom-bar, .buttons-container',
    );
    for (const bar of actionBars) {
      if (this.isElementVisible(bar)) {
        return { parent: bar, referenceNode: bar.firstChild };
      }
    }

    const submitHost = this.queryDeep<HTMLElement>(
      'md-filled-tonal-icon-button.send-button.submit, .send-button, md-icon-button[data-aria-label="Submit"], button[aria-label="Submit"], md-icon-button[data-aria-label*="microphone" i], button[aria-label*="microphone" i]',
    );
    if (submitHost && submitHost.parentElement) {
      return { parent: submitHost.parentElement, referenceNode: submitHost };
    }

    const editor = this.findProseMirrorEditor();
    if (editor && editor.parentElement) {
      return { parent: editor.parentElement, referenceNode: null };
    }
    return null;
  }

  private injectMCPPopoverWithRetry(maxRetries = 15, delay = 800): void {
    let attempt = 0;
    const tryInject = () => {
      attempt++;
      if (this.mcpPopoverContainer && this.mcpPopoverContainer.isConnected) return;
      if (this.injectMCPPopover()) {
        logger.debug(`[GeminiEnterpriseAdapter] MCP Popover injected on attempt ${attempt}`);
        return;
      }
      if (attempt < maxRetries) {
        setTimeout(tryInject, delay);
      }
    };
    tryInject();
  }

  private startPeriodicCheck(): void {
    if (this.injectionInterval !== null) return;
    this.injectionInterval = setInterval(() => {
      this.checkAndRestorePopover();
    }, 4000);
  }

  private checkAndRestorePopover(): void {
    if (!this.mcpPopoverContainer || !this.mcpPopoverContainer.isConnected) {
      this.injectMCPPopover();
    }
  }

  private removeMCPPopover(): void {
    if (this.mcpPopoverContainer) {
      this.mcpPopoverContainer.remove();
      this.mcpPopoverContainer = null;
    }
  }

  private injectMCPPopover(): boolean {
    try {
      if (this.mcpPopoverContainer && this.mcpPopoverContainer.isConnected) return true;

      const anchor = this.findOmnibarAnchor();
      if (!anchor) return false;

      const container = document.createElement('div');
      container.id = 'mcp-popover-container';
      container.style.display = 'inline-flex';
      container.style.alignItems = 'center';
      container.style.margin = '0 6px';
      container.style.zIndex = '1000';

      if (anchor.referenceNode && anchor.parent.contains(anchor.referenceNode)) {
        anchor.parent.insertBefore(container, anchor.referenceNode);
      } else {
        anchor.parent.appendChild(container);
      }
      this.mcpPopoverContainer = container;

      import('../../components/mcpPopover/mcpPopover')
        .then(({ MCPPopover }) => {
          import('react').then(React => {
            import('react-dom/client').then(ReactDOM => {
              if (!container.isConnected) return;
              const toggleStateManager = {
                getState: () => {
                  const uiState = useUIStore.getState();
                  return {
                    mcpEnabled: uiState.mcpEnabled ?? true,
                    autoInsert: uiState.preferences?.autoInsert ?? true,
                    autoSubmit: uiState.preferences?.autoSubmit ?? false,
                    autoExecute: uiState.preferences?.autoExecute ?? false,
                  };
                },
                setMCPEnabled: (enabled: boolean) => {
                  useUIStore.getState().setMCPEnabled(enabled, 'popover');
                  const sidebarManager = (window as any).activeSidebarManager;
                  if (sidebarManager) {
                    if (enabled) sidebarManager.show?.().catch(() => {});
                    else sidebarManager.hide?.().catch(() => {});
                  }
                  toggleStateManager.updateUI();
                },
                setAutoInsert: (enabled: boolean) => {
                  useUIStore.getState().updatePreferences({ autoInsert: enabled });
                  toggleStateManager.updateUI();
                },
                setAutoSubmit: (enabled: boolean) => {
                  useUIStore.getState().updatePreferences({ autoSubmit: enabled });
                  toggleStateManager.updateUI();
                },
                setAutoExecute: (enabled: boolean) => {
                  useUIStore.getState().updatePreferences({ autoExecute: enabled });
                  toggleStateManager.updateUI();
                },
                updateUI: () => {
                  container.dispatchEvent(
                    new CustomEvent('mcp:update-toggle-state', {
                      detail: { toggleState: toggleStateManager.getState() },
                    }),
                  );
                },
              };

              const root = ReactDOM.createRoot(container);
              // Omit adapterButtonConfig so MCPPopover uses its built-in rounded .mcp-main-button pill
              // (whose styles are automatically injected into the host ShadowRoot by useInjectStyles).
              root.render(
                React.createElement(MCPPopover, {
                  toggleStateManager: toggleStateManager as any,
                  adapterName: this.name,
                }),
              );
            });
          });
        })
        .catch(err => {
          logger.error('[GeminiEnterpriseAdapter] Error rendering MCPPopover:', err);
        });

      return true;
    } catch (error) {
      logger.error('[GeminiEnterpriseAdapter] Error injecting MCPPopover:', error);
      return false;
    }
  }
}
