'use strict';

const { FG_PROVIDERS, resolveProviderConfig, originPatternForUrl } = globalThis.FixGrammarProviders;

const toggleEnabled = document.getElementById('toggle-enabled');
const toggleAuto = document.getElementById('toggle-auto');
const toggleAutoCard = document.getElementById('toggle-auto-card');
const siteRow = document.getElementById('site-row');
const siteHostEl = document.getElementById('site-host');
const toggleSite = document.getElementById('toggle-site');

const providerSelect = document.getElementById('provider-select');
const localPanel = document.getElementById('local-panel');
const localDot = document.getElementById('local-dot');
const localStatusText = document.getElementById('local-status-text');
const localHelp = document.getElementById('local-help');

const externalPanel = document.getElementById('external-panel');
const customUrlWrap = document.getElementById('custom-url-wrap');
const customEndpointInput = document.getElementById('custom-endpoint');
const modelInput = document.getElementById('model-input');
const apiKeyInput = document.getElementById('apikey-input');
const saveBtn = document.getElementById('save-provider-btn');
const testBtn = document.getElementById('test-provider-btn');
const providerMsg = document.getElementById('provider-msg');

let currentHost = '';
let disabledHosts = [];

function isEdgeBrowser() {
  return /\bEdg\//.test(navigator.userAgent);
}

async function detectLocalStatus() {
  try {
    if (typeof globalThis.Proofreader !== 'undefined' && typeof globalThis.Proofreader.availability === 'function') {
      const av = await globalThis.Proofreader.availability();
      if (av === 'available' || av === 'readily') {
        return { state: 'ready', label: 'On-device Proofreader AI ready ✓' };
      }
    }
  } catch { /* fallback to LanguageModel */ }

  let api = null;
  let kind = 'modern';
  if (typeof globalThis.LanguageModel !== 'undefined' && typeof globalThis.LanguageModel.availability === 'function') {
    api = globalThis.LanguageModel;
  } else if (globalThis.ai?.languageModel && typeof globalThis.ai.languageModel.capabilities === 'function') {
    api = globalThis.ai.languageModel;
    kind = 'legacy';
  }

  if (!api) {
    return { state: 'unavailable', label: 'On-device AI not available in this browser' };
  }

  try {
    const raw = kind === 'modern'
      ? await api.availability()
      : (await api.capabilities())?.available;
    if (raw === 'available' || raw === 'readily') {
      return { state: 'ready', label: isEdgeBrowser() ? 'Edge on-device AI ready ✓' : 'Chrome on-device AI ready ✓' };
    }
    if (raw === 'downloadable' || raw === 'downloading' || raw === 'after-download') {
      return { state: 'downloadable', label: 'On-device AI ready to download on first use' };
    }
  } catch { /* fall through */ }

  return { state: 'unavailable', label: 'On-device AI unavailable on this device' };
}

async function renderLocalStatus() {
  const res = await detectLocalStatus();
  localStatusText.textContent = res.label;
  localDot.className = 'dot ' + (
    res.state === 'ready' ? 'dot--ok' :
    res.state === 'downloadable' ? 'dot--warn' : 'dot--err'
  );
  if (res.state === 'unavailable') {
    localHelp.hidden = false;
    localHelp.textContent = isEdgeBrowser()
      ? 'Enable edge://flags/#edge-prompt-api (requires 3+ GB VRAM and 20 GB free disk), or choose an external API provider above.'
      : 'Requires desktop Chrome with On-device AI enabled in chrome://settings/ai, or choose an external API provider above.';
  } else {
    localHelp.hidden = true;
  }
}

function syncProviderUI(providerId, stored = {}) {
  const id = FG_PROVIDERS[providerId] ? providerId : 'local';
  const preset = FG_PROVIDERS[id];
  providerSelect.value = id;

  if (id === 'local') {
    localPanel.hidden = false;
    externalPanel.hidden = true;
    renderLocalStatus();
  } else {
    localPanel.hidden = true;
    externalPanel.hidden = false;
    customUrlWrap.hidden = !preset.needsUrl;
    customEndpointInput.value = stored.customEndpoint || preset.endpoint;
    modelInput.placeholder = preset.defaultModel;
    modelInput.value = (stored.provider === id && stored.model) ? stored.model : preset.defaultModel;
    apiKeyInput.placeholder = preset.keyHint;
    apiKeyInput.value = stored.apiKey || '';
    providerMsg.textContent = '';
    providerMsg.className = 'provider-msg';
  }
}

function setProviderMsg(text, kind) {
  providerMsg.textContent = text;
  providerMsg.className = 'provider-msg' + (kind ? ` provider-msg--${kind}` : '');
}

async function init() {
  const stored = await chrome.storage.local.get([
    'enabled', 'autoCheck', 'autoOpenCard', 'provider',
    'apiKey', 'model', 'customEndpoint', 'disabledHosts',
  ]);
  toggleEnabled.checked = stored.enabled !== false;
  toggleAuto.checked = stored.autoCheck !== false;
  toggleAutoCard.checked = stored.autoOpenCard !== false;
  disabledHosts = Array.isArray(stored.disabledHosts) ? stored.disabledHosts : [];

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && /^https?:/.test(tab.url)) {
      currentHost = new URL(tab.url).hostname;
      siteHostEl.textContent = currentHost;
      toggleSite.checked = !disabledHosts.includes(currentHost);
      siteRow.hidden = false;
    }
  } catch { /* ignore */ }

  syncProviderUI(stored.provider || 'local', stored);
}

toggleEnabled.addEventListener('change', () => {
  chrome.storage.local.set({ enabled: toggleEnabled.checked });
});

toggleAuto.addEventListener('change', () => {
  chrome.storage.local.set({ autoCheck: toggleAuto.checked });
});

toggleAutoCard.addEventListener('change', () => {
  chrome.storage.local.set({ autoOpenCard: toggleAutoCard.checked });
});

toggleSite.addEventListener('change', () => {
  if (!currentHost) return;
  const set = new Set(disabledHosts);
  if (toggleSite.checked) set.delete(currentHost);
  else set.add(currentHost);
  disabledHosts = [...set];
  chrome.storage.local.set({ disabledHosts });
});

providerSelect.addEventListener('change', async () => {
  const id = providerSelect.value;
  const stored = await chrome.storage.local.get(['apiKey', 'model', 'customEndpoint', 'provider']);
  if (id === 'local') {
    await chrome.storage.local.set({ provider: 'local' });
  }
  syncProviderUI(id, stored);
});

async function collectAndValidateExternal() {
  const candidate = {
    provider: providerSelect.value,
    customEndpoint: customEndpointInput.value.trim(),
    model: modelInput.value.trim(),
    apiKey: apiKeyInput.value.trim(),
  };
  const cfg = resolveProviderConfig(candidate);
  const origin = originPatternForUrl(cfg.endpoint);
  if (!origin) {
    setProviderMsg('Endpoint must use HTTPS (or http://localhost).', 'err');
    return null;
  }
  if (cfg.preset.needsKey && !cfg.apiKey) {
    setProviderMsg(`Enter your ${cfg.preset.name} API key.`, 'err');
    return null;
  }
  return { candidate, cfg, origin };
}

saveBtn.addEventListener('click', async () => {
  const parsed = await collectAndValidateExternal();
  if (!parsed) return;
  const granted = await chrome.permissions.request({ origins: [parsed.origin] });
  if (!granted) {
    setProviderMsg('Permission denied — staying on previous provider.', 'err');
    return;
  }
  await chrome.storage.local.set(parsed.candidate);
  setProviderMsg(`Saved (${parsed.cfg.preset.name} · ${parsed.cfg.model}).`, 'ok');
});

testBtn.addEventListener('click', async () => {
  const parsed = await collectAndValidateExternal();
  if (!parsed) return;
  const granted = await chrome.permissions.request({ origins: [parsed.origin] });
  if (!granted) {
    setProviderMsg('Host permission required to test connection.', 'err');
    return;
  }
  setProviderMsg('Testing connection…');
  const res = await chrome.runtime.sendMessage({
    type: 'fg-test-provider',
    settings: parsed.candidate,
  });
  if (res?.ok) {
    setProviderMsg(`Connected ✓ (“${res.sample}”)`, 'ok');
  } else {
    setProviderMsg(res?.error || 'Connection test failed.', 'err');
  }
});

init();
