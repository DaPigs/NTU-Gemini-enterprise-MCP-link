import { CONFIG } from '../core/config';
import { renderFunctionResult, processedResultElements } from '../renderer/functionResult';
import { createLogger } from '@extension/shared/lib/logger';

// State for processing and observers

const logger = createLogger('FunctionResultObserver');

const isProcessing = false;
let functionResultObserver: MutationObserver | null = null;

/**
 * Process all function results in the document
 * @returns Number of processed function results
 */
export const processFunctionResults = (): number => {
  if (!CONFIG.function_result_selector || CONFIG.function_result_selector.length === 0) {
    return 0;
  }

  return checkForUnprocessedFunctionResults();
};

/**
 * Check for unprocessed function results in the document
 * @returns Number of processed function results
 */
export const checkForUnprocessedFunctionResults = (): number => {
  if (!CONFIG.function_result_selector || CONFIG.function_result_selector.length === 0) {
    return 0;
  }

  const targetElements = getTargetElements();
  let processedCount = 0;

  // Process each target element
  for (const element of targetElements) {
    if (!processedResultElements.has(element)) {
      const isProcessingRef = { current: isProcessing };
      const success = renderFunctionResult(element, isProcessingRef);
      if (success) {
        processedCount++;
      }
    }
  }

  if (CONFIG.debug && processedCount > 0) {
    logger.debug(`Processed ${processedCount} function results`);
  }

  return processedCount;
};

/**
 * Get all elements in the document that might contain function results
 * @returns Array of HTML elements
 */
const getTargetElements = (): HTMLElement[] => {
  if (!CONFIG.function_result_selector || CONFIG.function_result_selector.length === 0) {
    return [];
  }

  const elements: HTMLElement[] = [];

  // Get all elements matching the function result selectors
  for (const selector of CONFIG.function_result_selector) {
    try {
      // Handle standard CSS selector
      const matches = document.querySelectorAll(selector);
      for (const match of matches) {
        if (match instanceof HTMLElement) {
          elements.push(match);
        }
      }

      // If the selector contains multiple classes, also try to find elements by individual classes
      if (selector.includes('.') && selector.includes(' ')) {
        // This might be a complex selector with multiple classes
        handleComplexSelector(selector, elements);
      } else if (selector.startsWith('div.') && selector.split('.').length > 2) {
        // This is a div with multiple classes like 'div.class1.class2.class3'
        handleMultiClassSelector(selector, elements);
      }
    } catch (e) {
      logger.error(`Invalid selector: ${selector}`, e);
      // Try alternative approach for complex selectors
      if (selector.includes('.')) {
        handleFallbackSelector(selector, elements);
      }
    }
  }

  return elements;
};

/**
 * Handle a complex selector with multiple parts
 * @param selector The complex CSS selector
 * @param elements Array to add found elements to
 */
const handleComplexSelector = (selector: string, elements: HTMLElement[]): void => {
  // Split by spaces to get individual parts
  const parts = selector.split(' ');

  // Start with all elements matching the first part
  let currentMatches: Element[] = Array.from(document.querySelectorAll(parts[0]));

  // For each subsequent part, filter the matches
  for (let i = 1; i < parts.length; i++) {
    const nextPart = parts[i];
    const nextMatches: Element[] = [];

    for (const match of currentMatches) {
      // Find children matching the next part
      const children = match.querySelectorAll(nextPart);
      children.forEach(child => nextMatches.push(child));
    }

    currentMatches = nextMatches;
  }

  // Add the final matches to the elements array
  for (const match of currentMatches) {
    if (match instanceof HTMLElement && !elements.includes(match)) {
      elements.push(match);
    }
  }
};

/**
 * Handle a selector with multiple classes on a single element
 * @param selector The multi-class selector (e.g., 'div.class1.class2.class3')
 * @param elements Array to add found elements to
 */
const handleMultiClassSelector = (selector: string, elements: HTMLElement[]): void => {
  // Parse the selector to get element type and classes
  const [elementType, ...classNames] = selector.split('.');

  // Find all elements of the specified type
  const allElements = document.querySelectorAll(elementType);

  // Filter elements that have all the specified classes
  for (const element of allElements) {
    if (classNames.every(className => element.classList.contains(className))) {
      if (element instanceof HTMLElement && !elements.includes(element)) {
        elements.push(element);
      }
    }
  }
};

/**
 * Fallback method for handling selectors that might be causing errors
 * @param selector The problematic selector
 * @param elements Array to add found elements to
 */
const handleFallbackSelector = (selector: string, elements: HTMLElement[]): void => {
  if (CONFIG.debug) {
    logger.debug(`Using fallback method for selector: ${selector}`);
  }

  // Try to extract the element type and classes
  const match = selector.match(/^([a-z]+)\.(.*)/i);
  if (!match) return;

  const [, elementType, classesStr] = match;
  const classes = classesStr.split('.');

  // Find all elements of the specified type
  const allElements = document.querySelectorAll(elementType);

  // Check each element for the required classes
  for (const element of allElements) {
    // For complex selectors, we'll be more lenient and match if ANY of the classes match
    const hasAnyClass = classes.some(cls => element.classList.contains(cls));

    if (hasAnyClass && element instanceof HTMLElement && !elements.includes(element)) {
      elements.push(element);
    }
  }
};

/**
 * Handle DOM changes by checking for new function results
 */
// Runs inside a microtask-coalesced pass (before paint) so hydration bursts don't rescan N times.
let resultScanQueued = false;
const handleDomChanges = (): void => {
  if (resultScanQueued) return;
  resultScanQueued = true;
  queueMicrotask(() => {
    resultScanQueued = false;
    processFunctionResults();
  });
};

/**
 * Start direct monitoring of content for function results
 */
export const startFunctionResultMonitoring = (): void => {
  // Gemini Enterprise renders user bubbles inside nested open ShadowRoots handled by GeminiEnterpriseHud;
  // light-DOM document.body characterData observation only adds overhead during composer paste/flush.
  if (typeof window !== 'undefined' && window.location.hostname.includes('vertexaisearch.cloud.google.com')) {
    return;
  }

  if (!CONFIG.function_result_selector || CONFIG.function_result_selector.length === 0) {
    if (CONFIG.debug) {
      logger.debug('Function result monitoring disabled: no selectors configured');
    }
    return;
  }

  if (functionResultObserver) {
    stopFunctionResultMonitoring();
  }

  if (CONFIG.debug) {
    logger.debug('Starting function result monitoring');
  }

  // Initial processing
  processFunctionResults();

  // Create a new mutation observer
  functionResultObserver = new MutationObserver(mutations => {
    let shouldProcess = false;
    let potentialFunctionResult = false;

    // Check if any mutation might contain a function result
    for (let i = 0; i < mutations.length; i++) {
      const mutation = mutations[i];
      const t = mutation.target;
      const targetEl = t.nodeType === Node.ELEMENT_NODE ? (t as Element) : t.parentElement;
      if (
        targetEl &&
        (targetEl.tagName === 'STYLE' ||
          targetEl.closest(
            '.function-block, .ProseMirror, [contenteditable="true"], #mcp-input-chips-host, #mcp-input-chips-overlay, #ge-tool-log-host, #mcp-sidebar-shadow-host, #ge-ios-widget',
          ))
      ) {
        continue;
      }

      if (mutation.type === 'childList') {
        for (let j = 0; j < mutation.addedNodes.length; j++) {
          const node = mutation.addedNodes[j];
          if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node as Element;
            if (element.tagName === 'STYLE' || element.classList.contains('function-block')) continue;

            // Short-circuit; querySelector stops at the first match and avoids reading textContent on huge subtrees.
            const matchesOrContains = (selector: string): boolean => {
              try {
                return element.matches(selector) || element.querySelector(selector) !== null;
              } catch {
                return false;
              }
            };
            const matchedSelector = CONFIG.function_result_selector?.some(matchesOrContains);
            if (matchedSelector) {
              potentialFunctionResult = true;
              shouldProcess = true;
              break;
            }
            if (element.childElementCount === 0) {
              const text = element.textContent || '';
              if (text.includes('<function_result') || text.includes('</function_result>')) {
                potentialFunctionResult = true;
                shouldProcess = true;
                break;
              }
            }
          } else if (node.nodeType === Node.TEXT_NODE) {
            const textContent = node.textContent || '';
            if (textContent.includes('<function_result') || textContent.includes('</function_result>')) {
              potentialFunctionResult = true;
              shouldProcess = true;
              break;
            }
          }
        }
      } else if (mutation.type === 'characterData') {
        const textContent = mutation.target.textContent || '';
        if (textContent.includes('<function_result') || textContent.includes('</function_result>')) {
          potentialFunctionResult = true;
          shouldProcess = true;
        }
      }

      if (shouldProcess) break;
    }

    if (shouldProcess) {
      if (potentialFunctionResult && CONFIG.debug) {
        logger.debug('Potential function result detected, processing DOM changes');
      }
      handleDomChanges();
    }
  });

  // Configure the observer to watch for changes to the document
  functionResultObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  if (CONFIG.debug) {
    logger.debug('Function result monitoring started');
  }
};

/**
 * Stop direct monitoring of content for function results
 */
export const stopFunctionResultMonitoring = (): void => {
  if (functionResultObserver) {
    functionResultObserver.disconnect();
    functionResultObserver = null;

    if (CONFIG.debug) {
      logger.debug('Function result monitoring stopped');
    }
  }
};

/**
 * Initialize the observer for function results
 */
export const initializeFunctionResultObserver = (): void => {
  if (!CONFIG.function_result_selector || CONFIG.function_result_selector.length === 0) {
    if (CONFIG.debug) {
      logger.debug('Function result observer not initialized: no selectors configured');
    }
    return;
  }

  startFunctionResultMonitoring();
};
