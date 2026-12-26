const POLL_INTERVAL_MS = 4000;
const USAGE_POLL_INTERVAL_MS = 30_000;
const SPEED_POLL_INTERVAL_MS = 30_000;
const RING_CIRCUMFERENCE = 94.25;
const MODEL_COLORS = [
  '#3b82f6',
  '#a855f7',
  '#10b981',
  '#06b6d4',
  '#ec4899',
  '#6366f1',
  '#14b8a6',
  '#ef4444',
];

const BREAKDOWN_COLOR_VAR = {
  systemPrompt: 'var(--cm-bd-systemPrompt)',
  toolDefs: 'var(--cm-bd-toolDefs)',
  userRules: 'var(--cm-bd-userRules)',
  skills: 'var(--cm-bd-skills)',
  compactionSummary: 'var(--cm-bd-compactionSummary)',
  userMessages: 'var(--cm-bd-userMessages)',
  assistantReplies: 'var(--cm-bd-assistantReplies)',
  thinking: 'var(--cm-bd-thinking)',
  toolResults: 'var(--cm-bd-toolResults)',
  subagentAndNotices: 'var(--cm-bd-subagentAndNotices)',
};

let activeTab = 'tab1';
let selectedConversationId = window.sidecar?.conversationId || '';
let selectedUsageWindow = '24h';
let selectedHeatmapMetric = 'tokens';
let lastSnapshot = null;
let lastUsageData = null;
let selectedSpeedWindow = '7d';
let selectedSpeedBucket = 'all';
let selectedSpeedView = 'byDate';
let selectedSpeedModelId = '';
let selectedSpeedFamily = '';
let lastSpeedData = null;
let lastOverlayState = null;

let uiThemePref = { overlay: 'auto', panel: 'auto' };
let overlayOptionsPref = { showContextBreakdown: true };
let detectedHostTheme = '';
let lastReportedHostTheme = '';
let expandedBreakdownKeys = new Set();

let uiLocalePref = 'auto';
let detectedAppLocale = { locale: 'en', source: 'system', raw: '' };
let currentEffectiveLocale = 'en';
let i18nMessages = {};
let i18nFallbackMessages = {};
let lastReportedClientLocale = '';
let i18nLoadInFlight = null;

let pollTimer = null;
let usagePollTimer = null;
let speedPollTimer = null;
let inFlight = false;
let usageReqSeq = 0;
let speedReqSeq = 0;
let usageLoadedOnce = false;
let speedLoadedOnce = false;
let standaloneSessionToken = '';
let standaloneAuthReady = null;
let hostThemeProbe = null;

function ensureStandaloneAuth() {
  if (window.sidecar?.fetch) return Promise.resolve(true);
  if (standaloneAuthReady) return standaloneAuthReady;
  const params = new URLSearchParams(window.location.search);
  const ticket = params.get('ticket') || '';
  if (!ticket) return Promise.resolve(false);
  window.history.replaceState(null, '', window.location.pathname || '/');
  standaloneAuthReady = fetch('/api/standalone-exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }),
  })
    .then(async (res) => {
      if (!res.ok) return false;
      const data = await res.json();
      if (!data?.sessionToken) return false;
      standaloneSessionToken = String(data.sessionToken);
      return true;
    })
    .catch(() => false);
  return standaloneAuthReady;
}

async function apiFetch(path, options = {}) {
  if (window.sidecar?.fetch) {
    return window.sidecar.fetch(path, options);
  }
  await ensureStandaloneAuth();
  const headers = { ...(options.headers || {}) };
  if (standaloneSessionToken) {
    headers['x-standalone-token'] = standaloneSessionToken;
  }
  return fetch(path, { ...options, headers });
}

const domCache = new Map();
const el = (id) => {
  let node = domCache.get(id);
  if (!node) {
    node = document.getElementById(id);
    if (node) domCache.set(id, node);
  }
  return node;
};

const staticQsaCache = new Map();
function qsaStatic(selector) {
  let list = staticQsaCache.get(selector);
  if (!list) {
    list = Array.from(document.querySelectorAll(selector));
    staticQsaCache.set(selector, list);
  }
  return list;
}

const renderMemo = {
  staticTransKey: '',
  panelThemeBg: '',
  panelThemeEffective: '',
  settingsUiKey: '',
  convKey: '',
  agentTreeKey: '',
  settingsQuotaKey: '',
  breakdownKey: '',
  stepsKey: '',
  quotaKey: '',
  snapScalarKey: '',
  usageKey: '',
  heatmapKey: '',
  speedKey: '',
};

function t(key, vars = null) {
  const raw =
    (Object.prototype.hasOwnProperty.call(i18nMessages, key) ? i18nMessages[key] : undefined) ??
    (Object.prototype.hasOwnProperty.call(i18nFallbackMessages, key) ? i18nFallbackMessages[key] : undefined) ??
    key;
  const s = typeof raw === 'string' ? raw : String(raw);
  if (!vars || s.indexOf('{') === -1) return s;
  return s.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match
  );
}

function getLocaleDisplayName(code) {
  if (code === 'zh-TW') return t('settings.langZhTw');
  if (code === 'zh-CN') return t('settings.langZhCn');
  return t('settings.langEn');
}

function applyStaticTranslations() {
  const transKey = `${currentEffectiveLocale}|${i18nMessages === renderMemo._msgs && i18nFallbackMessages === renderMemo._fb ? '1' : '0'}`;
  if (transKey !== renderMemo.staticTransKey || !renderMemo._msgs) {
    renderMemo._msgs = i18nMessages;
    renderMemo._fb = i18nFallbackMessages;
    renderMemo.staticTransKey = `${currentEffectiveLocale}|1`;
    document.documentElement.lang = t('meta.htmlLang') || 'en';
    for (const node of qsaStatic('[data-i18n]')) {
      const key = node.getAttribute('data-i18n');
      if (key) node.textContent = t(key);
    }
    for (const node of qsaStatic('[data-i18n-title]')) {
      const key = node.getAttribute('data-i18n-title');
      if (key) node.setAttribute('title', t(key));
    }
    for (const node of qsaStatic('[data-i18n-aria]')) {
      const key = node.getAttribute('data-i18n-aria');
      if (key) node.setAttribute('aria-label', t(key));
    }
  }
  updateSettingsUi();
  applyOverlayButtonState(lastOverlayState);
}

function rerenderAllViews() {
  applyStaticTranslations();
  if (lastSnapshot) renderSnapshot(lastSnapshot);
  if (lastUsageData) renderUsageDistribution(lastUsageData);
  if (lastSpeedData) renderSpeedAnalysis(lastSpeedData);
}

async function loadI18nCatalog(locale = '') {
  if (i18nLoadInFlight && !locale) return i18nLoadInFlight;
  const clientLocale = String(navigator.language || '').trim();
  const promise = (async () => {
    try {
      const res = await apiFetch('/api/i18n', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale, clientLocale }),
      });
      const data = await res.json();
      if (!res.ok || data?.error) return false;
      i18nMessages = data.messages || {};
      i18nFallbackMessages = data.fallbackMessages || {};
      currentEffectiveLocale = String(data.locale || 'en');
      if (data.uiLocale) uiLocalePref = String(data.uiLocale);
      if (data.detectedAppLocale) detectedAppLocale = data.detectedAppLocale;
      rerenderAllViews();
      if (clientLocale && clientLocale !== lastReportedClientLocale) {
        lastReportedClientLocale = clientLocale;
        void apiFetch('/api/ui-settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'set', detectedClientLocale: clientLocale }),
        }).catch(() => {});
      }
      return true;
    } catch {
      return false;
    } finally {
      if (i18nLoadInFlight === promise) i18nLoadInFlight = null;
    }
  })();
  if (!locale) i18nLoadInFlight = promise;
  return promise;
}

function fmtInt(n) {
  return Number.isFinite(Number(n)) ? Math.round(Number(n)).toLocaleString('en-US') : '0';
}

function fmtCompactTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(Math.round(num));
}

function fmtUsd(usd) {
  const num = Number(usd);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num < 0.01) return `$${num.toFixed(4)}`;
  return `$${num.toFixed(2)}`;
}

function fmtSec(val) {
  return val !== null && val !== undefined && Number.isFinite(Number(val)) ? `${Number(val).toFixed(2)}s` : '--';
}

function fmtTps(val) {
  return val !== null && val !== undefined && Number.isFinite(Number(val)) ? `${Number(val).toFixed(1)} tok/s` : '--';
}

function fmtCountdown(resetIso) {
  if (!resetIso) return t('quota.noReset');
  const diffMs = Date.parse(resetIso) - Date.now();
  if (!Number.isFinite(diffMs)) return t('quota.noReset');
  if (diffMs <= 0) return t('quota.resetSoon');
  const totalMin = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return t('quota.resetDaysHours', { days, hours });
  if (hours > 0) return t('quota.resetHoursMins', { hours, mins });
  return t('quota.resetMins', { mins });
}

function quotaColorClass(pct) {
  if (pct === null || pct === undefined) return '';
  if (pct <= 15) return 'danger';
  if (pct <= 35) return 'warn';
  return '';
}

function parseRgbColor(str) {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(str || '');
  if (!m) return null;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  const a = m[4] === undefined ? 1 : Number(m[4]);
  if (a < 0.05) return null;
  return { r, g, b };
}

let lastHostThemeResult = '';
function detectHostAppTheme() {
  if (!hostThemeProbe) {
    hostThemeProbe = document.createElement('div');
    hostThemeProbe.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;background-color:var(--background,transparent);';
    document.body.appendChild(hostThemeProbe);
  }
  const bg = getComputedStyle(hostThemeProbe).backgroundColor;
  if (bg === renderMemo.panelThemeBg && lastHostThemeResult) {
    return lastHostThemeResult;
  }
  renderMemo.panelThemeBg = bg;
  const rgb = parseRgbColor(bg);
  if (rgb) {
    const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
    lastHostThemeResult = lum >= 0.5 ? 'light' : 'dark';
    return lastHostThemeResult;
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    lastHostThemeResult = 'light';
    return 'light';
  }
  lastHostThemeResult = 'dark';
  return 'dark';
}

function applyPanelTheme() {
  const host = detectHostAppTheme();
  detectedHostTheme = host;
  const pref = uiThemePref?.panel || 'auto';
  const effective = pref === 'light' || pref === 'dark' ? pref : host;
  if (renderMemo.panelThemeEffective !== effective) {
    renderMemo.panelThemeEffective = effective;
    document.documentElement.setAttribute('data-cm-theme', effective);
  }
  updateSettingsUi();
  if (window.sidecar?.fetch && host !== lastReportedHostTheme) {
    lastReportedHostTheme = host;
    void reportDetectedHostTheme(host);
  }
}

async function reportDetectedHostTheme(theme) {
  try {
    await apiFetch('/api/ui-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set', detectedAppTheme: theme }),
    });
  } catch {
  }
}

function updateSettingsUi() {
  const showBd = overlayOptionsPref.showContextBreakdown !== false;
  const sKey = `${currentEffectiveLocale}|${detectedHostTheme}|${detectedAppLocale?.source || ''}|${detectedAppLocale?.locale || ''}|${uiThemePref.overlay || 'auto'}|${uiThemePref.panel || 'auto'}|${uiLocalePref || 'auto'}|${showBd}`;
  if (renderMemo.settingsUiKey === sKey) return;
  renderMemo.settingsUiKey = sKey;

  const note = el('detectedThemeNote');
  if (note) {
    const label = detectedHostTheme === 'light'
      ? t('settings.themeLight')
      : detectedHostTheme === 'dark'
        ? t('settings.themeDark')
        : t('settings.themeNotDetected');
    note.textContent = t('settings.detectedTheme', { theme: label });
  }
  const locNote = el('detectedLocaleNote');
  if (locNote) {
    const srcLabel = detectedAppLocale?.source === 'app_storage'
      ? t('settings.detectedLocaleApp')
      : t('settings.detectedLocaleSystem');
    const locName = getLocaleDisplayName(detectedAppLocale?.locale || currentEffectiveLocale);
    locNote.textContent = t('settings.detectedLocale', { locale: locName, source: srcLabel });
  }
  for (const btn of qsaStatic('#overlayThemeGroup .seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === (uiThemePref.overlay || 'auto'));
  }
  for (const btn of qsaStatic('#panelThemeGroup .seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === (uiThemePref.panel || 'auto'));
  }
  for (const btn of qsaStatic('#uiLocaleGroup .seg-btn')) {
    btn.classList.toggle('active', btn.dataset.locale === (uiLocalePref || 'auto'));
  }
  for (const btn of qsaStatic('#overlayBreakdownGroup .seg-btn')) {
    btn.classList.toggle('active', btn.dataset.show === String(showBd));
  }
}

function syncUiThemeState(data) {
  if (data?.uiTheme && typeof data.uiTheme === 'object') {
    uiThemePref = {
      overlay: ['light', 'dark', 'auto'].includes(data.uiTheme.overlay) ? data.uiTheme.overlay : 'auto',
      panel: ['light', 'dark', 'auto'].includes(data.uiTheme.panel) ? data.uiTheme.panel : 'auto',
    };
  }
  if (data?.overlayOptions && typeof data.overlayOptions === 'object') {
    if (data.overlayOptions.showContextBreakdown !== undefined) {
      overlayOptionsPref = {
        showContextBreakdown: data.overlayOptions.showContextBreakdown !== false,
      };
    }
  }
  if (data?.detectedAppTheme === 'light' || data?.detectedAppTheme === 'dark') {
    lastReportedHostTheme = data.detectedAppTheme;
  }
  if (data?.uiLocale && ['auto', 'en', 'zh-TW', 'zh-CN'].includes(data.uiLocale)) {
    uiLocalePref = data.uiLocale;
  }
  if (data?.detectedAppLocale && typeof data.detectedAppLocale === 'object') {
    detectedAppLocale = data.detectedAppLocale;
  }
  if (data?.effectiveLocale && data.effectiveLocale !== currentEffectiveLocale) {
    void loadI18nCatalog(data.effectiveLocale);
  }
  applyPanelTheme();
}

async function saveOverlayOptions(patch) {
  try {
    const res = await apiFetch('/api/ui-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set', overlayOptions: patch }),
    });
    const data = await res.json();
    if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
    syncUiThemeState(data);
  } catch (err) {
    const banner = el('errorBanner');
    banner.textContent = t('errors.saveOverlayFailed', { err: err?.message || err });
    banner.classList.remove('hidden');
  }
}

async function saveUiTheme(patch) {
  try {
    const res = await apiFetch('/api/ui-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set', uiTheme: patch }),
    });
    const data = await res.json();
    if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
    syncUiThemeState(data);
  } catch (err) {
    const banner = el('errorBanner');
    banner.textContent = t('errors.saveThemeFailed', { err: err?.message || err });
    banner.classList.remove('hidden');
  }
}

async function saveUiLocale(localePref) {
  try {
    const res = await apiFetch('/api/ui-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set',
        uiLocale: localePref,
        detectedClientLocale: String(navigator.language || '').trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
    uiLocalePref = data.uiLocale || localePref;
    if (data.detectedAppLocale) detectedAppLocale = data.detectedAppLocale;
    await loadI18nCatalog(data.effectiveLocale || '');
  } catch (err) {
    const banner = el('errorBanner');
    banner.textContent = t('errors.saveLocaleFailed', { err: err?.message || err });
    banner.classList.remove('hidden');
  }
}

async function fetchUiSettings() {
  try {
    const res = await apiFetch('/api/ui-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get' }),
    });
    const data = await res.json();
    if (res.ok && !data?.error) {
      syncUiThemeState(data);
    }
  } catch {
  }
}

function getConversationTitle(conv) {
  if (conv?.isUntitled) return t('conv.untitled');
  if (conv?.isCurrentFallback) return t('conv.current');
  return conv?.title || t('conv.untitled');
}

function renderConversations(conversations, activeId) {
  const select = el('convSelect');
  const prev = select.value;
  const visible = conversations.filter((c) => !c?.isUntitled);
  let sig = `${currentEffectiveLocale}|${activeId || ''}|${visible.length}`;
  for (let i = 0; i < visible.length; i++) {
    const c = visible[i];
    sig += `|${c.id}:${c.title}:${c.stepCount}:${c.isCurrentFallback ? 1 : 0}`;
  }
  const target = activeId || prev || visible[0]?.id || '';
  if (renderMemo.convKey === sig && select.children.length === (visible.length || 1)) {
    if (target && visible.some((c) => c.id === target) && select.value !== target) {
      select.value = target;
    }
    return;
  }
  renderMemo.convKey = sig;
  select.textContent = '';

  if (!visible.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = t('conv.empty');
    select.appendChild(opt);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const conv of visible) {
    const opt = document.createElement('option');
    opt.value = conv.id;
    opt.textContent = t('conv.option', { title: getConversationTitle(conv), steps: conv.stepCount });
    frag.appendChild(opt);
  }
  select.appendChild(frag);

  if (target && visible.some((c) => c.id === target)) {
    select.value = target;
  }
}

function renderAgentSwitchBar(agentTree) {
  const badge = el('ctxAgentRoleBadge');
  const bar = el('agentSwitchBar');
  if (!badge || !bar) return;

  const nodes = Array.isArray(agentTree?.nodes) ? agentTree.nodes : [];
  if (nodes.length <= 1) {
    renderMemo.agentTreeKey = '';
    badge.classList.add('hidden');
    bar.classList.add('hidden');
    bar.textContent = '';
    return;
  }

  const activeId = agentTree.activeId || '';
  let sig = `${currentEffectiveLocale}|${agentTree.rootId}|${activeId}`;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    sig += `|${n.id}:${n.role}:${n.index}:${n.agentName}:${n.contextPct ?? ''}:${n.statusLevel || ''}:${n.stepCount}`;
  }
  if (renderMemo.agentTreeKey === sig) return;
  renderMemo.agentTreeKey = sig;

  const roleText =
    agentTree.activeRole === 'swarm'
      ? `${t('ctx.roleSwarm')}${agentTree.activeAgentName ? ` · ${agentTree.activeAgentName}` : ''}`
      : agentTree.activeRole === 'subagent'
        ? `${t('ctx.roleSubagent')}${agentTree.activeAgentName ? ` · ${agentTree.activeAgentName}` : ''}`
        : t('ctx.roleMain');
  badge.textContent = roleText;
  badge.classList.remove('hidden');

  bar.textContent = '';
  const frag = document.createDocumentFragment();

  for (const node of nodes) {
    const isActive = node.id === activeId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `agent-pill${isActive ? ' active' : ''}`;
    btn.dataset.cascadeId = node.id;
    if (node.statusLevel) btn.dataset.status = node.statusLevel;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(isActive));

    const shortLabel =
      node.role === 'swarm'
        ? `${t('ctx.agentSwarmShort')}${node.index}`
        : node.role === 'subagent'
          ? `${t('ctx.agentSubShort')}${node.index}`
          : t('ctx.agentMainShort');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = shortLabel;
    btn.appendChild(nameSpan);

    if (node.contextPct !== null && Number.isFinite(node.contextPct)) {
      const pctSpan = document.createElement('span');
      pctSpan.className = 'agent-pill-pct';
      pctSpan.textContent = `${node.contextPct.toFixed(1)}%`;
      btn.appendChild(pctSpan);
    }

    const detailName = node.agentName || (node.role === 'main' ? getConversationTitle(node) : shortLabel);
    btn.title = `${detailName} (${node.stepCount || 0})`;
    frag.appendChild(btn);
  }

  bar.appendChild(frag);
  bar.classList.remove('hidden');
}

function getBreakdownLabel(item) {
  if (!item?.key) return item?.label || '';
  const key = `ctx.cat.${item.key}`;
  const translated = t(key);
  return translated === key ? (item.label || item.key) : translated;
}

function renderContextBreakdown(breakdown) {
  const summaryMeta = el('ctxBreakdownSummaryMeta');
  const headEl = el('ctxBreakdownHead');
  const barEl = el('ctxBreakdownBar');
  const groupsEl = el('ctxBreakdownGroups');
  const footEl = el('ctxBreakdownFoot');

  const categories = Array.isArray(breakdown?.categories) ? breakdown.categories : [];
  const baseTokens = Number(breakdown?.baseTokens) || 0;
  const basePct = Number(breakdown?.basePct) || 0;
  const dynamicTokens = Number(breakdown?.dynamicTokens) || 0;
  const dynamicPct = Number(breakdown?.dynamicPct) || 0;

  let bdSig = `${currentEffectiveLocale}|${baseTokens}|${basePct}|${dynamicTokens}|${dynamicPct}|${breakdown?.scaledDown ? 1 : 0}|${breakdown?.residualTokens || 0}|${[...expandedBreakdownKeys].join(',')}`;
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i];
    bdSig += `|${c.key}:${c.label}:${c.group}:${c.tokens}:${c.pct}:${c.estimated ? 1 : 0}:${c.unavailable ? 1 : 0}:${c.residualTokens || 0}`;
    if (Array.isArray(c.children)) {
      for (let j = 0; j < c.children.length; j++) {
        const ch = c.children[j];
        bdSig += `>${ch.key}:${ch.label}:${ch.tokens}:${ch.pct}`;
      }
    }
  }
  if (renderMemo.breakdownKey === bdSig && groupsEl.children.length === 2) {
    return;
  }
  renderMemo.breakdownKey = bdSig;

  summaryMeta.textContent = t('ctx.breakdownSummaryMeta', { basePct, dynPct: dynamicPct });
  headEl.textContent = t('ctx.breakdownHead', {
    baseTokens: fmtCompactTokens(baseTokens),
    basePct,
    dynTokens: fmtCompactTokens(dynamicTokens),
    dynPct: dynamicPct,
  });

  barEl.textContent = '';
  const barFrag = document.createDocumentFragment();
  for (const cat of categories) {
    const pct = Number(cat.pct) || 0;
    if (pct <= 0) continue;
    const seg = document.createElement('div');
    seg.className = 'ctx-bd-seg';
    seg.style.width = `${Math.max(0.6, pct)}%`;
    seg.style.background = BREAKDOWN_COLOR_VAR[cat.key] || 'var(--cm-primary)';
    seg.title = `${getBreakdownLabel(cat)}: ${fmtInt(cat.tokens)} (${pct}%)`;
    barFrag.appendChild(seg);
  }
  barEl.appendChild(barFrag);

  groupsEl.textContent = '';
  const groupDefs = [
    { key: 'base', title: t('ctx.groupBaseTitle'), tokens: baseTokens, pct: basePct },
    { key: 'dynamic', title: t('ctx.groupDynamicTitle'), tokens: dynamicTokens, pct: dynamicPct },
  ];

  const groupsFrag = document.createDocumentFragment();
  for (const gd of groupDefs) {
    const box = document.createElement('div');
    box.className = 'ctx-bd-group';

    const title = document.createElement('div');
    title.className = 'ctx-bd-group-title';
    const tl = document.createElement('span');
    tl.textContent = gd.title;
    const tr = document.createElement('span');
    tr.textContent = `${fmtCompactTokens(gd.tokens)} (${gd.pct}%)`;
    title.appendChild(tl);
    title.appendChild(tr);
    box.appendChild(title);

    for (const cat of categories) {
      if (cat.group !== gd.key) continue;
      const hasChildren = Array.isArray(cat.children) && cat.children.length > 0;
      const isExpanded = hasChildren && expandedBreakdownKeys.has(cat.key);

      const row = document.createElement('div');
      row.className = hasChildren ? 'ctx-bd-row expandable' : 'ctx-bd-row';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'ctx-bd-name';

      if (hasChildren) {
        const caret = document.createElement('span');
        caret.className = 'ctx-bd-caret';
        caret.textContent = isExpanded ? '▾' : '▸';
        nameWrap.appendChild(caret);
      }

      const dot = document.createElement('span');
      dot.className = 'ctx-bd-dot';
      dot.style.background = BREAKDOWN_COLOR_VAR[cat.key] || 'var(--cm-primary)';
      nameWrap.appendChild(dot);

      const labelSpan = document.createElement('span');
      labelSpan.textContent = getBreakdownLabel(cat);
      nameWrap.appendChild(labelSpan);

      if (cat.residualTokens > 0) {
        const tag = document.createElement('span');
        tag.className = 'ctx-bd-tag';
        tag.textContent = t('ctx.tagResidual');
        nameWrap.appendChild(tag);
      } else if (cat.unavailable) {
        const tag = document.createElement('span');
        tag.className = 'ctx-bd-tag';
        tag.textContent = t('ctx.tagMergedBase');
        nameWrap.appendChild(tag);
      } else if (cat.estimated) {
        const tag = document.createElement('span');
        tag.className = 'ctx-bd-tag';
        tag.textContent = t('ctx.tagEstimated');
        nameWrap.appendChild(tag);
      }

      const valWrap = document.createElement('span');
      valWrap.className = 'ctx-bd-val';
      const tokSpan = document.createElement('span');
      tokSpan.textContent = cat.unavailable ? '--' : fmtCompactTokens(cat.tokens);
      const pctSpan = document.createElement('span');
      pctSpan.className = 'ctx-bd-pct';
      pctSpan.textContent = cat.unavailable ? '--' : `${cat.pct ?? 0}%`;
      valWrap.appendChild(tokSpan);
      valWrap.appendChild(pctSpan);

      row.appendChild(nameWrap);
      row.appendChild(valWrap);
      box.appendChild(row);

      if (hasChildren) {
        const childWrap = document.createElement('div');
        childWrap.className = isExpanded ? 'ctx-bd-children' : 'ctx-bd-children hidden';
        for (const ch of cat.children) {
          const cRow = document.createElement('div');
          cRow.className = 'ctx-bd-row';
          const cName = document.createElement('span');
          cName.className = 'ctx-bd-name';
          cName.textContent = getBreakdownLabel(ch);
          const cVal = document.createElement('span');
          cVal.className = 'ctx-bd-val';
          const cTok = document.createElement('span');
          cTok.textContent = fmtCompactTokens(ch.tokens);
          const cPct = document.createElement('span');
          cPct.className = 'ctx-bd-pct';
          cPct.textContent = `${ch.pct ?? 0}%`;
          cVal.appendChild(cTok);
          cVal.appendChild(cPct);
          cRow.appendChild(cName);
          cRow.appendChild(cVal);
          childWrap.appendChild(cRow);
        }
        row.addEventListener('click', () => {
          if (expandedBreakdownKeys.has(cat.key)) {
            expandedBreakdownKeys.delete(cat.key);
          } else {
            expandedBreakdownKeys.add(cat.key);
          }
          const openNow = expandedBreakdownKeys.has(cat.key);
          childWrap.classList.toggle('hidden', !openNow);
          const caretEl = row.querySelector('.ctx-bd-caret');
          if (caretEl) caretEl.textContent = openNow ? '▾' : '▸';
          renderMemo.breakdownKey = '';
        });
        box.appendChild(childWrap);
      }
    }
    groupsFrag.appendChild(box);
  }
  groupsEl.appendChild(groupsFrag);

  const calNote = breakdown?.scaledDown
    ? t('ctx.footScaled')
    : breakdown?.residualTokens > 0
      ? t('ctx.footResidual', { tokens: fmtCompactTokens(breakdown.residualTokens) })
      : '';
  footEl.textContent = t('ctx.foot', { calNote });
}

function renderStepsTable(steps) {
  const tbody = el('stepsTbody');
  let sig = `${currentEffectiveLocale}|${steps.length}`;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    sig += `|${s.stepIndex}:${s.modelLabel}:${s.contextTokens}:${s.cacheHitPct}:${s.outputTokens}:${s.ttftSec}:${s.tps}`;
  }
  const expectedLen = steps.length || 1;
  if (renderMemo.stepsKey === sig && tbody.children.length === expectedLen) {
    return;
  }
  renderMemo.stepsKey = sig;
  tbody.textContent = '';

  if (!steps.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.style.textAlign = 'center';
    td.textContent = t('speedKpi.stepsEmpty');
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const s of steps) {
    const tr = document.createElement('tr');
    const cells = [
      String(s.stepIndex),
      s.modelLabel,
      fmtCompactTokens(s.contextTokens),
      `${s.cacheHitPct}%`,
      fmtInt(s.outputTokens),
      s.ttftSec !== null ? `${s.ttftSec}s` : '--',
      s.tps !== null ? `${s.tps}` : '--',
    ];
    for (const text of cells) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.appendChild(td);
    }
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);
}

async function setTrackedQuota(bucketId) {
  try {
    const res = await apiFetch('/api/tracked-quota', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucketId: bucketId || '' }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await fetchSnapshot(false);
  } catch (err) {
    const banner = el('errorBanner');
    banner.textContent = t('errors.switchQuotaFailed', { err: err?.message || err });
    banner.classList.remove('hidden');
  }
}

function renderQuota(quota, quotaAgeSec, quotaCached) {
  const container = el('quotaGroups');
  const trackedId = quota?.trackedBucketId || '';
  const tracked = quota?.tracked || null;
  const groups = quota?.groups || [];
  const minBucket = Math.floor(Date.now() / 60000);
  let qSig = `${currentEffectiveLocale}|${minBucket}|${quota?.planName || ''}|${trackedId}|${tracked?.isAuto ? 1 : 0}|${tracked?.groupName || ''}|${tracked?.window || ''}|${tracked?.displayName || ''}|${quotaAgeSec}|${quotaCached ? 1 : 0}|${groups.length}`;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    qSig += `|${g.displayName || ''}`;
    for (const b of g.buckets || []) {
      qSig += `:${b.bucketId || ''}:${b.window || ''}:${b.displayName || ''}:${b.remainingPct ?? ''}:${b.resetTime || ''}`;
    }
  }
  if (renderMemo.quotaKey === qSig && container.children.length === (groups.length || 1)) {
    return;
  }
  renderMemo.quotaKey = qSig;

  el('quotaPlanText').textContent = quota?.planName || t('quota.defaultPlan');
  container.textContent = '';

  if (!groups.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = t('quota.empty');
    container.appendChild(empty);
  } else {
    const frag = document.createDocumentFragment();
    for (const g of groups) {
      const groupDiv = document.createElement('div');
      groupDiv.className = 'quota-group';

      const titleDiv = document.createElement('div');
      titleDiv.className = 'quota-group-title';
      titleDiv.textContent = g.displayName || t('quota.defaultGroup');
      groupDiv.appendChild(titleDiv);

      for (const b of g.buckets || []) {
        const bucketDiv = document.createElement('div');
        bucketDiv.className = 'quota-bucket';

        const rowDiv = document.createElement('div');
        rowDiv.className = 'quota-row';

        const leftSpan = document.createElement('span');
        leftSpan.textContent = b.window === '5h'
          ? t('quota.window5h')
          : b.window === 'weekly'
            ? t('quota.windowWeekly')
            : b.displayName;

        const rightWrap = document.createElement('span');
        rightWrap.className = 'quota-row-right';

        const rightSpan = document.createElement('span');
        const pctLabel = b.remainingPct !== null ? `${b.remainingPct}%` : '--';
        rightSpan.textContent = `${pctLabel} · ${fmtCountdown(b.resetTime)}`;

        const isPinned = Boolean(trackedId && b.bucketId === trackedId);
        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = isPinned ? 'quota-pin-btn active' : 'quota-pin-btn';
        pinBtn.textContent = isPinned ? t('quota.pinActive') : t('quota.pin');
        pinBtn.title = isPinned ? t('quota.pinActiveTitle') : t('quota.pinTitle');
        pinBtn.addEventListener('click', () => {
          void setTrackedQuota(isPinned ? '' : b.bucketId);
        });

        rightWrap.appendChild(rightSpan);
        if (b.bucketId) rightWrap.appendChild(pinBtn);

        rowDiv.appendChild(leftSpan);
        rowDiv.appendChild(rightWrap);

        const trackDiv = document.createElement('div');
        trackDiv.className = 'quota-track';

        const fillDiv = document.createElement('div');
        fillDiv.className = `quota-fill ${quotaColorClass(b.remainingPct)}`.trim();
        fillDiv.style.width = `${Math.max(0, Math.min(100, b.remainingPct ?? 0))}%`;
        trackDiv.appendChild(fillDiv);

        bucketDiv.appendChild(rowDiv);
        bucketDiv.appendChild(trackDiv);
        groupDiv.appendChild(bucketDiv);
      }
      frag.appendChild(groupDiv);
    }
    container.appendChild(frag);
  }

  const cacheNote = quotaCached ? t('quota.cacheAge', { sec: quotaAgeSec }) : t('quota.justUpdated');
  const trackWinLabel = tracked?.window === '5h'
    ? t('quota.window5hShort')
    : tracked?.window === 'weekly'
      ? t('quota.windowWeeklyShort')
      : tracked?.displayName;
  const trackNote =
    tracked && !tracked.isAuto
      ? t('quota.trackPrefix', { label: `${tracked.groupName ? `${tracked.groupName} · ` : ''}${trackWinLabel}` })
      : t('quota.autoTrack');
  el('quotaMetaFoot').textContent = t('quota.foot', { trackNote, cacheNote });
}

function renderSettingsQuotaSelect(quota) {
  const sel = el('settingsQuotaSelect');
  if (!sel || document.activeElement === sel) return;
  let sig = `${currentEffectiveLocale}|${quota?.tightestRemainingPct ?? ''}|${quota?.trackedBucketId || ''}`;
  for (const g of quota?.groups || []) {
    sig += `|${g.displayName || ''}`;
    for (const b of g.buckets || []) {
      if (!b.bucketId) continue;
      sig += `:${b.bucketId}:${b.window || ''}:${b.displayName || ''}:${b.remainingPct ?? ''}`;
    }
  }
  if (renderMemo.settingsQuotaKey === sig && sel.children.length > 0) {
    return;
  }
  renderMemo.settingsQuotaKey = sig;
  sel.textContent = '';

  const frag = document.createDocumentFragment();
  const autoPct =
    quota?.tightestRemainingPct !== null && quota?.tightestRemainingPct !== undefined
      ? ` (${quota.tightestRemainingPct}%)`
      : '';
  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.textContent = t('settings.quotaAutoOption', { pct: autoPct });
  frag.appendChild(autoOpt);

  for (const g of quota?.groups || []) {
    const gName = g.displayName || t('quota.defaultGroup');
    for (const b of g.buckets || []) {
      if (!b.bucketId) continue;
      const winLabel = b.window === 'weekly' ? '7d' : b.window === '5h' ? '5h' : b.displayName || '';
      const pctLabel =
        b.remainingPct !== null && b.remainingPct !== undefined ? ` (${b.remainingPct}%)` : '';
      const opt = document.createElement('option');
      opt.value = b.bucketId;
      opt.textContent = `${gName} · ${winLabel}${pctLabel}`;
      frag.appendChild(opt);
    }
  }
  sel.appendChild(frag);
  sel.value = quota?.trackedBucketId || '';
}

function renderSnapshot(snap) {
  lastSnapshot = snap;
  el('errorBanner').classList.add('hidden');
  syncUiThemeState(snap);

  const latest = snap.telemetry?.latest || {};
  const totals = snap.telemetry?.sessionTotals || {};
  const quota = snap.quota || {};

  const pct = Math.max(0, Math.min(100, Number(latest.contextPct) || 0));
  const scalarKey = `${currentEffectiveLocale}|${pct}|${latest.statusLevel || 'safe'}|${latest.contextTokens}|${latest.compactLimit || ''}|${latest.budgetTokens}|${latest.maxTokens || ''}|${latest.inputTokens}|${latest.cacheReadTokens}|${latest.cacheHitPct ?? 0}|${totals.stepCount || 0}|${latest.tps ?? ''}|${latest.ttftSec ?? ''}|${totals.avgTps ?? ''}|${totals.totalTokens || 0}|${totals.uncachedInput || 0}|${totals.cacheRead || 0}|${totals.thinking || 0}|${totals.output || 0}`;
  if (renderMemo.snapScalarKey !== scalarKey) {
    renderMemo.snapScalarKey = scalarKey;
    const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
    const ringFg = el('capsuleRingFg');
    ringFg.style.strokeDashoffset = offset.toFixed(2);
    ringFg.className = `ring-fg ${latest.statusLevel || 'safe'}`;

    el('capsuleCtxPct').textContent = `${Math.round(pct)}%`;

    const statusText =
      latest.statusLevel === 'danger'
        ? t('ctx.statusDanger')
        : latest.statusLevel === 'warn'
          ? t('ctx.statusWarn')
          : t('ctx.statusSafe');
    const pill = el('ctxStatusPill');
    pill.textContent = statusText;
    pill.className = `status-pill ${latest.statusLevel || 'safe'}`;

    el('ctxUsedText').textContent = fmtInt(latest.contextTokens);
    const compactNote = latest.compactLimit
      ? t('ctx.budgetCompact', { limit: fmtInt(latest.compactLimit) })
      : t('ctx.budgetPlain', { limit: fmtInt(latest.budgetTokens) });
    const maxNote = latest.maxTokens ? t('ctx.maxLimitSuffix', { max: fmtInt(latest.maxTokens) }) : '';
    el('ctxBudgetText').textContent = `${compactNote}${maxNote}`;

    const ctxFill = el('ctxProgressFill');
    ctxFill.style.width = `${pct}%`;
    ctxFill.className = `progress-fill ${latest.statusLevel || 'safe'}`;

    el('ctxUncached').textContent = fmtInt(latest.inputTokens);
    el('ctxCacheRead').textContent = fmtInt(latest.cacheReadTokens);
    el('ctxCacheRate').textContent = `${latest.cacheHitPct ?? 0}%`;

    const totalCtx = (latest.inputTokens || 0) + (latest.cacheReadTokens || 0);
    const uncachedPct = totalCtx > 0 ? ((latest.inputTokens || 0) / totalCtx) * 100 : 0;
    const cachedPct = totalCtx > 0 ? ((latest.cacheReadTokens || 0) / totalCtx) * 100 : 0;
    el('splitUncachedBar').style.width = `${uncachedPct.toFixed(1)}%`;
    el('splitCachedBar').style.width = `${cachedPct.toFixed(1)}%`;

    el('sessionStepCount').textContent = t('speedKpi.rounds', { count: totals.stepCount || 0 });
    el('kpiLatestTps').textContent = latest.tps !== null ? `${latest.tps} tok/s` : '--';
    el('kpiLatestTtft').textContent = latest.ttftSec !== null ? `${latest.ttftSec} s` : '--';
    el('kpiAvgTps').textContent = totals.avgTps !== null ? `${totals.avgTps} tok/s` : '--';
    el('kpiTotalTokens').textContent = fmtCompactTokens(totals.totalTokens || 0);

    el('sumUncached').textContent = fmtCompactTokens(totals.uncachedInput || 0);
    el('sumCache').textContent = fmtCompactTokens(totals.cacheRead || 0);
    el('sumThinking').textContent = fmtCompactTokens(totals.thinking || 0);
    el('sumOutput').textContent = fmtCompactTokens(totals.output || 0);
  }

  renderConversations(
    snap.conversations || [],
    snap.agentTree?.rootId || snap.activeConversation?.id || selectedConversationId
  );
  renderAgentSwitchBar(snap.agentTree || null);
  renderSettingsQuotaSelect(quota);
  renderContextBreakdown(snap.telemetry?.contextBreakdown);
  renderStepsTable(snap.telemetry?.recentSteps || []);
  renderQuota(quota, snap.quotaAgeSec ?? 0, Boolean(snap.quotaCached));
}

async function fetchSnapshot(forceQuota = false) {
  if (inFlight) return;
  inFlight = true;
  if (forceQuota) el('refreshQuotaBtn').disabled = true;

  try {
    const endpoint = forceQuota ? '/api/refresh-quota' : '/api/snapshot';
    const res = await apiFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cascadeId: selectedConversationId, source: 'panel' }),
    });
    const data = await res.json();
    if (!res.ok || data?.error) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    if (!selectedConversationId && data?.activeConversation?.id) {
      selectedConversationId = data.activeConversation.id;
    }
    renderSnapshot(data);
  } catch (err) {
    const banner = el('errorBanner');
    banner.textContent = t('errors.loadFailed', { err: err?.message || err });
    banner.classList.remove('hidden');
  } finally {
    inFlight = false;
    el('refreshQuotaBtn').disabled = false;
  }
}

function renderUsageDistribution(data) {
  lastUsageData = data;
  const listEl = el('usageDistList');
  const footEl = el('usageDistFoot');
  const badgeEl = el('usageTotalBadge');
  const models = Array.isArray(data?.models) ? data.models : [];

  let uSig = `${currentEffectiveLocale}|${data?.totalTokens || 0}|${data?.estimatedCostUsd ?? ''}|${data?.totalCalls || 0}|${data?.conversationCount || 0}|${data?.skippedConversations || 0}|${models.length}`;
  for (let i = 0; i < models.length; i++) {
    const m = models[i];
    uSig += `|${m.modelId || ''}:${m.modelLabel || ''}:${m.totalTokens}:${m.sharePct ?? 0}:${m.estimatedCostUsd ?? ''}:${m.inputTokens}:${m.cacheReadTokens}:${m.outputTokens}:${m.calls}`;
  }
  const expectedLen = models.length || 1;
  if (renderMemo.usageKey === uSig && listEl.children.length === expectedLen) {
    renderUsageHeatmap(data);
    return;
  }
  renderMemo.usageKey = uSig;

  listEl.textContent = '';

  const totalText = fmtCompactTokens(data?.totalTokens || 0);
  const totalUsdStr =
    data?.estimatedCostUsd !== null && data?.estimatedCostUsd !== undefined
      ? fmtUsd(data.estimatedCostUsd)
      : null;
  badgeEl.textContent = totalUsdStr
    ? t('usage.totalWithUsd', { total: totalText, usd: totalUsdStr })
    : t('usage.totalPlain', { total: totalText });

  if (!models.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = t('usage.empty');
    listEl.appendChild(empty);
  } else {
    const frag = document.createDocumentFragment();
    models.forEach((m, idx) => {
      const color = MODEL_COLORS[idx % MODEL_COLORS.length];
      const item = document.createElement('div');
      item.className = 'dist-item';

      const head = document.createElement('div');
      head.className = 'dist-head';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'dist-name';

      const dot = document.createElement('span');
      dot.className = 'dist-dot';
      dot.style.background = color;

      const nameText = document.createElement('span');
      nameText.className = 'dist-name-text';
      nameText.textContent = m.modelLabel || m.modelId || t('common.unknown');

      nameWrap.appendChild(dot);
      nameWrap.appendChild(nameText);

      const valWrap = document.createElement('span');
      valWrap.className = 'dist-val';
      valWrap.textContent = `${fmtCompactTokens(m.totalTokens)}`;

      const pctSpan = document.createElement('span');
      pctSpan.className = 'dist-val-pct';
      pctSpan.textContent = `(${m.sharePct ?? 0}%)`;
      valWrap.appendChild(pctSpan);

      const usdStr =
        m.estimatedCostUsd !== null && m.estimatedCostUsd !== undefined
          ? fmtUsd(m.estimatedCostUsd)
          : null;
      if (usdStr) {
        const sepSpan = document.createElement('span');
        sepSpan.className = 'dist-val-pct';
        sepSpan.textContent = '·';
        const costSpan = document.createElement('span');
        costSpan.className = 'dist-val-cost';
        costSpan.textContent = `${usdStr} USD`;
        valWrap.appendChild(sepSpan);
        valWrap.appendChild(costSpan);
      }

      head.appendChild(nameWrap);
      head.appendChild(valWrap);

      const track = document.createElement('div');
      track.className = 'dist-track';

      const fillWrap = document.createElement('div');
      fillWrap.className = 'dist-fill-wrap';
      const pctNum = Math.max(0, Math.min(100, Number(m.sharePct) || 0));
      fillWrap.style.width = pctNum > 0 ? `max(4px, ${pctNum}%)` : '0%';
      fillWrap.style.background = color;

      const modelTotal = Math.max(0, Number(m.totalTokens) || 0);
      const uncachedNum = Math.max(0, Number(m.inputTokens) || 0);
      const uncachedRatio = modelTotal > 0 ? Math.min(100, (uncachedNum / modelTotal) * 100) : 0;

      const uncachedSeg = document.createElement('div');
      uncachedSeg.className = 'dist-fill-uncached';
      uncachedSeg.style.width = `${uncachedRatio.toFixed(1)}%`;

      const otherSeg = document.createElement('div');
      otherSeg.className = 'dist-fill-other';
      otherSeg.style.width = `${(100 - uncachedRatio).toFixed(1)}%`;

      fillWrap.appendChild(uncachedSeg);
      fillWrap.appendChild(otherSeg);
      track.appendChild(fillWrap);

      const sub = document.createElement('div');
      sub.className = 'dist-sub';

      for (const text of [
        t('usage.calls', { count: fmtInt(m.calls) }),
        t('usage.uncachedInput', { tokens: fmtCompactTokens(m.inputTokens) }),
        t('usage.cache', { tokens: fmtCompactTokens(m.cacheReadTokens) }),
        t('usage.output', { tokens: fmtCompactTokens(m.outputTokens) }),
      ]) {
        const span = document.createElement('span');
        span.textContent = text;
        sub.appendChild(span);
      }

      item.appendChild(head);
      item.appendChild(track);
      item.appendChild(sub);
      frag.appendChild(item);
    });
    listEl.appendChild(frag);
  }

  const usdNote = totalUsdStr ? t('usage.footUsd', { usd: totalUsdStr }) : '';
  const skipNote = data?.skippedConversations > 0
    ? t('usage.footSkipped', { count: data.skippedConversations })
    : '';
  footEl.textContent =
    t('usage.footTotal', { total: totalText }) +
    usdNote +
    t('usage.footCalls', { calls: fmtInt(data?.totalCalls || 0) }) +
    t('usage.footConvs', { convs: fmtInt(data?.conversationCount || 0) }) +
    skipNote +
    t('usage.footLocal');

  renderUsageHeatmap(data);
}

function getHeatmapLevel(val, minVal, maxVal) {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return 0;
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) return 2;
  const ratio = (val - minVal) / (maxVal - minVal);
  if (ratio < 0.25) return 1;
  if (ratio < 0.5) return 2;
  if (ratio < 0.75) return 3;
  return 4;
}

function formatHeatmapValue(metric, cell) {
  if (!cell || cell.calls <= 0) return t('heatmap.noCalls');
  if (metric === 'calls') return t('heatmap.callsCount', { count: fmtInt(cell.calls) });
  if (metric === 'ttftSec') {
    return cell.medianTtftSec !== null
      ? t('heatmap.medianTtft', { val: Number(cell.medianTtftSec).toFixed(2) })
      : t('heatmap.noTtft');
  }
  return t('heatmap.tokensVal', { tokens: fmtCompactTokens(cell.tokens) });
}

function renderUsageHeatmap(data) {
  const container = el('usageHeatmapContainer');
  if (!container) return;

  if (!data?.hasEnoughPeriod || !data?.heatmap?.matrix) {
    const emptySig = `${currentEffectiveLocale}|empty`;
    if (renderMemo.heatmapKey === emptySig && container.children.length === 1) return;
    renderMemo.heatmapKey = emptySig;
    container.textContent = '';
    const empty = document.createElement('div');
    empty.className = 'heatmap-empty';
    empty.textContent = t('heatmap.empty');
    container.appendChild(empty);
    return;
  }

  const hm = data.heatmap;
  const metric = selectedHeatmapMetric;
  const range = hm.ranges?.[metric] || { min: 0, max: 0 };
  let hmSig = `${currentEffectiveLocale}|${metric}|${range.min}|${range.max}`;
  for (let d = 0; d < 7; d++) {
    const row = hm.matrix[d] || [];
    for (let s = 0; s < 12; s++) {
      const cell = row[s];
      hmSig += cell ? `:${cell.tokens},${cell.calls},${cell.medianTtftSec}` : ':0';
    }
  }
  if (renderMemo.heatmapKey === hmSig && container.children.length === 3) {
    return;
  }
  renderMemo.heatmapKey = hmSig;
  container.textContent = '';

  const head = document.createElement('div');
  head.className = 'heatmap-head';
  const subtitle = document.createElement('span');
  subtitle.className = 'heatmap-subtitle';
  subtitle.textContent = t('heatmap.subtitle');
  const readout = document.createElement('span');
  readout.className = 'heatmap-readout';
  readout.textContent = t('heatmap.hoverHint');
  head.appendChild(subtitle);
  head.appendChild(readout);
  container.appendChild(head);

  const wrap = document.createElement('div');
  wrap.className = 'heatmap-wrap';
  const dayLabels = Array.from({ length: 7 }, (_, i) => t(`heatmap.day.${i}`));
  const slotLabels = hm.slotLabels || [];

  for (let d = 0; d < 7; d++) {
    const rowDiv = document.createElement('div');
    rowDiv.className = 'heatmap-row';

    const daySpan = document.createElement('span');
    daySpan.className = 'heatmap-day-label';
    daySpan.textContent = dayLabels[d] || '';
    rowDiv.appendChild(daySpan);

    for (let s = 0; s < 12; s++) {
      const cell = hm.matrix[d]?.[s] || { tokens: 0, calls: 0, medianTtftSec: null };
      const val = metric === 'calls' ? cell.calls : metric === 'ttftSec' ? cell.medianTtftSec : cell.tokens;
      const lv = cell.calls > 0 ? getHeatmapLevel(val, range.min, range.max) : 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `heatmap-cell lv${lv}`;
      const labelText = t('heatmap.cellLabel', {
        day: dayLabels[d],
        slot: slotLabels[s] || '',
        val: formatHeatmapValue(metric, cell),
      });
      btn.title = labelText;
      btn.setAttribute('aria-label', labelText);
      rowDiv.appendChild(btn);
    }
    wrap.appendChild(rowDiv);
  }
  const showReadout = (e) => {
    const target = e.target;
    if (target && target.title) readout.textContent = target.title;
  };
  wrap.addEventListener('mouseover', showReadout);
  wrap.addEventListener('focusin', showReadout);

  const axisX = document.createElement('div');
  axisX.className = 'heatmap-axis-x';
  axisX.appendChild(document.createElement('span'));
  const ticks = document.createElement('div');
  ticks.className = 'heatmap-ticks';
  for (let h = 0; h <= 24; h += 2) {
    const tick = document.createElement('span');
    tick.textContent = String(h);
    ticks.appendChild(tick);
  }
  axisX.appendChild(ticks);
  wrap.appendChild(axisX);
  container.appendChild(wrap);

  const legend = document.createElement('div');
  legend.className = 'heatmap-legend';
  const desc = document.createElement('span');
  if (metric === 'calls') desc.textContent = t('heatmap.descCalls');
  else if (metric === 'ttftSec') desc.textContent = t('heatmap.descTtft');
  else desc.textContent = t('heatmap.descTokens');

  const scale = document.createElement('span');
  scale.className = 'heatmap-scale';
  const minText =
    metric === 'ttftSec'
      ? (range.min !== null ? `${Number(range.min).toFixed(1)}s` : '--')
      : metric === 'calls'
        ? t('heatmap.callsUnit', { count: fmtInt(range.min || 0) })
        : fmtCompactTokens(range.min || 0);
  const maxText =
    metric === 'ttftSec'
      ? (range.max !== null ? `${Number(range.max).toFixed(1)}s+` : '--')
      : metric === 'calls'
        ? t('heatmap.callsUnit', { count: fmtInt(range.max || 0) })
        : fmtCompactTokens(range.max || 0);

  const minSpan = document.createElement('span');
  minSpan.textContent = minText;
  scale.appendChild(minSpan);
  for (let lv = 0; lv <= 4; lv++) {
    const sw = document.createElement('span');
    sw.className = `heatmap-swatch lv${lv}`;
    scale.appendChild(sw);
  }
  const maxSpan = document.createElement('span');
  maxSpan.textContent = maxText;
  scale.appendChild(maxSpan);

  legend.appendChild(desc);
  legend.appendChild(scale);
  container.appendChild(legend);
}

async function fetchUsageDistribution(force = false) {
  const seq = ++usageReqSeq;
  try {
    const res = await apiFetch('/api/usage-distribution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ window: selectedUsageWindow, force }),
    });
    const data = await res.json();
    if (seq !== usageReqSeq) return;
    if (!res.ok || data?.error) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    usageLoadedOnce = true;
    renderUsageDistribution(data);
  } catch (err) {
    if (seq !== usageReqSeq) return;
    const listEl = el('usageDistList');
    listEl.textContent = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'muted';
    errDiv.textContent = t('usage.loadError', { err: err?.message || err });
    listEl.appendChild(errDiv);
  }
}

function makeDeltaSpan(label, pct, lowerIsBetter) {
  const span = document.createElement('span');
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) {
    span.textContent = `${label} --`;
    return span;
  }
  const num = Number(pct);
  const sign = num > 0 ? '+' : '';
  const isGood = lowerIsBetter ? num <= 0 : num >= 0;
  const labelNode = document.createTextNode(`${label} `);
  const valSpan = document.createElement('span');
  valSpan.className = num === 0 ? '' : (isGood ? 'delta-good' : 'delta-bad');
  valSpan.textContent = `${sign}${num}%`;
  span.appendChild(labelNode);
  span.appendChild(valSpan);
  return span;
}

function createSpeedMetricCell(label, value, highlight = false) {
  const cell = document.createElement('div');
  cell.className = 'speed-metric-cell';
  const lbl = document.createElement('span');
  lbl.className = 'speed-metric-label';
  lbl.textContent = label;
  const val = document.createElement('span');
  val.className = highlight ? 'speed-metric-val highlight' : 'speed-metric-val';
  val.textContent = value;
  cell.appendChild(lbl);
  cell.appendChild(val);
  return cell;
}

function formatSpeedDateLabel(row) {
  if (!row || !row.mmdd) return row?.label || '';
  if (row.isHourly) {
    return row.dayTag === 'today'
      ? t('speed.todayHourly', { hhmm: row.hhmm })
      : `${row.mmdd} ${row.hhmm}`;
  }
  if (row.dayTag === 'today') return t('speed.todaySuffix', { mmdd: row.mmdd });
  if (row.dayTag === 'yesterday') return t('speed.yesterdaySuffix', { mmdd: row.mmdd });
  return row.mmdd;
}

function formatTierLabel(tierObj) {
  if (tierObj?.tierKey === 'unknown') return t('speed.tierUnknown');
  return tierObj?.tierKey || tierObj?.tier || t('speed.tierUnknown');
}

function renderSpeedAnalysis(data) {
  lastSpeedData = data;
  const filterBar = el('speedFilterBar');
  const filterLabel = el('speedFilterLabel');
  const filterSelect = el('speedFilterSelect');
  const baselineBox = el('speedBaselineBox');
  const listEl = el('speedList');

  let spdSig = `${currentEffectiveLocale}|${selectedSpeedView}|${data?.totalSamples || 0}`;
  if (selectedSpeedView === 'byDate') {
    const models = data?.byDate?.availableModels || [];
    const selectedId = data?.byDate?.selectedModelId || '';
    const vs = data?.byDate?.todayVsBaseline;
    const base = data?.byDate?.baseline;
    const rows = data?.byDate?.rows || [];
    spdSig += `|${selectedId}|${models.map((m) => `${m.modelId}:${m.modelLabel}:${m.sampleCount}`).join(',')}|${base?.sampleCount || 0}:${vs?.todaySampleCount ?? ''}:${vs?.baselineSampleCount ?? ''}:${vs?.ttftDeltaPct ?? ''}:${vs?.tpsDeltaPct ?? ''}:${vs?.totalDeltaPct ?? ''}`;
    for (const r of rows) {
      spdSig += `|${r.mmdd}:${r.hhmm}:${r.isHourly ? 1 : 0}:${r.dayTag}:${r.label}:${r.isInsufficient ? 1 : 0}:${r.sampleCount}:${r.medianTtftSec}:${r.medianTps}:${r.medianTotalSec}:${r.medianOutputTokens}:${r.medianThinkingTokens}`;
    }
    if (renderMemo.speedKey === spdSig && listEl.children.length === (rows.length || 1)) {
      return;
    }
  } else if (selectedSpeedView === 'byRoute') {
    const routes = data?.byRoute || [];
    for (const r of routes) {
      spdSig += `|${r.modelId}:${r.modelLabel}:${r.shortModelId}:${r.isInsufficient ? 1 : 0}:${r.sampleCount}:${r.medianTtftSec}:${r.medianTps}:${r.medianTotalSec}:${r.medianOutputTokens}:${r.medianThinkingTokens}`;
    }
    if (renderMemo.speedKey === spdSig && listEl.children.length === (routes.length || 1)) {
      return;
    }
  } else {
    const families = data?.byThinkingTier?.availableFamilies || [];
    const famSel = (!selectedSpeedFamily || !families.some((f) => f.family === selectedSpeedFamily))
      ? (families[0]?.family || '')
      : selectedSpeedFamily;
    const group = (data?.byThinkingTier?.groups || []).find((g) => g.family === famSel);
    const tiers = group?.tiers || [];
    spdSig += `|${famSel}|${families.map((f) => `${f.family}:${f.sampleCount}`).join(',')}`;
    for (const tierObj of tiers) {
      spdSig += `|${tierObj.tierKey}:${tierObj.tier}:${tierObj.isInsufficient ? 1 : 0}:${tierObj.sampleCount}:${tierObj.medianTotalSec}:${tierObj.medianTtftSec}:${tierObj.medianTps}:${tierObj.medianThinkingTokens}:${tierObj.medianOutputTokens}`;
    }
    if (renderMemo.speedKey === spdSig && listEl.children.length === (tiers.length || 1)) {
      return;
    }
  }
  renderMemo.speedKey = spdSig;

  el('speedSampleBadge').textContent = t('speed.samplesBadge', { count: fmtInt(data?.totalSamples || 0) });
  listEl.textContent = '';

  if (selectedSpeedView === 'byDate') {
    filterBar.classList.remove('hidden');
    filterLabel.textContent = t('speed.filterModel');
    const models = data?.byDate?.availableModels || [];
    const selectedId = data?.byDate?.selectedModelId || '';
    selectedSpeedModelId = selectedId;

    filterSelect.textContent = '';
    const selFrag = document.createDocumentFragment();
    if (!models.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = t('speed.noModels');
      selFrag.appendChild(opt);
      filterSelect.appendChild(selFrag);
    } else {
      for (const m of models) {
        const opt = document.createElement('option');
        opt.value = m.modelId;
        opt.textContent = t('speed.modelOption', { label: m.modelLabel, count: m.sampleCount });
        selFrag.appendChild(opt);
      }
      filterSelect.appendChild(selFrag);
      filterSelect.value = selectedId;
    }

    const vs = data?.byDate?.todayVsBaseline;
    const base = data?.byDate?.baseline;
    if (vs && base && base.sampleCount > 0) {
      baselineBox.classList.remove('hidden');
      baselineBox.textContent = '';
      const head = document.createElement('div');
      head.className = 'muted';
      head.textContent = t('speed.baselineTitle', {
        today: vs.todaySampleCount,
        base: vs.baselineSampleCount,
      });
      const row = document.createElement('div');
      row.className = 'speed-baseline-metrics';
      row.appendChild(makeDeltaSpan('TTFT', vs.ttftDeltaPct, true));
      row.appendChild(makeDeltaSpan('TPS', vs.tpsDeltaPct, false));
      row.appendChild(makeDeltaSpan(t('speed.deltaTotal'), vs.totalDeltaPct, true));
      baselineBox.appendChild(head);
      baselineBox.appendChild(row);
    } else {
      baselineBox.classList.add('hidden');
    }

    const rows = data?.byDate?.rows || [];
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = t('speed.emptyDate');
      listEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const r of rows) {
      const item = document.createElement('div');
      item.className = 'speed-item';
      const head = document.createElement('div');
      head.className = 'speed-item-head';
      const title = document.createElement('span');
      title.className = 'speed-item-title';
      title.textContent = formatSpeedDateLabel(r);
      if (r.isInsufficient) {
        const badge = document.createElement('span');
        badge.className = 'insufficient-badge';
        badge.textContent = t('speed.insufficient');
        title.appendChild(badge);
      }
      const right = document.createElement('span');
      right.className = 'muted';
      right.textContent = t('speed.calls', { count: fmtInt(r.sampleCount) });
      head.appendChild(title);
      head.appendChild(right);

      const grid = document.createElement('div');
      grid.className = 'speed-metrics-grid';
      grid.appendChild(createSpeedMetricCell(t('speed.medianTtft'), fmtSec(r.medianTtftSec)));
      grid.appendChild(createSpeedMetricCell(t('speed.medianTps'), fmtTps(r.medianTps)));
      grid.appendChild(createSpeedMetricCell(t('speed.medianTotal'), fmtSec(r.medianTotalSec)));

      const sub = document.createElement('div');
      sub.className = 'speed-item-sub';
      sub.textContent = t('speed.dateSub', {
        out: fmtInt(r.medianOutputTokens),
        think: fmtInt(r.medianThinkingTokens),
      });

      item.appendChild(head);
      item.appendChild(grid);
      item.appendChild(sub);
      frag.appendChild(item);
    }
    listEl.appendChild(frag);
    return;
  }

  baselineBox.classList.add('hidden');

  if (selectedSpeedView === 'byRoute') {
    filterBar.classList.add('hidden');
    const routes = data?.byRoute || [];
    if (!routes.length) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = t('speed.emptyRoute');
      listEl.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const r of routes) {
      const item = document.createElement('div');
      item.className = 'speed-item';
      const head = document.createElement('div');
      head.className = 'speed-item-head';
      const title = document.createElement('span');
      title.className = 'speed-item-title';
      const lbl = document.createElement('span');
      lbl.textContent = r.modelLabel;
      const idBadge = document.createElement('span');
      idBadge.className = 'short-id-badge';
      idBadge.textContent = r.shortModelId;
      title.appendChild(lbl);
      title.appendChild(idBadge);
      if (r.isInsufficient) {
        const badge = document.createElement('span');
        badge.className = 'insufficient-badge';
        badge.textContent = t('speed.insufficient');
        title.appendChild(badge);
      }
      const right = document.createElement('span');
      right.className = 'muted';
      right.textContent = t('speed.calls', { count: fmtInt(r.sampleCount) });
      head.appendChild(title);
      head.appendChild(right);

      const grid = document.createElement('div');
      grid.className = 'speed-metrics-grid';
      grid.appendChild(createSpeedMetricCell(t('speed.medianTtft'), fmtSec(r.medianTtftSec)));
      grid.appendChild(createSpeedMetricCell(t('speed.medianTps'), fmtTps(r.medianTps)));
      grid.appendChild(createSpeedMetricCell(t('speed.medianTotal'), fmtSec(r.medianTotalSec)));

      const sub = document.createElement('div');
      sub.className = 'speed-item-sub';
      sub.textContent = t('speed.dateSub', {
        out: fmtInt(r.medianOutputTokens),
        think: fmtInt(r.medianThinkingTokens),
      });

      item.appendChild(head);
      item.appendChild(grid);
      item.appendChild(sub);
      frag.appendChild(item);
    }
    listEl.appendChild(frag);
    return;
  }

  filterBar.classList.remove('hidden');
  filterLabel.textContent = t('speed.filterFamily');
  const families = data?.byThinkingTier?.availableFamilies || [];
  if (!selectedSpeedFamily || !families.some((f) => f.family === selectedSpeedFamily)) {
    selectedSpeedFamily = families[0]?.family || '';
  }

  filterSelect.textContent = '';
  const selFrag = document.createDocumentFragment();
  if (!families.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = t('speed.noFamilies');
    selFrag.appendChild(opt);
    filterSelect.appendChild(selFrag);
  } else {
    for (const f of families) {
      const opt = document.createElement('option');
      opt.value = f.family;
      opt.textContent = t('speed.modelOption', { label: f.family, count: f.sampleCount });
      selFrag.appendChild(opt);
    }
    filterSelect.appendChild(selFrag);
    filterSelect.value = selectedSpeedFamily;
  }

  const group = (data?.byThinkingTier?.groups || []).find((g) => g.family === selectedSpeedFamily);
  const tiers = group?.tiers || [];
  if (!tiers.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = t('speed.emptyTier');
    listEl.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const tierObj of tiers) {
    const item = document.createElement('div');
    item.className = 'speed-item';
    const head = document.createElement('div');
    head.className = 'speed-item-head';
    const title = document.createElement('span');
    title.className = 'speed-item-title';
    title.textContent = `${group.family} · ${formatTierLabel(tierObj)}`;
    if (tierObj.isInsufficient) {
      const badge = document.createElement('span');
      badge.className = 'insufficient-badge';
      badge.textContent = t('speed.insufficient');
      title.appendChild(badge);
    }
    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = t('speed.calls', { count: fmtInt(tierObj.sampleCount) });
    head.appendChild(title);
    head.appendChild(right);

    const grid = document.createElement('div');
    grid.className = 'speed-metrics-grid tier-primary';
    grid.appendChild(createSpeedMetricCell(t('speed.medianTotal'), fmtSec(tierObj.medianTotalSec), true));
    grid.appendChild(createSpeedMetricCell(t('speed.medianTtft'), fmtSec(tierObj.medianTtftSec), true));

    const sub = document.createElement('div');
    sub.className = 'speed-item-sub';
    sub.textContent = t('speed.tierSub', {
      tps: fmtTps(tierObj.medianTps),
      think: fmtInt(tierObj.medianThinkingTokens),
      out: fmtInt(tierObj.medianOutputTokens),
    });

    item.appendChild(head);
    item.appendChild(grid);
    item.appendChild(sub);
    frag.appendChild(item);
  }
  listEl.appendChild(frag);
}

async function fetchSpeedAnalysis(force = false) {
  const seq = ++speedReqSeq;
  try {
    const res = await apiFetch('/api/speed-analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        window: selectedSpeedWindow,
        lengthBucket: selectedSpeedBucket,
        dateModelId: selectedSpeedView === 'byDate' ? selectedSpeedModelId : '',
        force,
      }),
    });
    const data = await res.json();
    if (seq !== speedReqSeq) return;
    if (!res.ok || data?.error) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    speedLoadedOnce = true;
    renderSpeedAnalysis(data);
  } catch (err) {
    if (seq !== speedReqSeq) return;
    const listEl = el('speedList');
    listEl.textContent = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'muted';
    errDiv.textContent = t('speed.loadError', { err: err?.message || err });
    listEl.appendChild(errDiv);
  }
}

function updateActiveTabPolling() {
  if (usagePollTimer) {
    clearInterval(usagePollTimer);
    usagePollTimer = null;
  }
  if (speedPollTimer) {
    clearInterval(speedPollTimer);
    speedPollTimer = null;
  }
  if (document.hidden) return;
  if (activeTab === 'tab2') {
    usagePollTimer = setInterval(() => {
      if (!document.hidden && activeTab === 'tab2') void fetchUsageDistribution(false);
    }, USAGE_POLL_INTERVAL_MS);
  }
  if (activeTab === 'tab3') {
    speedPollTimer = setInterval(() => {
      if (!document.hidden && activeTab === 'tab3') void fetchSpeedAnalysis(false);
    }, SPEED_POLL_INTERVAL_MS);
  }
}

function startPolling() {
  stopPolling();
  if (document.hidden) return;
  pollTimer = setInterval(() => {
    if (!document.hidden) void fetchSnapshot(false);
  }, POLL_INTERVAL_MS);
  updateActiveTabPolling();
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (usagePollTimer) {
    clearInterval(usagePollTimer);
    usagePollTimer = null;
  }
  if (speedPollTimer) {
    clearInterval(speedPollTimer);
    speedPollTimer = null;
  }
}

function switchMainTab(tabId) {
  if (!['tab1', 'tab2', 'tab3', 'tab4'].includes(tabId)) return;
  activeTab = tabId;
  for (const btn of el('mainTabs').querySelectorAll('.main-tab')) {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  el('panelTab1').classList.toggle('hidden', tabId !== 'tab1');
  el('panelTab2').classList.toggle('hidden', tabId !== 'tab2');
  el('panelTab3').classList.toggle('hidden', tabId !== 'tab3');
  el('panelTab4').classList.toggle('hidden', tabId !== 'tab4');

  if (tabId === 'tab2' && !usageLoadedOnce) {
    void fetchUsageDistribution(false);
  } else if (tabId === 'tab3' && !speedLoadedOnce) {
    void fetchSpeedAnalysis(false);
  } else if (tabId === 'tab4') {
    void fetchUiSettings();
    void callOverlay('status');
  }
  updateActiveTabPolling();
}

function applyOverlayButtonState(state) {
  const btn = el('overlayToggleBtn');
  const setBtn = el('settingsOverlayToggleBtn');
  const resetBtn = el('settingsResetPosBtn');
  if (!btn || !setBtn || !resetBtn) return;
  if (!state) return;
  if (state.error) {
    btn.classList.add('hidden');
    setBtn.disabled = true;
    setBtn.textContent = t('settings.overlayUnreachable');
    return;
  }
  if (!state.supported) {
    btn.classList.add('hidden');
    setBtn.disabled = true;
    setBtn.textContent = t('settings.overlayWindowsOnly');
    resetBtn.disabled = true;
    return;
  }
  btn.classList.remove('hidden');
  btn.classList.toggle('active', Boolean(state.running));
  btn.textContent = state.running ? t('capsule.overlayOn') : t('capsule.overlayOff');
  setBtn.disabled = false;
  resetBtn.disabled = false;
  setBtn.classList.toggle('active', Boolean(state.running));
  setBtn.textContent = state.running ? t('settings.overlayOnLong') : t('settings.overlayOffLong');
}

async function callOverlay(action) {
  try {
    const res = await apiFetch('/api/overlay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const state = await res.json();
    lastOverlayState = res.ok ? state : { supported: false };
    applyOverlayButtonState(lastOverlayState);
  } catch {
    lastOverlayState = { error: true };
    applyOverlayButtonState(lastOverlayState);
  }
}

el('mainTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.main-tab');
  if (!btn?.dataset?.tab) return;
  switchMainTab(btn.dataset.tab);
});

el('convSelect').addEventListener('change', (e) => {
  selectedConversationId = e.target.value;
  void fetchSnapshot(false);
});

el('agentSwitchBar')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.agent-pill');
  if (!btn?.dataset?.cascadeId) return;
  selectedConversationId = btn.dataset.cascadeId;
  void fetchSnapshot(false);
});

el('refreshQuotaBtn').addEventListener('click', () => {
  void fetchSnapshot(true);
  if (activeTab === 'tab2') void fetchUsageDistribution(true);
  if (activeTab === 'tab3') void fetchSpeedAnalysis(true);
});

el('usageRangeTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.range-tab');
  if (!btn) return;
  const win = btn.dataset.window;
  if (!win || win === selectedUsageWindow) return;
  selectedUsageWindow = win;
  for (const tab of el('usageRangeTabs').querySelectorAll('.range-tab')) {
    const active = tab.dataset.window === win;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  void fetchUsageDistribution(false);
});

el('speedRangeTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.range-tab');
  if (!btn) return;
  const win = btn.dataset.window;
  if (!win || win === selectedSpeedWindow) return;
  selectedSpeedWindow = win;
  for (const tab of el('speedRangeTabs').querySelectorAll('.range-tab')) {
    const active = tab.dataset.window === win;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  void fetchSpeedAnalysis(false);
});

el('speedLengthTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.range-tab');
  if (!btn) return;
  const bucket = btn.dataset.bucket;
  if (!bucket || bucket === selectedSpeedBucket) return;
  selectedSpeedBucket = bucket;
  for (const tab of el('speedLengthTabs').querySelectorAll('.range-tab')) {
    const active = tab.dataset.bucket === bucket;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  void fetchSpeedAnalysis(false);
});

el('speedViewTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.view-tab');
  if (!btn) return;
  const view = btn.dataset.view;
  if (!view || view === selectedSpeedView) return;
  selectedSpeedView = view;
  for (const tab of el('speedViewTabs').querySelectorAll('.view-tab')) {
    const active = tab.dataset.view === view;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  if (lastSpeedData) renderSpeedAnalysis(lastSpeedData);
  else void fetchSpeedAnalysis(false);
});

el('speedFilterSelect').addEventListener('change', (e) => {
  if (selectedSpeedView === 'byDate') {
    selectedSpeedModelId = e.target.value;
    void fetchSpeedAnalysis(false);
  } else if (selectedSpeedView === 'byThinkingTier') {
    selectedSpeedFamily = e.target.value;
    if (lastSpeedData) renderSpeedAnalysis(lastSpeedData);
  }
});

el('overlayThemeGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn?.dataset?.mode) return;
  void saveUiTheme({ overlay: btn.dataset.mode });
});

el('panelThemeGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn?.dataset?.mode) return;
  void saveUiTheme({ panel: btn.dataset.mode });
});

el('uiLocaleGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn?.dataset?.locale) return;
  void saveUiLocale(btn.dataset.locale);
});

el('overlayBreakdownGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn || btn.dataset.show === undefined) return;
  void saveOverlayOptions({ showContextBreakdown: btn.dataset.show === 'true' });
});

el('settingsQuotaSelect').addEventListener('change', (e) => {
  void setTrackedQuota(e.target.value || '');
});

el('heatmapMetricTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn?.dataset?.metric || btn.dataset.metric === selectedHeatmapMetric) return;
  selectedHeatmapMetric = btn.dataset.metric;
  for (const tab of el('heatmapMetricTabs').querySelectorAll('.seg-btn')) {
    const active = tab.dataset.metric === selectedHeatmapMetric;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  if (lastUsageData) renderUsageHeatmap(lastUsageData);
});

el('overlayToggleBtn').addEventListener('click', () => {
  void callOverlay('toggle');
});

el('settingsOverlayToggleBtn').addEventListener('click', () => {
  void callOverlay('toggle');
});

el('settingsResetPosBtn').addEventListener('click', async () => {
  const foot = el('settingsFoot');
  try {
    const res = await apiFetch('/api/overlay-position', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset' }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    foot.textContent = t('settings.resetPosDone');
  } catch (err) {
    foot.textContent = t('settings.resetPosError', { err: err?.message || err });
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopPolling();
  } else {
    void fetchSnapshot(false);
    if (activeTab === 'tab2') void fetchUsageDistribution(false);
    if (activeTab === 'tab3') void fetchSpeedAnalysis(false);
    void callOverlay('status');
    startPolling();
  }
});

if (typeof MutationObserver !== 'undefined') {
  const observer = new MutationObserver(() => applyPanelTheme());
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class', 'data-theme'],
  });
}

if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => {
    applyPanelTheme();
  });
}

void (async () => {
  applyPanelTheme();
  await ensureStandaloneAuth();
  await loadI18nCatalog();
  void fetchSnapshot(false);
  void callOverlay('status');
  startPolling();
})();
