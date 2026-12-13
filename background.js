'use strict';

const UNINSTALL_SURVEY_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSf3P1Al_g-IfER0tsedZ8jPgCxuPPUj4-S2ax4w3GauMlN19g/viewform';

if (typeof chrome !== 'undefined' && chrome.runtime?.setUninstallURL) {
  chrome.runtime.setUninstallURL(UNINSTALL_SURVEY_URL);
}

if (typeof importScripts === 'function') {
  importScripts('providers.js');
}

const providers = (typeof globalThis !== 'undefined' && globalThis.FixGrammarProviders)
  || (typeof require === 'function' ? require('./providers.js') : null);

async function readLocalSettings() {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return {};
  return chrome.storage.local.get(['provider', 'apiKey', 'model', 'customEndpoint']);
}

async function hasHostPermission(endpoint) {
  const origin = providers.originPatternForUrl(endpoint);
  if (!origin) return false;
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

async function handleMessage(message) {
  if (!message || typeof message.type !== 'string') return undefined;

  if (message.type === 'fg-check-external') {
    const settings = await readLocalSettings();
    const cfg = providers.resolveProviderConfig(settings);
    if (cfg.id === 'local') {
      return { ok: false, error: 'External provider is not enabled.' };
    }
    if (!(await hasHostPermission(cfg.endpoint))) {
      return { ok: false, error: `Permission for ${cfg.preset.name} is not granted. Open Fix Grammar popup to enable it.` };
    }
    try {
      const corrected = await providers.callExternalGrammarAPI(message.text, settings);
      return { ok: true, corrected, provider: cfg.preset.name, model: cfg.model };
    } catch (err) {
      return { ok: false, error: err?.message || 'External grammar check failed.' };
    }
  }

  if (message.type === 'fg-test-provider') {
    const testSettings = message.settings || await readLocalSettings();
    const cfg = providers.resolveProviderConfig(testSettings);
    if (cfg.id === 'local') {
      return { ok: false, error: 'Select an external provider first.' };
    }
    if (!(await hasHostPermission(cfg.endpoint))) {
      return { ok: false, error: `Host permission for ${cfg.endpoint} is required.` };
    }
    try {
      const corrected = await providers.callExternalGrammarAPI('This are a test sentnce.', testSettings);
      return { ok: true, sample: corrected, provider: cfg.preset.name, model: cfg.model };
    } catch (err) {
      return { ok: false, error: err?.message || 'Connection test failed.' };
    }
  }

  return undefined;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || (message.type !== 'fg-check-external' && message.type !== 'fg-test-provider')) {
      return false;
    }
    handleMessage(message).then(sendResponse).catch(err => {
      sendResponse({ ok: false, error: err?.message || 'Unexpected error.' });
    });
    return true;
  });
}

if (typeof chrome !== 'undefined' && chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener(async command => {
    if (command !== 'fix-grammar-check') return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id != null) {
        chrome.tabs.sendMessage(tab.id, { type: 'fg-trigger-check' }).catch(() => {});
      }
    } catch { /* ignore */ }
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { handleMessage, readLocalSettings, hasHostPermission };
}
