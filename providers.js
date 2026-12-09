'use strict';

// Shared provider catalog and OpenAI-compatible grammar-fix client.
// Loaded in background.js (via importScripts), popup.js (<script>), and Node tests.
(() => {
const FG_PROVIDERS = {
  local: {
    id: 'local',
    name: 'On-device AI (Free & Private)',
    needsKey: false,
    needsUrl: false,
    endpoint: '',
    defaultModel: '',
    keyHint: '',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    needsKey: true,
    needsUrl: false,
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    keyHint: 'sk-...',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    needsKey: true,
    needsUrl: false,
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'google/gemini-2.5-flash',
    keyHint: 'sk-or-...',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    needsKey: true,
    needsUrl: false,
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    keyHint: 'gsk_...',
  },
  custom: {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    needsKey: false,
    needsUrl: true,
    endpoint: 'http://localhost:11434/v1/chat/completions',
    defaultModel: 'llama3.2',
    keyHint: 'Optional API key',
  },
};

const FG_GRAMMAR_SYSTEM_PROMPT = `You are a strict grammar and spelling corrector.
Fix ONLY spelling, grammar, and punctuation errors in the user's text.
Keep the exact meaning, tone, language, line breaks, and wording wherever it is already grammatical.
Never translate, never paraphrase for style, never add explanations, labels, quotes, or markdown fences.
If the text has no errors, return it unchanged.
Return ONLY the corrected text.`;

const FG_EXTERNAL_TIMEOUT_MS = 20000;
const FG_MAX_TEXT_CHARS = 4000;

function resolveProviderConfig(settings = {}) {
  const id = FG_PROVIDERS[settings.provider] ? settings.provider : 'local';
  const preset = FG_PROVIDERS[id];
  const endpoint = id === 'custom'
    ? String(settings.customEndpoint || '').trim() || preset.endpoint
    : preset.endpoint;
  const model = String(settings.model || '').trim() || preset.defaultModel;
  const apiKey = String(settings.apiKey || '').trim();
  return { id, preset, endpoint, model, apiKey };
}

function originPatternForUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.protocol === 'http:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      return null;
    }
    return `${u.protocol}//${u.host}/*`;
  } catch {
    return null;
  }
}

function cleanModelOutput(raw) {
  let text = String(raw || '').trim();
  // Strip outer markdown code fence if a model wraps the reply
  const fence = text.match(/^```(?:\w+)?\n([\s\S]*?)\n```$/);
  if (fence) text = fence[1].trim();
  // Strip matching outer double quotes only when the whole response is wrapped
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"') && !text.slice(1, -1).includes('"')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function buildExternalPayload(text, model) {
  const bounded = String(text || '').slice(0, FG_MAX_TEXT_CHARS);
  return {
    model,
    temperature: 0,
    messages: [
      { role: 'system', content: FG_GRAMMAR_SYSTEM_PROMPT },
      { role: 'user', content: bounded },
    ],
  };
}

function parseExternalResponse(json) {
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Provider returned an empty response.');
  }
  return cleanModelOutput(content);
}

async function callExternalGrammarAPI(text, settings, fetchImpl = globalThis.fetch) {
  const cfg = resolveProviderConfig(settings);
  if (cfg.id === 'local') throw new Error('Local provider selected.');
  if (!originPatternForUrl(cfg.endpoint)) {
    throw new Error('Endpoint must use HTTPS (or http://localhost).');
  }
  if (cfg.preset.needsKey && !cfg.apiKey) {
    throw new Error(`Enter your ${cfg.preset.name} API key in the Fix Grammar popup.`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FG_EXTERNAL_TIMEOUT_MS);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetchImpl(cfg.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildExternalPayload(text, cfg.model)),
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson?.error?.message || errJson?.message || '';
      } catch { /* ignore */ }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`${cfg.preset.name} rejected the API key (${res.status}).`);
      }
      if (res.status === 429) {
        throw new Error(`${cfg.preset.name} rate limit reached (429). Try again shortly.`);
      }
      throw new Error(`${cfg.preset.name} error (${res.status})${detail ? `: ${detail.slice(0, 120)}` : ''}`);
    }
    const json = await res.json();
    return parseExternalResponse(json);
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`${cfg.preset.name} timed out after ${FG_EXTERNAL_TIMEOUT_MS / 1000}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.FixGrammarProviders = {
    FG_PROVIDERS,
    FG_GRAMMAR_SYSTEM_PROMPT,
    FG_EXTERNAL_TIMEOUT_MS,
    FG_MAX_TEXT_CHARS,
    resolveProviderConfig,
    originPatternForUrl,
    cleanModelOutput,
    buildExternalPayload,
    parseExternalResponse,
    callExternalGrammarAPI,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = globalThis.FixGrammarProviders;
}
})();
