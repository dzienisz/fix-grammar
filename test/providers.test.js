'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FG_PROVIDERS,
  resolveProviderConfig,
  originPatternForUrl,
  cleanModelOutput,
  buildExternalPayload,
  parseExternalResponse,
  callExternalGrammarAPI,
} = require('../providers.js');

test('resolveProviderConfig falls back to local for unknown provider', () => {
  const cfg = resolveProviderConfig({ provider: 'unknown' });
  assert.equal(cfg.id, 'local');
  assert.equal(cfg.preset, FG_PROVIDERS.local);
});

test('resolveProviderConfig fills default model and endpoint for openai', () => {
  const cfg = resolveProviderConfig({ provider: 'openai', apiKey: ' sk-test ' });
  assert.equal(cfg.id, 'openai');
  assert.equal(cfg.endpoint, 'https://api.openai.com/v1/chat/completions');
  assert.equal(cfg.model, 'gpt-4o-mini');
  assert.equal(cfg.apiKey, 'sk-test');
});

test('originPatternForUrl accepts HTTPS and localhost HTTP, rejects remote HTTP', () => {
  assert.equal(originPatternForUrl('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/*');
  assert.equal(originPatternForUrl('http://localhost:11434/v1/chat/completions'), 'http://localhost:11434/*');
  assert.equal(originPatternForUrl('http://127.0.0.1:8080/v1/chat/completions'), 'http://127.0.0.1:8080/*');
  assert.equal(originPatternForUrl('http://example.com/v1/chat/completions'), null);
  assert.equal(originPatternForUrl('not-a-url'), null);
});

test('cleanModelOutput strips wrapping fences and outer quotes', () => {
  assert.equal(cleanModelOutput('```\nHello world.\n```'), 'Hello world.');
  assert.equal(cleanModelOutput('"Hello world."'), 'Hello world.');
  assert.equal(cleanModelOutput('She said "hello" today.'), 'She said "hello" today.');
});

test('buildExternalPayload uses temperature 0 and grammar system prompt', () => {
  const payload = buildExternalPayload('I has a pen.', 'gpt-4o-mini');
  assert.equal(payload.model, 'gpt-4o-mini');
  assert.equal(payload.temperature, 0);
  assert.equal(payload.messages.length, 2);
  assert.equal(payload.messages[0].role, 'system');
  assert.equal(payload.messages[1].content, 'I has a pen.');
});

test('parseExternalResponse extracts and cleans assistant message', () => {
  const out = parseExternalResponse({
    choices: [{ message: { content: '"I have a pen."' } }],
  });
  assert.equal(out, 'I have a pen.');
  assert.throws(() => parseExternalResponse({ choices: [] }), /empty response/i);
});

test('callExternalGrammarAPI sends bearer header and returns corrected text', async () => {
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'This is a test sentence.' } }] }),
    };
  };
  const out = await callExternalGrammarAPI(
    'This are a test sentnce.',
    { provider: 'openai', apiKey: 'sk-123' },
    mockFetch,
  );
  assert.equal(out, 'This is a test sentence.');
  assert.equal(captured.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(captured.init.headers.Authorization, 'Bearer sk-123');
});

test('callExternalGrammarAPI surfaces 401 and missing key errors cleanly', async () => {
  await assert.rejects(
    () => callExternalGrammarAPI('hello world today', { provider: 'openai', apiKey: '' }),
    /API key/i,
  );
  const mock401 = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(
    () => callExternalGrammarAPI('hello world today', { provider: 'openai', apiKey: 'sk-bad' }, mock401),
    /rejected the API key/i,
  );
});
