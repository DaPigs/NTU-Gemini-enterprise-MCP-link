import { BaseAdapterPlugin } from './base.adapter';
import type { AdapterCapability, PluginContext, ChipAnchors } from '../plugin-types';
import { adapterConfigManager, type AdapterConfig } from './defaultConfigs';
import { createLogger } from '@extension/shared/lib/logger';
import { inputChips } from '../../services/input-chips';

const logger = createLogger('GeminiEnterpriseAdapter');

/**
 * Specialized Adapter for Google Cloud Gemini Enterprise (vertexaisearch.cloud.google.com)
 *
 * Key engineering guarantees:
 * 1. Traverses nested open Lit/Web-Component ShadowRoots (7+ levels deep).
 * 2. Inserts plain text into inner ProseMirror editor without \n\n paragraph doubling.
 * 3. Waits for Lit to morph the idle Microphone button into the active Submit button
 *    and clicks the inner shadow <button> (with Enter KeyboardEvent fallback).
 * 4. Exposes isGenerating() via Stop-button visibility check across ShadowRoots.
 * 5. Coexists cleanly alongside ntu-gemini-auto-approve.user.js (no duplicate keep-alive/alerts).
 */
export class GeminiEnterpriseAdapter extends BaseAdapterPlugin {
  readonly name = 'GeminiEnterpriseAdapter';
  readonly version = '1.0.0';
  readonly hostnames = ['vertexaisearch.cloud.google.com'];
  readonly capabilities: AdapterCapability[] = [
    'text-insertion',
    'form-submission',
    'dom-manipulation',
  ];

  private config: AdapterConfig | null = null;
  private lastUrl: string = '';
  private urlCheckInterval: ReturnType<typeof setInterval> | null = null;
  private popoverCheckInterval: ReturnType<typeof setInterval> | null = null;
  private mcpPopoverContainer: HTMLElement | null = null;
  private mcpPopoverRoot: any = null;
  private isInjectingPopover: boolean = false;

  private static readonly STOP_SELECTOR = 'button[aria-label="Stop"], [data-aria-label="Stop"]';
  private static readonly SUBMIT_SELECTOR = '[data-aria-label="Submit"], button[aria-label="Submit"]';
  private static readonly COMPOSER_HOST_SELECTOR = '#agent-search-prosemirror-editor, ucs-prosemirror-editor';
  private static readonly PROSEMIRROR_SELECTOR = '.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"]';

  async initialize(context: PluginContext): Promise<void> {
    if (this.currentStatus === 'initializing' || this.currentStatus === 'active') {
      return;
    }
    await super.initialize(context);
    this.lastUrl = window.location.href;
    this.setupUrlTracking();

    try {
      adapterConfigManager.initialize(this.context);
      this.config = await adapterConfigManager.getAdapterConfig('gemini-enterprise');
    } catch (error) {
      logger.warn('[GeminiEnterpriseAdapter] Failed to load adapter config, using built-in selectors:', error);
      this.config = null;
    }
  }

  async activate(): Promise<void> {
    if (this.currentStatus === 'active') return;
    await super.activate();
    logger.debug('[GeminiEnterpriseAdapter] Activated on', window.location.href);

    this.setupPopoverIntegration();

    this.context.eventBus.emit('adapter:activated', {
      pluginName: this.name,
      timestamp: Date.now(),
    });
  }

  async deactivate(): Promise<void> {
    if (this.currentStatus === 'inactive' || this.currentStatus === 'disabled') return;
    await super.deactivate();
    this.cleanupPopoverIntegration();
    inputChips.teardown();

    this.context.eventBus.emit('adapter:deactivated', {
      pluginName: this.name,
      timestamp: Date.now(),
    });
  }

  async cleanup(): Promise<void> {
    await super.cleanup();
    if (this.urlCheckInterval) {
      clearInterval(this.urlCheckInterval);
      this.urlCheckInterval = null;
    }
    this.cleanupPopoverIntegration();
    inputChips.teardown();
  }

  isSupported(): boolean {
    const host = window.location.hostname.toLowerCase();
    return host === 'vertexaisearch.cloud.google.com' || host.endsWith('.vertexaisearch.cloud.google.com');
  }

  /**
   * Walk open ShadowRoots recursively to collect matching elements.
   */
  private queryAllDeep<T extends Element = HTMLElement>(
    selector: string,
    root: Document | ShadowRoot | Element = document,
  ): T[] {
    const results: T[] = [];
    const seen = new Set<Element>();
    const visit = (node: Document | ShadowRoot | Element) => {
      try {
        const matched = node.querySelectorAll<T>(selector);
        for (const m of Array.from(matched)) {
          if (!seen.has(m)) {
            seen.add(m);
            results.push(m);
          }
        }
      } catch {
        // Ignore invalid selector on intermediate root
      }
      const all = node.querySelectorAll('*');
      for (const el of Array.from(all)) {
        if (el.shadowRoot && el.id !== 'mcp-sidebar-shadow-host') {
          visit(el.shadowRoot);
        }
      }
    };
    visit(root);
    return results;
  }

  private composedParent(el: Element | null): Element | null {
    if (!el) return null;
    if ((el as HTMLElement).assignedSlot) return (el as HTMLElement).assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  }

  private isElementVisible(el: Element | null): boolean {
    if (!el || !el.isConnected) return false;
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

  /**
   * True while Gemini Enterprise is actively streaming/thinking or running built-in tools.
   */
  public isGenerating(): boolean {
    const stops = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.STOP_SELECTOR);
    return stops.some(btn => this.isElementVisible(btn));
  }

  /**
   * Locate the inner contenteditable .ProseMirror inside ucs-prosemirror-editor.shadowRoot
   */
  private findProseMirrorEditor(explicitTarget?: HTMLElement): HTMLElement | null {
    if (explicitTarget) {
      if (explicitTarget.matches?.('[contenteditable="true"]')) return explicitTarget;
      const inner = explicitTarget.shadowRoot?.querySelector<HTMLElement>('[contenteditable="true"]')
        ?? explicitTarget.querySelector<HTMLElement>('[contenteditable="true"]');
      if (inner) return inner;
    }

    // Prefer inner ProseMirror inside #agent-search-prosemirror-editor shadowRoot
    const hosts = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.COMPOSER_HOST_SELECTOR);
    for (const host of hosts) {
      const root = host.shadowRoot || host;
      const pm = root.querySelector<HTMLElement>(GeminiEnterpriseAdapter.PROSEMIRROR_SELECTOR);
      if (pm && this.isElementVisible(pm)) {
        return pm;
      }
    }

    const candidates = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.PROSEMIRROR_SELECTOR);
    return candidates.find(el => this.isElementVisible(el)) || candidates[0] || null;
  }

  private readEditorPlainText(editor: HTMLElement): string {
    const clone = editor.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.placeholder, .ProseMirror-widget, [aria-hidden="true"]').forEach(n => n.remove());
    return (clone.innerText ?? clone.textContent ?? '').replace(/\u200b/g, '').trim();
  }

  /**
   * Insert plain text into ProseMirror preserving single \n newlines without \n\n doubling,
   * and trigger genuine ProseMirror transactions so Lit swaps Microphone -> Submit.
   */
  async insertText(
    text: string,
    options?: {
      targetElement?: HTMLElement;
      source?: 'instructions' | 'tool-result' | 'capture' | 'tab-content' | 'unknown';
      label?: string;
    },
  ): Promise<boolean> {
    if (inputChips.tryCapture(this, text, options)) {
      this.emitExecutionCompleted('insertText', { length: text.length }, { success: true, method: 'chip-capture' });
      return true;
    }

    const normalized = text.replace(/\r\n/g, '\n');
    const editor = this.findProseMirrorEditor(options?.targetElement);
    if (!editor) {
      logger.error('[GeminiEnterpriseAdapter] Could not find ProseMirror editor inside Shadow DOM');
      this.emitExecutionFailed('insertText', 'ProseMirror chat input not found');
      return false;
    }

    try {
      const existing = this.readEditorPlainText(editor);
      const payload = existing ? `\n${normalized}` : normalized;

      editor.focus();

      // Place caret at the end of the ProseMirror editor
      try {
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } catch {
        // Ignore selection range errors across shadow boundary in older Chromium builds
      }

      let inserted = false;

      // Strategy 1: Synthetic ClipboardEvent('paste') with text/plain ONLY (no text/html).
      // ProseMirror handles text/plain paste natively into its document state without doubling \n!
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
        // If ProseMirror intercepted and prevented default, verify text landed
        const afterPaste = this.readEditorPlainText(editor);
        if (pasteEvt.defaultPrevented && afterPaste.length > existing.length) {
          inserted = true;
        }
      } catch (pasteErr) {
        logger.debug('[GeminiEnterpriseAdapter] ClipboardEvent paste fallback:', pasteErr);
      }

      // Strategy 2: document.execCommand('insertText') — triggers native beforeinput + input in Chromium
      if (!inserted) {
        try {
          const ok = document.execCommand('insertText', false, payload);
          const afterExec = this.readEditorPlainText(editor);
          if (ok && afterExec.length > existing.length) {
            inserted = true;
          }
        } catch (execErr) {
          logger.debug('[GeminiEnterpriseAdapter] execCommand insertText fallback:', execErr);
        }
      }

      // Strategy 3: Direct single-<p> + <br> DOM construction (zero <p>-per-line \n\n doubling!) + InputEvent
      if (!inserted) {
        const fullText = existing ? `${existing}\n${normalized}` : normalized;
        while (editor.firstChild) {
          editor.removeChild(editor.firstChild);
        }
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
        if (lines.length === 0 || fullText.endsWith('\n')) {
          const trailingBr = document.createElement('br');
          trailingBr.className = 'ProseMirror-trailingBreak';
          p.appendChild(trailingBr);
        }
        editor.appendChild(p);
        editor.dispatchEvent(
          new InputEvent('beforeinput', {
            inputType: 'insertText',
            data: payload,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
        editor.dispatchEvent(
          new InputEvent('input', {
            inputType: 'insertText',
            data: payload,
            bubbles: true,
            composed: true,
          }),
        );
      }

      this.emitExecutionCompleted('insertText', { length: normalized.length }, { success: true });
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      logger.error('[GeminiEnterpriseAdapter] Error inserting text:', msg);
      this.emitExecutionFailed('insertText', msg);
      return false;
    }
  }

  /**
   * Wait up to 800ms for Lit to swap .send-button.microphone -> Submit button, then click its inner <button>.
   * Also waits briefly if a previous turn is just finishing its Stop state.
   */
  async submitForm(_options?: { formElement?: HTMLFormElement }): Promise<boolean> {
    await inputChips.flushBeforeSubmit(this);

    // If Stop button is still briefly mounted at tail end of stream, wait up to 1.5s for it to clear
    const stopWaitDeadline = Date.now() + 1500;
    while (this.isGenerating() && Date.now() < stopWaitDeadline) {
      await new Promise(r => setTimeout(r, 100));
    }

    const findClickableSubmit = (): HTMLElement | null => {
      const candidates = this.queryAllDeep<HTMLElement>(GeminiEnterpriseAdapter.SUBMIT_SELECTOR);
      for (const candidate of candidates) {
        // Ignore confirmation-card Send buttons; only target omnibar Submit
        if (candidate.closest('.session-request-info-container')) continue;
        const innerBtn = (candidate.shadowRoot?.querySelector('button') as HTMLButtonElement | null) || candidate;
        const isDisabled =
          (candidate as HTMLButtonElement).disabled ||
          candidate.hasAttribute('disabled') ||
          candidate.getAttribute('aria-disabled') === 'true' ||
          (innerBtn as HTMLButtonElement).disabled ||
          innerBtn.hasAttribute('disabled') ||
          innerBtn.getAttribute('aria-disabled') === 'true';
        if (!isDisabled && this.isElementVisible(innerBtn)) {
          return innerBtn;
        }
      }
      return null;
    };

    // Poll via rAF / 50ms intervals up to 800ms for Lit to morph Microphone -> Submit
    let submitBtn = findClickableSubmit();
    const deadline = Date.now() + 800;
    while (!submitBtn && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 50));
      submitBtn = findClickableSubmit();
    }

    if (submitBtn) {
      try {
        submitBtn.click();
        this.emitExecutionCompleted('submitForm', {}, { success: true, method: 'shadowSubmitButton.click' });
        return true;
      } catch (err) {
        logger.warn('[GeminiEnterpriseAdapter] Submit button click threw, falling back to Enter key:', err);
      }
    }

    // Fallback: Dispatch plain Enter keydown on ProseMirror editor
    const editor = this.findProseMirrorEditor();
    if (editor) {
      editor.focus();
      const enterInit: KeyboardEventInit = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
        composed: true,
      };
      editor.dispatchEvent(new KeyboardEvent('keydown', enterInit));
      editor.dispatchEvent(new KeyboardEvent('keyup', enterInit));
      this.emitExecutionCompleted('submitForm', {}, { success: true, method: 'ProseMirror.Enter' });
      return true;
    }

    this.emitExecutionFailed('submitForm', 'Submit button and ProseMirror editor not found');
    return false;
  }

  private setupUrlTracking(): void {
    if (this.urlCheckInterval) return;
    this.urlCheckInterval = setInterval(() => {
      const currentUrl = window.location.href;
      if (currentUrl !== this.lastUrl) {
        const prev = this.lastUrl;
        this.lastUrl = currentUrl;
        this.onPageChanged?.(currentUrl, prev);
      }
    }, 1000);
  }


  getChipAnchors(): ChipAnchors | null {
    const editor = this.findProseMirrorEditor();
    if (!editor) return null;

    // Anchor the chip bar just above the ProseMirror editor or inside its host wrapper
    let hostOrParent: HTMLElement | null = editor.parentElement;
    const editorRoot = editor.getRootNode();
    if (editorRoot instanceof ShadowRoot && editorRoot.host instanceof HTMLElement) {
      hostOrParent = editorRoot.host.parentElement || (editor.parentElement as HTMLElement | null);
    }
    if (!hostOrParent) return null;

    return {
      input: editor,
      container: hostOrParent,
      submitButtonSelector: GeminiEnterpriseAdapter.SUBMIT_SELECTOR,
    };
  }

  private isPopoverMounted(): boolean {
    return !!this.mcpPopoverContainer && this.mcpPopoverContainer.isConnected;
  }

  private findPopoverInsertionPoint(): { container: HTMLElement; insertBefore: Node | null } | null {
    // Strategy 1: Place right after the left-hand composer action icons (+ / tools / extensions)
    // or right before the model selector / microphone button in Gemini Enterprise's omnibar row.
    const micOrSubmit = this.queryAllDeep<HTMLElement>(
      '.send-button, [data-aria-label="Use microphone"], button[aria-label="Use microphone"], [data-aria-label="Submit"], button[aria-label="Submit"]',
    ).find(el => !el.closest('.session-request-info-container') && this.isElementVisible(el));

    if (micOrSubmit) {
      // Walk up inside the omnibar ShadowRoot to find the horizontal toolbar row
      let cur: HTMLElement | null = micOrSubmit;
      for (let i = 0; i < 5 && cur; i++) {
        const parent = cur.parentElement;
        if (!parent) break;
        const style = window.getComputedStyle(parent);
        if (
          (style.display === 'flex' || style.display === 'inline-flex') &&
          style.flexDirection.startsWith('row') &&
          parent.children.length >= 2
        ) {
          return { container: parent, insertBefore: cur };
        }
        cur = parent;
      }
      if (micOrSubmit.parentElement) {
        return { container: micOrSubmit.parentElement, insertBefore: micOrSubmit };
      }
    }

    // Strategy 2: Fallback to container around #agent-search-prosemirror-editor
    const editor = this.findProseMirrorEditor();
    if (editor) {
      const root = editor.getRootNode();
      const host = root instanceof ShadowRoot ? (root.host as HTMLElement) : editor;
      if (host?.parentElement) {
        return { container: host.parentElement, insertBefore: host.nextSibling };
      }
    }

    return null;
  }

  private createToggleStateManager() {
    const context = this.context;
    const self = this;

    const stateManager = {
      getState: () => {
        try {
          const uiState = context?.stores?.ui;
          const prefs = uiState?.preferences;
          return {
            mcpEnabled: uiState?.mcpEnabled ?? true,
            autoInsert: prefs?.autoInsert ?? false,
            autoSubmit: prefs?.autoSubmit ?? false,
            autoExecute: prefs?.autoExecute ?? false,
          };
        } catch {
          return {
            mcpEnabled: true,
            autoInsert: false,
            autoSubmit: false,
            autoExecute: false,
          };
        }
      },
      setMCPEnabled: (enabled: boolean) => {
        try {
          context?.stores?.ui?.setMCPEnabled?.(enabled, 'mcp-popover-toggle');
          const sidebarManager = (window as any).activeSidebarManager;
          if (sidebarManager) {
            if (enabled) sidebarManager.show?.().catch(() => {});
            else sidebarManager.hide?.().catch(() => {});
          }
        } catch (err) {
          logger.error('[GeminiEnterpriseAdapter] Error toggling MCP state:', err);
        }
        stateManager.updateUI();
      },
      setAutoInsert: (enabled: boolean) => {
        context?.stores?.ui?.updatePreferences?.({ autoInsert: enabled });
        stateManager.updateUI();
      },
      setAutoSubmit: (enabled: boolean) => {
        context?.stores?.ui?.updatePreferences?.({ autoSubmit: enabled });
        stateManager.updateUI();
      },
      setAutoExecute: (enabled: boolean) => {
        context?.stores?.ui?.updatePreferences?.({ autoExecute: enabled });
        stateManager.updateUI();
      },
      updateUI: () => {
        if (self.mcpPopoverContainer) {
          self.mcpPopoverContainer.dispatchEvent(
            new CustomEvent('mcp:update-toggle-state', {
              detail: { toggleState: stateManager.getState() },
            }),
          );
        }
      },
    };

    return stateManager;
  }

  private injectMCPPopover(): void {
    if (this.isPopoverMounted() || this.isInjectingPopover) return;
    const target = this.findPopoverInsertionPoint();
    if (!target) return;

    this.isInjectingPopover = true;
    try {
      const reactContainer = document.createElement('div');
      reactContainer.id = 'mcp-popover-container';
      reactContainer.style.display = 'inline-flex';
      reactContainer.style.alignItems = 'center';
      reactContainer.style.margin = '0 6px';
      reactContainer.style.verticalAlign = 'middle';
      reactContainer.style.zIndex = '20';

      if (target.insertBefore && target.insertBefore.parentNode === target.container) {
        target.container.insertBefore(reactContainer, target.insertBefore);
      } else {
        target.container.appendChild(reactContainer);
      }

      this.mcpPopoverContainer = reactContainer;

      Promise.all([
        import('react'),
        import('react-dom/client'),
        import('../../components/mcpPopover/mcpPopover'),
      ])
        .then(([React, ReactDOM, { MCPPopover }]) => {
          if (!reactContainer.isConnected) {
            this.isInjectingPopover = false;
            return;
          }
          const toggleStateManager = this.createToggleStateManager();
          const root = ReactDOM.createRoot(reactContainer);
          this.mcpPopoverRoot = root;
          root.render(
            React.createElement(MCPPopover, {
              toggleStateManager,
              adapterName: this.name,
            }),
          );
          logger.debug('[GeminiEnterpriseAdapter] Mounted MCPPopover inside Shadow DOM omnibar');
        })
        .catch(err => {
          logger.error('[GeminiEnterpriseAdapter] Failed to render MCPPopover:', err);
          reactContainer.remove();
          if (this.mcpPopoverContainer === reactContainer) {
            this.mcpPopoverContainer = null;
          }
        })
        .finally(() => {
          this.isInjectingPopover = false;
        });
    } catch (err) {
      this.isInjectingPopover = false;
      logger.error('[GeminiEnterpriseAdapter] Popover container injection error:', err);
    }
  }

  private setupPopoverIntegration(): void {
    this.injectMCPPopover();
    if (!this.popoverCheckInterval) {
      this.popoverCheckInterval = setInterval(() => {
        if (!this.isPopoverMounted()) {
          this.injectMCPPopover();
        }
      }, 1500);
    }
  }

  private cleanupPopoverIntegration(): void {
    if (this.popoverCheckInterval) {
      clearInterval(this.popoverCheckInterval);
      this.popoverCheckInterval = null;
    }
    try {
      this.mcpPopoverRoot?.unmount?.();
    } catch {
      // Ignore unmount errors
    }
    this.mcpPopoverRoot = null;
    this.mcpPopoverContainer?.remove();
    this.mcpPopoverContainer = null;
    this.isInjectingPopover = false;
  }

  onPageChanged?(url: string, _oldUrl?: string): void {
    this.context?.eventBus.emit('app:site-changed', {
      site: url,
      hostname: window.location.hostname,
    });
    setTimeout(() => {
      if (!this.isPopoverMounted()) {
        this.injectMCPPopover();
      }
    }, 300);
  }

  private emitExecutionCompleted(toolName: string, parameters: any, result: any): void {
    this.context?.eventBus.emit('tool:execution-completed', {
      execution: {
        id: `gemini-ent-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        toolName,
        parameters,
        result,
        timestamp: Date.now(),
        status: 'success',
      },
    });
  }

  private emitExecutionFailed(toolName: string, error: string): void {
    this.context?.eventBus.emit('tool:execution-failed', {
      toolName,
      error,
      callId: `gemini-ent-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    });
  }
}
