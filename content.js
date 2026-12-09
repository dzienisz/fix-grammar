'use strict';

(() => {
  const MIN_TEXT_LEN = 12;
  const MAX_TEXT_LEN = 4000;
  const DEBOUNCE_MS = 850;
  const CHECK_TIMEOUT_MS = 15000;
  const MODEL_DOWNLOAD_TIMEOUT_MS = 120000;
  const SESSION_TTL_MS = 5 * 60 * 1000;
  const EDGE_AI_WATERMARK = '\u200B\u034F\u2060\u200B';

  const GRAMMAR_SYSTEM_PROMPT = `You are a strict grammar and spelling corrector.
Fix ONLY spelling, grammar, and punctuation errors in the user's text.
Keep the exact meaning, tone, language, line breaks, and wording wherever it is already grammatical.
Never translate, never paraphrase for style, never add explanations, labels, quotes, or markdown fences.
If the text has no errors, return it unchanged.
Return ONLY the corrected text.`;

  const LANG_NAMES = {
    en: 'English', pl: 'Polish', es: 'Spanish', fr: 'French', de: 'German',
    pt: 'Portuguese', it: 'Italian', nl: 'Dutch', ja: 'Japanese', ko: 'Korean',
    zh: 'Chinese', ar: 'Arabic', hi: 'Hindi', tr: 'Turkish', uk: 'Ukrainian',
    ru: 'Russian', cs: 'Czech', sv: 'Swedish', id: 'Indonesian', vi: 'Vietnamese',
  };

  let settings = {
    enabled: true,
    autoCheck: true,
    autoOpenCard: true,
    provider: 'local',
    disabledHosts: [],
  };

  let grammarSession = null;
  let grammarSessionCreation = null;
  let grammarLastUsedAt = 0;
  let proofreaderSession = null;
  let detectorSession = null;

  const tracked = new WeakMap();
  const activeBadges = new Set();
  let focusedEl = null;

  function stripEdgeWatermark(str) {
    return String(str || '').split(EDGE_AI_WATERMARK).join('');
  }

  function normalizeComparableText(str) {
    return stripEdgeWatermark(str)
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function cleanGrammarOutput(raw, original) {
    let text = String(raw || '').trim();
    const withoutWm = stripEdgeWatermark(text).trim();
    const fence = withoutWm.match(/^```(?:\w+)?\n([\s\S]*?)\n```$/);
    if (fence) {
      text = fence[1].trim();
    } else if (
      withoutWm.length >= 2 &&
      withoutWm.startsWith('"') &&
      withoutWm.endsWith('"') &&
      !String(original || '').trim().startsWith('"') &&
      !withoutWm.slice(1, -1).includes('"')
    ) {
      text = withoutWm.slice(1, -1).trim();
    }
    return text;
  }

  function tokenizeWords(text) {
    return String(text || '').match(/\S+|\s+/g) || [];
  }

  // Lightweight word-level LCS diff for scanning changes at a glance.
  function computeWordDiff(original, corrected) {
    const a = tokenizeWords(original);
    const b = tokenizeWords(corrected);
    if (a.length * b.length > 40000) {
      return [
        { type: 'del', value: original },
        { type: 'add', value: corrected },
      ];
    }
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        ops.push({ type: 'eq', value: a[i] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'del', value: a[i++] });
      } else {
        ops.push({ type: 'add', value: b[j++] });
      }
    }
    while (i < n) ops.push({ type: 'del', value: a[i++] });
    while (j < m) ops.push({ type: 'add', value: b[j++] });

    // Merge consecutive ops of the same type
    const merged = [];
    for (const op of ops) {
      const prev = merged[merged.length - 1];
      if (prev && prev.type === op.type) prev.value += op.value;
      else merged.push({ ...op });
    }
    return merged;
  }

  function countDiffChanges(diffOps) {
    let changes = 0;
    let inChange = false;
    for (const op of diffOps) {
      if (op.type === 'eq') {
        inChange = false;
      } else if (!inChange && op.value.trim()) {
        changes++;
        inChange = true;
      }
    }
    return changes;
  }

  function buildGrammarPrompt(text, langCode) {
    const langName = langCode && LANG_NAMES[langCode.split('-')[0].toLowerCase()];
    const langHint = langName
      ? `Language: ${langName}. Keep the exact same language.\n\n`
      : '';
    return `${langHint}Fix grammar and spelling in this text:\n\n${String(text || '').slice(0, MAX_TEXT_LEN)}`;
  }

  function resolveLocalApi(root = globalThis) {
    if (root && typeof root.LanguageModel !== 'undefined' && typeof root.LanguageModel.create === 'function') {
      return { api: root.LanguageModel, kind: 'modern' };
    }
    if (root?.ai?.languageModel && typeof root.ai.languageModel.create === 'function') {
      return { api: root.ai.languageModel, kind: 'legacy' };
    }
    return null;
  }

  async function getLocalAvailability(root = globalThis) {
    const resolved = resolveLocalApi(root);
    if (!resolved) return 'unavailable';
    try {
      if (resolved.kind === 'modern' && typeof resolved.api.availability === 'function') {
        const st = await resolved.api.availability();
        return st === 'readily' ? 'available' : st;
      }
      if (typeof resolved.api.capabilities === 'function') {
        const caps = await resolved.api.capabilities();
        const st = caps?.available || 'no';
        if (st === 'readily') return 'available';
        if (st === 'after-download') return 'downloadable';
        return st === 'no' ? 'unavailable' : st;
      }
    } catch {
      return 'unavailable';
    }
    return 'unavailable';
  }

  async function detectLanguage(text) {
    if (typeof globalThis.LanguageDetector === 'undefined') return null;
    try {
      if (!detectorSession) {
        const av = await globalThis.LanguageDetector.availability?.();
        if (av !== 'available' && av !== 'readily') return null;
        detectorSession = await globalThis.LanguageDetector.create();
      }
      const results = await detectorSession.detect(text.slice(0, 600));
      const top = results?.[0];
      if (top && top.detectedLanguage && top.detectedLanguage !== 'und' && (top.confidence ?? 1) >= 0.45) {
        return top.detectedLanguage;
      }
    } catch { /* optional */ }
    return null;
  }

  async function tryProofreaderApi(text, langCode, signal) {
    if (typeof globalThis.Proofreader === 'undefined') return null;
    try {
      const av = await globalThis.Proofreader.availability?.();
      if (av !== 'available' && av !== 'readily') return null;
      if (!proofreaderSession) {
        const opts = langCode ? { expectedInputLanguages: [langCode.split('-')[0]] } : {};
        proofreaderSession = await globalThis.Proofreader.create(opts);
      }
      const result = await proofreaderSession.proofread(text, signal ? { signal } : undefined);
      if (typeof result?.correctedInput === 'string' && result.correctedInput.trim()) {
        return { corrected: result.correctedInput, engine: 'Proofreader' };
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      proofreaderSession = null;
    }
    return null;
  }

  async function getOrCreateGrammarSession() {
    if (grammarSession && Date.now() - grammarLastUsedAt < SESSION_TTL_MS) {
      grammarLastUsedAt = Date.now();
      return grammarSession;
    }
    if (grammarSession) {
      try { grammarSession.session.destroy?.(); } catch { /* ignore */ }
      grammarSession = null;
    }
    if (grammarSessionCreation) return grammarSessionCreation;

    const resolved = resolveLocalApi();
    if (!resolved) {
      throw new Error('On-device AI is not available in this browser. Configure an API key in the Fix Grammar popup or enable Chrome Built-in AI.');
    }

    const creation = (async () => {
      const session = await resolved.api.create({
        systemPrompt: GRAMMAR_SYSTEM_PROMPT,
        initialPrompts: [{ role: 'system', content: GRAMMAR_SYSTEM_PROMPT }],
        temperature: 0.1,
        topK: 1,
      });
      return { session, cloneCapable: typeof session.clone === 'function' };
    })();

    grammarSessionCreation = creation;
    try {
      const created = await creation;
      if (grammarSessionCreation !== creation) {
        try { created.session.destroy?.(); } catch { /* ignore */ }
        return created;
      }
      if (created.cloneCapable) {
        grammarSession = created;
        grammarLastUsedAt = Date.now();
      }
      return created;
    } finally {
      if (grammarSessionCreation === creation) grammarSessionCreation = null;
    }
  }

  async function runLocalGrammarCheck(text, signal) {
    const langCode = await detectLanguage(text);

    // 1. Native Chrome Proofreader API fast path (only when already available)
    const proof = await tryProofreaderApi(text, langCode, signal);
    if (proof) return proof;

    // 2. Chrome / Edge Prompt API (Gemini Nano / Aion Instruct)
    const base = await getOrCreateGrammarSession();
    const runner = base.cloneCapable ? await base.session.clone({ signal }) : base.session;
    try {
      const promptText = buildGrammarPrompt(text, langCode);
      const raw = await runner.prompt(promptText, signal ? { signal } : undefined);
      const corrected = cleanGrammarOutput(raw, text);
      if (!corrected) throw new Error('Model returned an empty response.');
      return { corrected, engine: 'On-device AI' };
    } finally {
      if (runner !== base.session) {
        try { runner.destroy?.(); } catch { /* ignore */ }
      }
    }
  }

  async function runExternalGrammarCheck(text) {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      throw new Error('Extension runtime unavailable.');
    }
    const res = await chrome.runtime.sendMessage({ type: 'fg-check-external', text });
    if (!res?.ok) {
      throw new Error(res?.error || 'External grammar check failed.');
    }
    return {
      corrected: cleanGrammarOutput(res.corrected, text),
      engine: res.provider || 'External API',
    };
  }

  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest?.('.fg-root')) return false;
    if (el.readOnly || el.disabled) return false;
    const tag = el.tagName?.toUpperCase();
    if (tag === 'TEXTAREA') {
      const rect = el.getBoundingClientRect?.();
      if (rect && rect.width > 0 && rect.width < 110) return false;
      return true;
    }
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('role') === 'textbox') {
      if (tag === 'BODY' || tag === 'HTML') return false;
      const cls = String(el.className || '');
      if (/\b(monaco|CodeMirror|ace_text-input)\b/i.test(cls)) return false;
      const rect = el.getBoundingClientRect?.();
      if (rect && rect.width > 0 && rect.width < 110) return false;
      return true;
    }
    return false;
  }

  function readFieldText(el) {
    if (!el) return '';
    if (el.tagName?.toUpperCase() === 'TEXTAREA' || el.tagName?.toUpperCase() === 'INPUT') {
      return el.value || '';
    }
    return (el.innerText || el.textContent || '').replace(/\u00A0/g, ' ');
  }

  function applyTextToField(el, newText) {
    if (!el) return false;
    const tag = el.tagName?.toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      el.focus?.();
      el.value = newText;
      try { el.setSelectionRange?.(newText.length, newText.length); } catch { /* ignore */ }
      el.dispatchEvent?.(new Event('input', { bubbles: true }));
      el.dispatchEvent?.(new Event('change', { bubbles: true }));
      return true;
    }
    el.focus?.();
    let inserted = false;
    try {
      const sel = window.getSelection?.();
      const range = document.createRange?.();
      if (sel && range) {
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        if (typeof document.execCommand === 'function') {
          inserted = document.execCommand('insertText', false, newText);
        }
      }
    } catch { /* fallback below */ }
    if (!inserted) {
      el.textContent = newText;
      el.dispatchEvent?.(new Event('input', { bubbles: true }));
    }
    return true;
  }

  function isHostEnabled() {
    if (!settings.enabled) return false;
    const host = (typeof location !== 'undefined' && location.hostname) || '';
    return !(settings.disabledHosts || []).includes(host);
  }

  function placeBadge(el, badge) {
    const rect = el.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      badge.style.setProperty('display', 'none', 'important');
      return;
    }
    badge.style.setProperty('display', 'inline-flex', 'important');
    const top = Math.min(window.innerHeight - 36, Math.max(6, rect.bottom - 30));
    const left = Math.min(window.innerWidth - 150, Math.max(6, rect.right - badge.offsetWidth - 8));
    badge.style.setProperty('top', `${Math.round(top)}px`, 'important');
    badge.style.setProperty('left', `${Math.round(left)}px`, 'important');
  }

  function placeCard(badge, card) {
    const bRect = badge.getBoundingClientRect();
    const cardW = Math.min(380, window.innerWidth - 16);
    card.style.setProperty('width', `${cardW}px`, 'important');
    const cardH = card.offsetHeight || 150;
    let top = bRect.top - cardH - 8;
    if (top < 8) top = bRect.bottom + 8;
    let left = bRect.right - cardW;
    if (left < 8) left = 8;
    if (left + cardW > window.innerWidth - 8) left = window.innerWidth - cardW - 8;
    card.style.setProperty('top', `${Math.round(top)}px`, 'important');
    card.style.setProperty('left', `${Math.round(left)}px`, 'important');
  }

  function createEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderCard(state) {
    const { card, badge, el } = state;
    card.replaceChildren();

    const header = createEl('div', 'fg-card-header');
    const titleWrap = createEl('div', 'fg-card-title-wrap');
    titleWrap.appendChild(createEl('span', 'fg-card-title',
      state.status === 'applied' ? 'Grammar fixed' :
      state.status === 'error' ? 'Fix Grammar' :
      state.status === 'clean' ? 'Looks good' : 'Suggested fix'));
    if (state.engine) {
      titleWrap.appendChild(createEl('span', 'fg-card-engine', state.engine));
    }
    header.appendChild(titleWrap);

    const closeBtn = createEl('button', 'fg-icon-btn', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', e => {
      e.stopPropagation();
      state.dismissedFor = state.lastCheckedNorm;
      hideCard(state);
    });
    header.appendChild(closeBtn);
    card.appendChild(header);

    if (state.status === 'error') {
      card.appendChild(createEl('div', 'fg-card-msg fg-card-msg--error', state.error || 'Could not check grammar.'));
      const actions = createEl('div', 'fg-card-actions');
      const retry = createEl('button', 'fg-btn fg-btn--secondary', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', e => {
        e.stopPropagation();
        runCheck(state, true);
      });
      actions.appendChild(retry);
      card.appendChild(actions);
    } else if (state.status === 'applied') {
      card.appendChild(createEl('div', 'fg-card-msg', 'Applied grammar fix to your message.'));
      const actions = createEl('div', 'fg-card-actions');
      if (state.previousText != null) {
        const undoBtn = createEl('button', 'fg-btn fg-btn--secondary', 'Undo');
        undoBtn.type = 'button';
        undoBtn.addEventListener('click', e => {
          e.stopPropagation();
          const prev = state.previousText;
          state.previousText = null;
          state.appliedNorm = null;
          applyTextToField(el, prev);
          state.status = 'suggestion';
          updateBadge(state);
          renderCard(state);
        });
        actions.appendChild(undoBtn);
      }
      card.appendChild(actions);
    } else if (state.status === 'clean') {
      card.appendChild(createEl('div', 'fg-card-msg', 'No grammar or spelling issues found.'));
    } else if (state.status === 'suggestion' && state.corrected) {
      const diffBox = createEl('div', 'fg-diff');
      const ops = computeWordDiff(state.originalText, state.corrected);
      for (const op of ops) {
        if (op.type === 'eq') {
          diffBox.appendChild(document.createTextNode(op.value));
        } else if (op.type === 'del') {
          diffBox.appendChild(createEl('span', 'fg-diff-del', op.value));
        } else {
          diffBox.appendChild(createEl('span', 'fg-diff-add', op.value));
        }
      }
      card.appendChild(diffBox);

      const actions = createEl('div', 'fg-card-actions');
      const applyBtn = createEl('button', 'fg-btn fg-btn--primary', 'Apply fix');
      applyBtn.type = 'button';
      applyBtn.addEventListener('click', e => {
        e.stopPropagation();
        state.previousText = readFieldText(el);
        state.appliedNorm = normalizeComparableText(state.corrected);
        applyTextToField(el, state.corrected);
        state.status = 'applied';
        updateBadge(state);
        hideCard(state);
      });
      actions.appendChild(applyBtn);

      const copyBtn = createEl('button', 'fg-btn fg-btn--secondary', 'Copy');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', async e => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(state.corrected);
          copyBtn.textContent = 'Copied ✓';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
        } catch { /* ignore */ }
      });
      actions.appendChild(copyBtn);

      const ignoreBtn = createEl('button', 'fg-btn fg-btn--ghost', 'Ignore');
      ignoreBtn.type = 'button';
      ignoreBtn.addEventListener('click', e => {
        e.stopPropagation();
        state.dismissedFor = state.lastCheckedNorm;
        hideCard(state);
      });
      actions.appendChild(ignoreBtn);

      card.appendChild(actions);
    }

    card.style.setProperty('display', 'block', 'important');
    state.cardOpen = true;
    placeCard(badge, card);
  }

  function hideCard(state) {
    state.card.style.setProperty('display', 'none', 'important');
    state.cardOpen = false;
  }

  function updateBadge(state) {
    const { badge, el } = state;
    badge.className = 'fg-root fg-badge';
    if (state.status === 'checking') {
      badge.classList.add('fg-badge--checking');
      badge.textContent = state.downloading ? 'Preparing AI…' : 'Checking…';
    } else if (state.status === 'suggestion') {
      badge.classList.add('fg-badge--fix');
      const n = state.changeCount || 1;
      badge.textContent = n === 1 ? '✦ 1 fix' : `✦ ${n} fixes`;
    } else if (state.status === 'applied') {
      badge.classList.add('fg-badge--clean');
      badge.textContent = '✓ Fixed';
    } else if (state.status === 'clean') {
      badge.classList.add('fg-badge--clean');
      badge.textContent = '✓ Clean';
    } else if (state.status === 'error') {
      badge.classList.add('fg-badge--error');
      badge.textContent = '! Fix Grammar';
    } else {
      badge.classList.add('fg-badge--idle');
      badge.textContent = '✦ Fix grammar';
    }
    placeBadge(el, badge);
  }

  async function runCheck(state, userInitiated = false) {
    if (!isHostEnabled()) return;
    const text = readFieldText(state.el);
    const norm = normalizeComparableText(text);
    if (norm.length < MIN_TEXT_LEN) {
      state.status = 'idle';
      hideCard(state);
      updateBadge(state);
      return;
    }
    if (!userInitiated && state.appliedNorm && norm === state.appliedNorm) {
      return;
    }
    if (!userInitiated && state.lastCheckedNorm === norm && (state.status === 'clean' || state.status === 'suggestion')) {
      return;
    }

    state.abort?.abort();
    const controller = new AbortController();
    state.abort = controller;
    const seq = ++state.seq;

    let timeoutMs = CHECK_TIMEOUT_MS;
    state.downloading = false;
    if (settings.provider === 'local') {
      const av = await getLocalAvailability();
      if (av === 'downloadable' || av === 'downloading') {
        state.downloading = true;
        timeoutMs = MODEL_DOWNLOAD_TIMEOUT_MS;
      }
    }

    state.status = 'checking';
    state.error = null;
    updateBadge(state);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      grammarSessionCreation = null;
      controller.abort();
    }, timeoutMs);

    try {
      const result = settings.provider === 'local'
        ? await runLocalGrammarCheck(text, controller.signal)
        : await runExternalGrammarCheck(text);

      if (seq !== state.seq) return;
      state.lastCheckedNorm = norm;
      state.originalText = text;
      state.engine = result.engine;

      const correctedNorm = normalizeComparableText(result.corrected);
      if (!correctedNorm || correctedNorm === norm) {
        state.status = 'clean';
        state.corrected = null;
        state.changeCount = 0;
        updateBadge(state);
        if (userInitiated) renderCard(state);
        else hideCard(state);
      } else {
        const ops = computeWordDiff(text, result.corrected);
        state.status = 'suggestion';
        state.corrected = result.corrected;
        state.changeCount = Math.max(1, countDiffChanges(ops));
        updateBadge(state);
        if (userInitiated || (settings.autoOpenCard && state.dismissedFor !== norm && focusedEl === state.el)) {
          renderCard(state);
        }
      }
    } catch (err) {
      if (seq !== state.seq) return;
      if (err?.name === 'AbortError' && !timedOut) return;
      state.status = 'error';
      state.error = timedOut
        ? 'Timed out waiting for AI model — try again.'
        : (err?.message || 'Grammar check failed.');
      updateBadge(state);
      if (userInitiated) renderCard(state);
    } finally {
      clearTimeout(timer);
      state.downloading = false;
    }
  }

  function attachField(el) {
    if (!isEditableTarget(el) || tracked.has(el) || !isHostEnabled()) return;

    const badge = createEl('button', 'fg-root fg-badge fg-badge--idle', '✦ Fix grammar');
    badge.type = 'button';
    badge.setAttribute('aria-label', 'Fix Grammar');

    const card = createEl('div', 'fg-root fg-card');
    card.style.setProperty('display', 'none', 'important');

    document.documentElement.appendChild(badge);
    document.documentElement.appendChild(card);

    const state = {
      el,
      badge,
      card,
      status: 'idle',
      seq: 0,
      debounce: null,
      abort: null,
      cardOpen: false,
      downloading: false,
      originalText: '',
      corrected: null,
      changeCount: 0,
      engine: '',
      error: null,
      lastCheckedNorm: null,
      appliedNorm: null,
      dismissedFor: null,
      previousText: null,
    };
    tracked.set(el, state);
    activeBadges.add(state);

    badge.addEventListener('mousedown', e => e.preventDefault());
    badge.addEventListener('click', e => {
      e.stopPropagation();
      if (state.status === 'suggestion' || state.status === 'applied' || state.status === 'error') {
        if (state.cardOpen) hideCard(state);
        else renderCard(state);
      } else if (state.status !== 'checking') {
        runCheck(state, true);
      }
    });

    el.addEventListener('input', () => {
      clearTimeout(state.debounce);
      const norm = normalizeComparableText(readFieldText(el));
      if (state.appliedNorm && norm === state.appliedNorm) return;
      state.appliedNorm = null;
      if (norm.length < MIN_TEXT_LEN) {
        state.status = 'idle';
        hideCard(state);
        updateBadge(state);
        return;
      }
      if (settings.autoCheck) {
        state.debounce = setTimeout(() => runCheck(state, false), DEBOUNCE_MS);
      } else {
        state.status = 'idle';
        updateBadge(state);
      }
    });

    el.addEventListener('focus', () => {
      focusedEl = el;
      placeBadge(el, badge);
    });

    placeBadge(el, badge);
    const norm = normalizeComparableText(readFieldText(el));
    if (norm.length >= MIN_TEXT_LEN && settings.autoCheck) {
      state.debounce = setTimeout(() => runCheck(state, false), DEBOUNCE_MS);
    }
  }

  function cleanupAll() {
    for (const state of activeBadges) {
      clearTimeout(state.debounce);
      state.abort?.abort();
      state.badge.remove();
      state.card.remove();
      tracked.delete(state.el);
    }
    activeBadges.clear();
  }

  function repositionAll() {
    for (const state of activeBadges) {
      if (!state.el.isConnected) {
        state.badge.remove();
        state.card.remove();
        activeBadges.delete(state);
        continue;
      }
      placeBadge(state.el, state.badge);
      if (state.cardOpen) placeCard(state.badge, state.card);
    }
  }

  async function loadSettings() {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    try {
      const stored = await chrome.storage.local.get([
        'enabled', 'autoCheck', 'autoOpenCard', 'provider', 'disabledHosts',
      ]);
      settings = {
        enabled: stored.enabled !== false,
        autoCheck: stored.autoCheck !== false,
        autoOpenCard: stored.autoOpenCard !== false,
        provider: stored.provider || 'local',
        disabledHosts: Array.isArray(stored.disabledHosts) ? stored.disabledHosts : [],
      };
    } catch { /* ignore */ }
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    loadSettings().then(() => {
      if (!isHostEnabled()) return;
      if (document.activeElement && isEditableTarget(document.activeElement)) {
        focusedEl = document.activeElement;
        attachField(document.activeElement);
      }
    });

    document.addEventListener('focusin', e => {
      const target = e.target;
      if (!isEditableTarget(target)) return;
      focusedEl = target;
      attachField(target);
    }, true);

    document.addEventListener('click', e => {
      if (e.target?.closest?.('.fg-root')) return;
      for (const state of activeBadges) {
        if (state.cardOpen && e.target !== state.el && !state.el.contains(e.target)) {
          hideCard(state);
        }
      }
    }, true);

    window.addEventListener('scroll', repositionAll, true);
    window.addEventListener('resize', repositionAll);

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        loadSettings().then(() => {
          if (!isHostEnabled()) cleanupAll();
        });
      });
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(msg => {
        if (msg?.type === 'fg-trigger-check' && focusedEl) {
          attachField(focusedEl);
          const st = tracked.get(focusedEl);
          if (st) runCheck(st, true);
        }
      });
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      EDGE_AI_WATERMARK,
      GRAMMAR_SYSTEM_PROMPT,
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
    };
  }
})();
