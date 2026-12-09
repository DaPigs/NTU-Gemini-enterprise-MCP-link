import type { AdapterConfig } from './types';

/**
 * Default configuration for Gemini Enterprise (vertexaisearch.cloud.google.com)
 */
export const GEMINI_ENTERPRISE_DEFAULT_CONFIG: AdapterConfig = {
  selectors: {
    chatInput: '#agent-search-prosemirror-editor, .ProseMirror[contenteditable="true"]',
    submitButton: '[data-aria-label="Submit"], button[aria-label="Submit"]',
    fileUploadButton: '[data-aria-label="Add files"], button[aria-label="Add files"]',
    fileInput: 'input[type="file"]',
    mainPanel: '#main-panel, ucs-results, main',
    dropZone: '#agent-search-prosemirror-editor, .ProseMirror[contenteditable="true"], ucs-search-bar',
    filePreview: '.file-preview, .attachment-preview',
    buttonInsertionContainer: '.bottom-search-container, .form-elements',
    fallbackInsertion: 'form.omnibar, .search-bar-container',
    newChatButton: '[data-aria-label*="New"], button[aria-label*="New"]',
    conversationHistory: 'ucs-conversation',
    conversationItem: 'div.turn',
    messageContainer: 'div.turn, ucs-summary',
    userMessage: 'div.query, .user-query, ucs-query',
    aiMessage: 'ucs-summary, ucs-response-markdown',
    loadingIndicator: 'button[aria-label="Stop"], [data-aria-label="Stop"]',
    typingIndicator: '.streaming-status, button[aria-label="Stop"], [data-aria-label="Stop"]',
    errorMessage: '.error-message, .alert-error',
    retryButton: 'button[aria-label*="Retry"], [data-aria-label*="Retry"]',
  },
  ui: {
    typing: {
      minDelay: 10,
      maxDelay: 30,
      characterDelay: 2,
    },
    animations: {
      fadeIn: 200,
      slideIn: 200,
      buttonPress: 100,
    },
    retry: {
      maxAttempts: 5,
      baseDelay: 200,
      maxDelay: 2000,
    },
    fileUpload: {
      maxSize: 52428800,
      allowedTypes: ['text/plain', 'text/csv', 'application/pdf'],
      timeout: 30000,
    },
    polling: {
      elementWait: 50,
      statusCheck: 500,
      configRefresh: 300000,
    },
  },
  features: {
    textInsertion: true,
    formSubmission: true,
    fileAttachment: false,
    enhancedUi: true,
    animations: true,
    lazyLoading: true,
    caching: true,
    darkModeSupport: true,
    highContrast: true,
    screenReader: true,
    keyboardNavigation: true,
    voiceInput: false,
    smartRetry: true,
    aiAssistance: false,
    contextAwareness: false,
    multimodalSupport: false,
    preloading: false,
    customThemes: false,
  },
  version: '1.0.0',
  lastUpdated: new Date().toISOString(),
  schemaVersion: 1,
};

export default GEMINI_ENTERPRISE_DEFAULT_CONFIG;
