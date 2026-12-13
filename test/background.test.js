'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const backgroundModulePath = require.resolve('../background.js');
const uninstallSurveyUrl = 'https://docs.google.com/forms/d/e/1FAIpQLSf3P1Al_g-IfER0tsedZ8jPgCxuPPUj4-S2ax4w3GauMlN19g/viewform';

function withChrome(chrome, callback) {
  const previousChrome = globalThis.chrome;
  globalThis.chrome = chrome;
  delete require.cache[backgroundModulePath];
  try {
    callback();
  } finally {
    delete require.cache[backgroundModulePath];
    if (previousChrome === undefined) {
      delete globalThis.chrome;
    } else {
      globalThis.chrome = previousChrome;
    }
  }
}

function withoutChrome(callback) {
  const previousChrome = globalThis.chrome;
  delete globalThis.chrome;
  delete require.cache[backgroundModulePath];
  try {
    callback();
  } finally {
    delete require.cache[backgroundModulePath];
    if (previousChrome !== undefined) globalThis.chrome = previousChrome;
  }
}

test('registers the anonymous uninstall survey URL once', () => {
  const calls = [];

  withChrome({
    runtime: {
      setUninstallURL(url) {
        calls.push(url);
      }
    }
  }, () => {
    require('../background.js');
  });

  assert.deepEqual(calls, [uninstallSurveyUrl]);
});

test('loads without chrome', () => {
  withoutChrome(() => {
    assert.doesNotThrow(() => require('../background.js'));
  });
});
