'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  EDGE_AI_WATERMARK,
  stripEdgeWatermark,
  normalizeComparableText,
  cleanGrammarOutput,
  computeWordDiff,
  countDiffChanges,
  buildGrammarPrompt,
  resolveLocalApi,
  getLocalAvailability,
  isEditableTarget,
  readFieldText,
  applyTextToField,
} = require('../content.js');

const ROOT = path.resolve(__dirname, '..');

test('Edge watermark is stripped for equality comparison', () => {
  const withWm = `Hello world.${EDGE_AI_WATERMARK}`;
  assert.equal(stripEdgeWatermark(withWm), 'Hello world.');
  assert.equal(normalizeComparableText(withWm), normalizeComparableText('Hello world.'));
});

test('cleanGrammarOutput preserves quotes when original was quoted', () => {
  assert.equal(cleanGrammarOutput('"Fixed text."', 'Original text.'), 'Fixed text.');
  assert.equal(cleanGrammarOutput('"Fixed text."', '"Original text."'), '"Fixed text."');
});

test('computeWordDiff highlights replaced words and counts distinct changes', () => {
  const ops = computeWordDiff('I recieved your mesage yesterday.', 'I received your message yesterday.');
  assert.equal(countDiffChanges(ops), 2);
  assert.ok(ops.some(o => o.type === 'del' && o.value.includes('recieved')));
  assert.ok(ops.some(o => o.type === 'add' && o.value.includes('received')));
});

test('buildGrammarPrompt includes detected language hint when known', () => {
  const pl = buildGrammarPrompt('To jest test', 'pl-PL');
  assert.match(pl, /Language: Polish/);
  const unknown = buildGrammarPrompt('To jest test', null);
  assert.doesNotMatch(unknown, /Language:/);
});

test('resolveLocalApi supports both modern LanguageModel and legacy window.ai.languageModel', async () => {
  const modernRoot = {
    LanguageModel: { create: async () => ({}), availability: async () => 'available' },
  };
  assert.equal(resolveLocalApi(modernRoot).kind, 'modern');
  assert.equal(await getLocalAvailability(modernRoot), 'available');

  const legacyRoot = {
    ai: { languageModel: { create: async () => ({}), capabilities: async () => ({ available: 'after-download' }) } },
  };
  assert.equal(resolveLocalApi(legacyRoot).kind, 'legacy');
  assert.equal(await getLocalAvailability(legacyRoot), 'downloadable');

  assert.equal(resolveLocalApi({}), null);
  assert.equal(await getLocalAvailability({}), 'unavailable');
});

test('isEditableTarget, readFieldText and applyTextToField work on textarea stubs', () => {
  let dispatched = [];
  const ta = {
    nodeType: 1,
    tagName: 'TEXTAREA',
    value: 'This are bad.',
    getBoundingClientRect: () => ({ width: 320, height: 80 }),
    focus() {},
    setSelectionRange() {},
    dispatchEvent(ev) { dispatched.push(ev.type); },
  };
  assert.equal(isEditableTarget(ta), true);
  assert.equal(readFieldText(ta), 'This are bad.');
  applyTextToField(ta, 'This is good.');
  assert.equal(ta.value, 'This is good.');
  assert.deepEqual(dispatched, ['input', 'change']);
});

test('manifest.json and store listings respect store constraints', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name.length <= 75, `Name too long: ${manifest.name.length}`);
  assert.ok(manifest.description.length <= 132, `Description too long: ${manifest.description.length}`);

  const edgeListing = fs.readFileSync(path.join(ROOT, 'store-assets/edge/listing.md'), 'utf8');
  assert.equal(/\bchrome\b/i.test(edgeListing), false, 'Edge listing must not mention Chrome');

  for (const icon of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(ROOT, icon)), `Missing icon: ${icon}`);
  }
});
