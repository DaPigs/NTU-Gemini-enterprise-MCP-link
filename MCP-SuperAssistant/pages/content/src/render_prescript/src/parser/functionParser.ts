import type { FunctionInfo } from '../core/types';
import { extractLanguageTag } from './languageParser';
import { containsJSONFunctionCalls, extractJSONFunctionInfo } from './jsonFunctionParser';

const CDATA_START = '<![CDATA[';
const CDATA_END = ']]' + '>';
const STRUCTURAL_CDATA_CLOSE_RE = /\]\]\x3e(?=<!\[CDATA\[|\s*<\/(?:parameter|description|invoke|function_calls)\b)/g;

export const findStructuralCdataEnd = (content: string, cdataStart: number): number => {
  let cursor = cdataStart;
  while (cursor < content.length && content.startsWith(CDATA_START, cursor)) {
    const bodyStart = cursor + CDATA_START.length;
    STRUCTURAL_CDATA_CLOSE_RE.lastIndex = bodyStart;
    const match = STRUCTURAL_CDATA_CLOSE_RE.exec(content);
    if (!match) {
      return content.length;
    }
    cursor = match.index + CDATA_END.length;
  }
  return cursor;
};

const findCdataEnd = (content: string, cdataStart: number): number =>
  findStructuralCdataEnd(content, cdataStart);

const extractInvokeAttr = (attrText: string, attrName: 'name' | 'call_id'): string | null => {
  const re =
    attrName === 'name'
      ? /\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/
      : /\bcall_id\s*=\s*(?:"([^"]*)"|'([^']*)')/;
  const match = attrText.match(re);
  if (!match) return null;
  const [, dq, sq] = match;
  return dq ?? sq ?? null;
};

export const parseInvokeTagAttributes = (
  content: string,
): { name: string | null; callId: string | null } => {
  let i = 0;
  while (i < content.length) {
    const lt = content.indexOf('<', i);
    if (lt === -1) break;

    if (content.startsWith(CDATA_START, lt)) {
      i = findCdataEnd(content, lt);
      continue;
    }

    if (
      content.startsWith('<invoke', lt) &&
      lt + 7 < content.length &&
      /[\s>/]/.test(content.charAt(lt + 7))
    ) {
      const gt = content.indexOf('>', lt + 7);
      const attrText = gt === -1 ? content.slice(lt + 7) : content.slice(lt + 7, gt);
      return {
        name: extractInvokeAttr(attrText, 'name'),
        callId: extractInvokeAttr(attrText, 'call_id'),
      };
    }

    i = lt + 1;
  }

  return { name: null, callId: null };
};

interface XmlStructureSummary {
  hasFunctionCallsOpen: boolean;
  hasFunctionCallsClose: boolean;
  invokeSegments: Array<{ segment: string; isClosed: boolean }>;
  hasParameters: boolean;
  description: string | null;
}

const inspectXmlStructure = (content: string): XmlStructureSummary => {
  let hasFunctionCallsOpen = false;
  let hasFunctionCallsClose = false;
  let hasParameters = false;
  let description: string | null = null;
  const invokeSegments: Array<{ segment: string; isClosed: boolean }> = [];

  let currentInvokeStart = -1;
  let i = 0;

  while (i < content.length) {
    const lt = content.indexOf('<', i);
    if (lt === -1) break;

    if (content.startsWith(CDATA_START, lt)) {
      i = findCdataEnd(content, lt);
      continue;
    }

    if (content.startsWith('<!--', lt)) {
      const commentEnd = content.indexOf('-->', lt + 4);
      i = commentEnd === -1 ? content.length : commentEnd + 3;
      continue;
    }

    if (
      content.startsWith('<function_calls', lt) &&
      lt + 15 < content.length &&
      /[\s>]/.test(content.charAt(lt + 15))
    ) {
      hasFunctionCallsOpen = true;
      const gt = content.indexOf('>', lt + 15);
      i = gt === -1 ? content.length : gt + 1;
      continue;
    }

    if (
      content.startsWith('</function_calls', lt) &&
      lt + 16 < content.length &&
      /[\s>]/.test(content.charAt(lt + 16))
    ) {
      const gt = content.indexOf('>', lt + 16);
      if (gt !== -1) {
        hasFunctionCallsClose = true;
        i = gt + 1;
        continue;
      }
      break;
    }

    if (
      content.startsWith('<invoke', lt) &&
      (lt + 7 === content.length || /[\s>/]/.test(content.charAt(lt + 7)))
    ) {
      if (currentInvokeStart === -1) {
        currentInvokeStart = lt;
      }
      const gt = content.indexOf('>', lt + 7);
      if (gt === -1) {
        break;
      }
      const openSlice = content.slice(lt, gt + 1);
      if (/\/\s*>$/.test(openSlice)) {
        invokeSegments.push({
          segment: content.slice(currentInvokeStart, gt + 1),
          isClosed: true,
        });
        currentInvokeStart = -1;
      }
      i = gt + 1;
      continue;
    }

    if (
      content.startsWith('</invoke', lt) &&
      lt + 8 < content.length &&
      /[\s>]/.test(content.charAt(lt + 8))
    ) {
      const gt = content.indexOf('>', lt + 8);
      if (gt !== -1) {
        if (currentInvokeStart !== -1) {
          invokeSegments.push({
            segment: content.slice(currentInvokeStart, gt + 1),
            isClosed: true,
          });
          currentInvokeStart = -1;
        }
        i = gt + 1;
        continue;
      }
      break;
    }

    if (
      content.startsWith('<parameter', lt) &&
      (lt + 10 === content.length || /[\s>]/.test(content.charAt(lt + 10)))
    ) {
      hasParameters = true;
      i = lt + 10;
      continue;
    }

    if (description === null && content.startsWith('<description>', lt)) {
      const descEnd = content.indexOf('</description>', lt + 13);
      if (descEnd !== -1) {
        let rawDesc = content.slice(lt + 13, descEnd).trim();
        if (rawDesc.startsWith(CDATA_START) && rawDesc.endsWith(CDATA_END)) {
          rawDesc = rawDesc.slice(CDATA_START.length, -CDATA_END.length);
        }
        description = rawDesc || null;
        i = descEnd + 14;
        continue;
      }
    }

    i = lt + 1;
  }

  if (currentInvokeStart !== -1) {
    invokeSegments.push({
      segment: content.slice(currentInvokeStart),
      isClosed: false,
    });
  }

  return {
    hasFunctionCallsOpen,
    hasFunctionCallsClose,
    invokeSegments,
    hasParameters,
    description,
  };
};

export const splitXMLFunctionSegments = (content: string): string[] => {
  const langTagResult = extractLanguageTag(content.trim());
  const contentToExamine = langTagResult.content || content;
  return inspectXmlStructure(contentToExamine).invokeSegments.map(s => s.segment);
};

export const analyzeXMLSegment = (
  segment: string,
  hostStillStreaming = false,
): {
  functionName: string | null;
  callId: string | null;
  description: string | null;
  isComplete: boolean;
} => {
  const { name, callId } = parseInvokeTagAttributes(segment);
  const summary = inspectXmlStructure(segment);
  const isSegmentClosed =
    summary.invokeSegments.length > 0 && summary.invokeSegments.every(s => s.isClosed);

  return {
    functionName: name,
    callId,
    description: summary.description,
    isComplete: isSegmentClosed && !hostStillStreaming,
  };
};

export const containsFunctionCalls = (block: HTMLElement, isSiteGenerating?: boolean): FunctionInfo => {
  const content = block.textContent?.trim() || '';
  const result: FunctionInfo = {
    hasFunctionCalls: false,
    isComplete: false,
    hasInvoke: false,
    hasParameters: false,
    hasClosingTags: false,
    languageTag: null,
    detectedBlockType: null,
    partialTagDetected: false,
  };

  const jsonResult = containsJSONFunctionCalls(block);
  if (jsonResult.hasFunctionCalls) {
    const { description } = extractJSONFunctionInfo(content);
    return {
      ...jsonResult,
      description: description ?? undefined,
    };
  }

  if (
    !content.includes('<') &&
    !content.includes('<function_calls>') &&
    !content.includes('<invoke') &&
    !content.includes('</invoke>') &&
    !content.includes('<parameter')
  ) {
    return result;
  }

  const langTagResult = extractLanguageTag(content);
  if (langTagResult.tag) {
    result.languageTag = langTagResult.tag;
  }

  const contentToExamine = langTagResult.content || content;

  if (contentToExamine.includes('<function_calls') || contentToExamine.includes('<invoke')) {
    const xmlSummary = inspectXmlStructure(contentToExamine);
    const hasInvoke = xmlSummary.invokeSegments.length > 0;

    if (!xmlSummary.hasFunctionCallsOpen && !hasInvoke) {
      return result;
    }

    result.hasFunctionCalls = true;
    result.detectedBlockType = 'antml';
    result.hasInvoke = hasInvoke;
    result.hasParameters = xmlSummary.hasParameters;
    if (xmlSummary.description) {
      result.description = xmlSummary.description;
    }

    const [firstInvokeSeg] = xmlSummary.invokeSegments;
    if (firstInvokeSeg) {
      const { name } = parseInvokeTagAttributes(firstInvokeSeg.segment);
      if (name) {
        result.invokeName = name;
      }
    }

    const allInvokesClosed =
      hasInvoke && xmlSummary.invokeSegments.every(seg => seg.isClosed);

    result.hasClosingTags = xmlSummary.hasFunctionCallsOpen
      ? xmlSummary.hasFunctionCallsClose && (!hasInvoke || allInvokesClosed)
      : allInvokesClosed;

    let hostStillStreaming = false;
    if (result.hasClosingTags && typeof window !== 'undefined' && window.location.hostname.includes('vertexaisearch.cloud.google.com')) {
      const codeHost = block.parentElement;
      const streamingBadge = codeHost?.shadowRoot?.querySelector('.streaming-status');
      if (streamingBadge && (streamingBadge.textContent || '').trim().length > 0) {
        hostStillStreaming = true;
      } else if (isSiteGenerating !== undefined) {
        hostStillStreaming = isSiteGenerating;
      } else {
        const activeAdapter = (window as any).mcpAdapter;
        if (activeAdapter && typeof activeAdapter.isGenerating === 'function' && activeAdapter.isGenerating()) {
          hostStillStreaming = true;
        }
      }
    }

    result.isComplete = result.hasClosingTags && !hostStillStreaming;
  }

  return result;
};
