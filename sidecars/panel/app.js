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
let lastUsageData = null;
let selectedSpeedWindow = '7d';
let selectedSpeedBucket = 'all';
let selectedSpeedView = 'byDate';
let selectedSpeedModelId = '';
let selectedSpeedFamily = '';
let lastSpeedData = null;

let uiThemePref = { overlay: 'auto', panel: 'auto' };
let overlayOptionsPref = { showContextBreakdown: true };
let detectedHostTheme = '';
let lastReportedHostTheme = '';
let expandedBreakdownKeys = new Set();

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

const el = (id) => document.getElementById(id);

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
  if (!resetIso) return '無重置時間';
  const diffMs = Date.parse(resetIso) - Date.now();
  if (!Number.isFinite(diffMs)) return '無重置時間';
  if (diffMs <= 0) return '即將重置';
  const totalMin = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days} 天 ${hours} 小時後重置`;
  if (hours > 0) return `${hours} 小時 ${mins} 分後重置`;
  return `${mins} 分後重置`;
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

function detectHostAppTheme() {
  if (!hostThemeProbe) {
    hostThemeProbe = document.createElement('div');
    hostThemeProbe.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;background-color:var(--background,transparent);';
    document.body.appendChild(hostThemeProbe);
  }
  const bg = getComputedStyle(hostThemeProbe).backgroundColor;
  const rgb = parseRgbColor(bg);
  if (rgb) {
    const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
    return lum >= 0.5 ? 'light' : 'dark';
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

function applyPanelTheme() {
  const host = detectHostAppTheme();
  detectedHostTheme = host;
  const pref = uiThemePref?.panel || 'auto';
  const effective = pref === 'light' || pref === 'dark' ? pref : host;
  document.documentElement.setAttribute('data-cm-theme', effective);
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
  const note = el('detectedThemeNote');
  if (note) {
    const label = detectedHostTheme === 'light' ? '淺色' : detectedHostTheme === 'dark' ? '深色' : '尚未偵測';
    note.textContent = `目前偵測宿主主題：${label}`;
  }
  for (const btn of document.querySelectorAll('#overlayThemeGroup .seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === (uiThemePref.overlay || 'auto'));
  }
  for (const btn of document.querySelectorAll('#panelThemeGroup .seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === (uiThemePref.panel || 'auto'));
  }
  const showBd = overlayOptionsPref.showContextBreakdown !== false;
  for (const btn of document.querySelectorAll('#overlayBreakdownGroup .seg-btn')) {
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
    banner.textContent = `儲存懸浮列設定失敗：${err?.message || err}`;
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
    banner.textContent = `儲存主題設定失敗：${err?.message || err}`;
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

function renderConversations(conversations, activeId) {
  const select = el('convSelect');
  const prev = select.value;
  select.textContent = '';

  if (!conversations.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '（尚無對話紀錄）';
    select.appendChild(opt);
    return;
  }

  for (const conv of conversations) {
    const opt = document.createElement('option');
    opt.value = conv.id;
    opt.textContent = `${conv.title} (${conv.stepCount} 步)`;
    select.appendChild(opt);
  }

  const target = activeId || prev || conversations[0]?.id || '';
  if (target && conversations.some((c) => c.id === target)) {
    select.value = target;
  }
}

function renderContextBreakdown(breakdown) {
  const summaryMeta = el('ctxBreakdownSummaryMeta');
  const headEl = el('ctxBreakdownHead');
  const barEl = el('ctxBreakdownBar');
  const groupsEl = el('ctxBreakdownGroups');
  const footEl = el('ctxBreakdownFoot');

  const categories = Array.isArray(breakdown?.categories) ? breakdown.categories : [];
  const total = Number(breakdown?.totalTokens) || 0;
  const baseTokens = Number(breakdown?.baseTokens) || 0;
  const basePct = Number(breakdown?.basePct) || 0;
  const dynamicTokens = Number(breakdown?.dynamicTokens) || 0;
  const dynamicPct = Number(breakdown?.dynamicPct) || 0;

  summaryMeta.textContent = `底座 ${basePct}% · 動態 ${dynamicPct}%`;
  headEl.textContent = `常駐底座 ${fmtCompactTokens(baseTokens)} (${basePct}%) ｜ 動態增長 ${fmtCompactTokens(dynamicTokens)} (${dynamicPct}%)`;

  barEl.textContent = '';
  for (const cat of categories) {
    const pct = Number(cat.pct) || 0;
    if (pct <= 0) continue;
    const seg = document.createElement('div');
    seg.className = 'ctx-bd-seg';
    seg.style.width = `${Math.max(0.6, pct)}%`;
    seg.style.background = BREAKDOWN_COLOR_VAR[cat.key] || 'var(--cm-primary)';
    seg.title = `${cat.label}：${fmtInt(cat.tokens)} (${pct}%)`;
    barEl.appendChild(seg);
  }

  groupsEl.textContent = '';
  const groupDefs = [
    { key: 'base', title: '常駐底座（4 類）', tokens: baseTokens, pct: basePct },
    { key: 'dynamic', title: '動態增長（6 類）', tokens: dynamicTokens, pct: dynamicPct },
  ];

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

    for (const cat of categories.filter((c) => c.group === gd.key)) {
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
      labelSpan.textContent = cat.label;
      nameWrap.appendChild(labelSpan);

      if (cat.residualTokens > 0) {
        const tag = document.createElement('span');
        tag.className = 'ctx-bd-tag';
        tag.textContent = '含未展開系統開銷（估算）';
        nameWrap.appendChild(tag);
      } else if (cat.unavailable) {
        const tag = document.createElement('span');
        tag.className = 'ctx-bd-tag';
        tag.textContent = '併入底座估算';
        nameWrap.appendChild(tag);
      } else if (cat.estimated) {
        const tag = document.createElement('span');
        tag.className = 'ctx-bd-tag';
        tag.textContent = '估算';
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
          cName.textContent = ch.label;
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
        });
        box.appendChild(childWrap);
      }
    }
    groupsEl.appendChild(box);
  }

  const calNote = breakdown?.scaledDown
    ? '・已依實測總量等比校準'
    : breakdown?.residualTokens > 0
      ? `・未展開差額 ${fmtCompactTokens(breakdown.residualTokens)} 已歸入底座`
      : total > 0
        ? ''
        : '';
  footEl.textContent = `細項為本機文字長度估算並對齊總量校準${calNote}・僅走 127.0.0.1 本機 RPC`;
}

function renderStepsTable(steps) {
  const tbody = el('stepsTbody');
  tbody.textContent = '';

  if (!steps.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.style.textAlign = 'center';
    td.textContent = '目前對話尚無模型回覆步驟';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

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
    tbody.appendChild(tr);
  }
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
    banner.textContent = `切換追蹤配額失敗：${err?.message || err}`;
    banner.classList.remove('hidden');
  }
}

function renderQuota(quota, quotaAgeSec, quotaCached) {
  el('quotaPlanText').textContent = quota?.planName || '官方訂閱';
  const container = el('quotaGroups');
  container.textContent = '';

  const trackedId = quota?.trackedBucketId || '';
  const tracked = quota?.tracked || null;
  const groups = quota?.groups || [];
  if (!groups.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暫無配額群組資料';
    container.appendChild(empty);
  } else {
    for (const g of groups) {
      const groupDiv = document.createElement('div');
      groupDiv.className = 'quota-group';

      const titleDiv = document.createElement('div');
      titleDiv.className = 'quota-group-title';
      titleDiv.textContent = g.displayName || '配額群組';
      groupDiv.appendChild(titleDiv);

      for (const b of g.buckets || []) {
        const bucketDiv = document.createElement('div');
        bucketDiv.className = 'quota-bucket';

        const rowDiv = document.createElement('div');
        rowDiv.className = 'quota-row';

        const leftSpan = document.createElement('span');
        leftSpan.textContent = b.window === '5h' ? '5 小時額度' : b.window === 'weekly' ? '每週額度' : b.displayName;

        const rightWrap = document.createElement('span');
        rightWrap.className = 'quota-row-right';

        const rightSpan = document.createElement('span');
        const pctLabel = b.remainingPct !== null ? `${b.remainingPct}%` : '--';
        rightSpan.textContent = `${pctLabel} · ${fmtCountdown(b.resetTime)}`;

        const isPinned = Boolean(trackedId && b.bucketId === trackedId);
        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = isPinned ? 'quota-pin-btn active' : 'quota-pin-btn';
        pinBtn.textContent = isPinned ? '追蹤中' : '追蹤';
        pinBtn.title = isPinned ? '點擊取消鎖定，恢復自動追蹤最低配額' : '點擊鎖定懸浮列與頂部膠囊追蹤此配額';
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
      container.appendChild(groupDiv);
    }
  }

  const cacheNote = quotaCached ? `快取 ${quotaAgeSec} 秒前` : '剛剛更新';
  const trackNote =
    tracked && !tracked.isAuto
      ? `追蹤：${tracked.groupName ? `${tracked.groupName} · ` : ''}${tracked.window === '5h' ? '5 小時' : tracked.window === 'weekly' ? '每週' : tracked.displayName}`
      : '自動追蹤最低';
  el('quotaMetaFoot').textContent = `${trackNote}・${cacheNote}・快取 60 秒・僅走 127.0.0.1 本機 RPC`;
}

function renderSettingsQuotaSelect(quota) {
  const sel = el('settingsQuotaSelect');
  if (!sel || document.activeElement === sel) return;
  sel.textContent = '';

  const autoPct =
    quota?.tightestRemainingPct !== null && quota?.tightestRemainingPct !== undefined
      ? ` (${quota.tightestRemainingPct}%)`
      : '';
  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.textContent = `自動追蹤最低${autoPct}`;
  sel.appendChild(autoOpt);

  for (const g of quota?.groups || []) {
    const gName = g.displayName || '配額群組';
    for (const b of g.buckets || []) {
      if (!b.bucketId) continue;
      const winLabel = b.window === 'weekly' ? '7d' : b.window === '5h' ? '5h' : b.displayName || '';
      const pctLabel =
        b.remainingPct !== null && b.remainingPct !== undefined ? ` (${b.remainingPct}%)` : '';
      const opt = document.createElement('option');
      opt.value = b.bucketId;
      opt.textContent = `${gName} · ${winLabel}${pctLabel}`;
      sel.appendChild(opt);
    }
  }
  sel.value = quota?.trackedBucketId || '';
}

function renderSnapshot(snap) {
  el('errorBanner').classList.add('hidden');
  syncUiThemeState(snap);

  const latest = snap.telemetry?.latest || {};
  const totals = snap.telemetry?.sessionTotals || {};
  const quota = snap.quota || {};

  const pct = Math.max(0, Math.min(100, Number(latest.contextPct) || 0));
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
  const ringFg = el('capsuleRingFg');
  ringFg.style.strokeDashoffset = offset.toFixed(2);
  ringFg.className = `ring-fg ${latest.statusLevel || 'safe'}`;

  el('capsuleCtxPct').textContent = `${Math.round(pct)}%`;

  renderConversations(snap.conversations || [], snap.activeConversation?.id || selectedConversationId);
  renderSettingsQuotaSelect(quota);

  const statusText =
    latest.statusLevel === 'danger'
      ? '建議重開 / 壓縮 (≥140k)'
      : latest.statusLevel === 'warn'
        ? '警戒區 (80k–140k)'
        : '安全值 (<80k)';
  const pill = el('ctxStatusPill');
  pill.textContent = statusText;
  pill.className = `status-pill ${latest.statusLevel || 'safe'}`;

  el('ctxUsedText').textContent = fmtInt(latest.contextTokens);
  const compactNote = latest.compactLimit
    ? `/ ${fmtInt(latest.compactLimit)} 壓縮門檻`
    : `/ ${fmtInt(latest.budgetTokens)}`;
  const maxNote = latest.maxTokens ? `（上限 ${fmtInt(latest.maxTokens)}）` : '';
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

  renderContextBreakdown(snap.telemetry?.contextBreakdown);

  el('sessionStepCount').textContent = `${totals.stepCount || 0} 輪回應`;
  el('kpiLatestTps').textContent = latest.tps !== null ? `${latest.tps} tok/s` : '--';
  el('kpiLatestTtft').textContent = latest.ttftSec !== null ? `${latest.ttftSec} s` : '--';
  el('kpiAvgTps').textContent = totals.avgTps !== null ? `${totals.avgTps} tok/s` : '--';
  el('kpiTotalTokens').textContent = fmtCompactTokens(totals.totalTokens || 0);

  el('sumUncached').textContent = fmtCompactTokens(totals.uncachedInput || 0);
  el('sumCache').textContent = fmtCompactTokens(totals.cacheRead || 0);
  el('sumThinking').textContent = fmtCompactTokens(totals.thinking || 0);
  el('sumOutput').textContent = fmtCompactTokens(totals.output || 0);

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
    banner.textContent = `讀取失敗：${err?.message || err}`;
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
  listEl.textContent = '';

  const totalText = fmtCompactTokens(data?.totalTokens || 0);
  const totalUsdStr =
    data?.estimatedCostUsd !== null && data?.estimatedCostUsd !== undefined
      ? fmtUsd(data.estimatedCostUsd)
      : null;
  badgeEl.textContent = totalUsdStr ? `總計 ${totalText} · ${totalUsdStr} USD` : `總計 ${totalText}`;

  const models = Array.isArray(data?.models) ? data.models : [];
  if (!models.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '此統計期間尚無模型用量紀錄';
    listEl.appendChild(empty);
  } else {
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
      nameText.textContent = m.modelLabel || m.modelId || 'Unknown';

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
        `呼叫 ${fmtInt(m.calls)} 次`,
        `未快取輸入 ${fmtCompactTokens(m.inputTokens)}`,
        `快取 ${fmtCompactTokens(m.cacheReadTokens)}`,
        `輸出 ${fmtCompactTokens(m.outputTokens)}`,
      ]) {
        const span = document.createElement('span');
        span.textContent = text;
        sub.appendChild(span);
      }

      item.appendChild(head);
      item.appendChild(track);
      item.appendChild(sub);
      listEl.appendChild(item);
    });
  }

  const usdNote = totalUsdStr ? `・相當於 ${totalUsdStr} USD` : '';
  const callsText = fmtInt(data?.totalCalls || 0);
  const convsText = fmtInt(data?.conversationCount || 0);
  const skipNote = data?.skippedConversations > 0 ? `・略過 ${data.skippedConversations} 筆異常對話` : '';
  footEl.textContent = `合計 ${totalText}${usdNote}・${callsText} 次呼叫・${convsText} 個對話${skipNote}・本機留存統計`;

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
  if (!cell || cell.calls <= 0) return '無呼叫紀錄';
  if (metric === 'calls') return `${fmtInt(cell.calls)} 次呼叫`;
  if (metric === 'ttftSec') {
    return cell.medianTtftSec !== null ? `中位 TTFT ${Number(cell.medianTtftSec).toFixed(2)}s` : '無 TTFT 紀錄';
  }
  return `${fmtCompactTokens(cell.tokens)} tokens`;
}

function renderUsageHeatmap(data) {
  const container = el('usageHeatmapContainer');
  if (!container) return;
  container.textContent = '';

  if (!data?.hasEnoughPeriod || !data?.heatmap?.matrix) {
    const empty = document.createElement('div');
    empty.className = 'heatmap-empty';
    empty.textContent = '資料過少，無法顯示';
    container.appendChild(empty);
    return;
  }

  const hm = data.heatmap;
  const metric = selectedHeatmapMetric;
  const range = hm.ranges?.[metric] || { min: 0, max: 0 };

  const head = document.createElement('div');
  head.className = 'heatmap-head';
  const subtitle = document.createElement('span');
  subtitle.className = 'heatmap-subtitle';
  subtitle.textContent = '每週時段熱力圖';
  const readout = document.createElement('span');
  readout.className = 'heatmap-readout';
  readout.textContent = '滑過格子檢視明細';
  head.appendChild(subtitle);
  head.appendChild(readout);
  container.appendChild(head);

  const wrap = document.createElement('div');
  wrap.className = 'heatmap-wrap';
  const dayLabels = hm.dayLabels || ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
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
      const labelText = `${dayLabels[d]} ${slotLabels[s] || ''} · ${formatHeatmapValue(metric, cell)}`;
      btn.title = labelText;
      btn.setAttribute('aria-label', labelText);
      const showReadout = () => {
        readout.textContent = labelText;
      };
      btn.addEventListener('mouseenter', showReadout);
      btn.addEventListener('focus', showReadout);
      rowDiv.appendChild(btn);
    }
    wrap.appendChild(rowDiv);
  }

  const axisX = document.createElement('div');
  axisX.className = 'heatmap-axis-x';
  axisX.appendChild(document.createElement('span'));
  const ticks = document.createElement('div');
  ticks.className = 'heatmap-ticks';
  for (let h = 0; h <= 24; h += 2) {
    const t = document.createElement('span');
    t.textContent = String(h);
    ticks.appendChild(t);
  }
  axisX.appendChild(ticks);
  wrap.appendChild(axisX);
  container.appendChild(wrap);

  const legend = document.createElement('div');
  legend.className = 'heatmap-legend';
  const desc = document.createElement('span');
  if (metric === 'calls') desc.textContent = '顏色越深代表呼叫次數越多（灰格 = 無呼叫）';
  else if (metric === 'ttftSec') desc.textContent = '顏色越深代表首字延遲越長（灰格 = 無呼叫）';
  else desc.textContent = '顏色越深代表 Token 用量越高（灰格 = 無呼叫）';

  const scale = document.createElement('span');
  scale.className = 'heatmap-scale';
  const minText =
    metric === 'ttftSec'
      ? (range.min !== null ? `${Number(range.min).toFixed(1)}s` : '--')
      : metric === 'calls'
        ? `${fmtInt(range.min || 0)}次`
        : fmtCompactTokens(range.min || 0);
  const maxText =
    metric === 'ttftSec'
      ? (range.max !== null ? `${Number(range.max).toFixed(1)}s+` : '--')
      : metric === 'calls'
        ? `${fmtInt(range.max || 0)}次`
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
    errDiv.textContent = `用量分佈讀取失敗：${err?.message || err}`;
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

function renderSpeedAnalysis(data) {
  lastSpeedData = data;
  el('speedSampleBadge').textContent = `${fmtInt(data?.totalSamples || 0)} 筆樣本`;

  const filterBar = el('speedFilterBar');
  const filterLabel = el('speedFilterLabel');
  const filterSelect = el('speedFilterSelect');
  const baselineBox = el('speedBaselineBox');
  const listEl = el('speedList');
  listEl.textContent = '';

  if (selectedSpeedView === 'byDate') {
    filterBar.classList.remove('hidden');
    filterLabel.textContent = '模型篩選';
    const models = data?.byDate?.availableModels || [];
    const selectedId = data?.byDate?.selectedModelId || '';
    selectedSpeedModelId = selectedId;

    filterSelect.textContent = '';
    if (!models.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '（無符合樣本）';
      filterSelect.appendChild(opt);
    } else {
      for (const m of models) {
        const opt = document.createElement('option');
        opt.value = m.modelId;
        opt.textContent = `${m.modelLabel} (${m.sampleCount} 次)`;
        filterSelect.appendChild(opt);
      }
      filterSelect.value = selectedId;
    }

    const vs = data?.byDate?.todayVsBaseline;
    const base = data?.byDate?.baseline;
    if (vs && base && base.sampleCount > 0) {
      baselineBox.classList.remove('hidden');
      baselineBox.textContent = '';
      const head = document.createElement('div');
      head.className = 'muted';
      head.textContent = `今日（n=${vs.todaySampleCount}）vs 近 7 天基準中位數（n=${vs.baselineSampleCount}）`;
      const row = document.createElement('div');
      row.className = 'speed-baseline-metrics';
      row.appendChild(makeDeltaSpan('TTFT', vs.ttftDeltaPct, true));
      row.appendChild(makeDeltaSpan('TPS', vs.tpsDeltaPct, false));
      row.appendChild(makeDeltaSpan('總耗時', vs.totalDeltaPct, true));
      baselineBox.appendChild(head);
      baselineBox.appendChild(row);
    } else {
      baselineBox.classList.add('hidden');
    }

    const rows = data?.byDate?.rows || [];
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = '此篩選條件下尚無速度樣本';
      listEl.appendChild(empty);
      return;
    }

    for (const r of rows) {
      const item = document.createElement('div');
      item.className = 'speed-item';
      const head = document.createElement('div');
      head.className = 'speed-item-head';
      const title = document.createElement('span');
      title.className = 'speed-item-title';
      title.textContent = r.label;
      if (r.isInsufficient) {
        const badge = document.createElement('span');
        badge.className = 'insufficient-badge';
        badge.textContent = '樣本不足';
        title.appendChild(badge);
      }
      const right = document.createElement('span');
      right.className = 'muted';
      right.textContent = `${fmtInt(r.sampleCount)} 次`;
      head.appendChild(title);
      head.appendChild(right);

      const grid = document.createElement('div');
      grid.className = 'speed-metrics-grid';
      grid.appendChild(createSpeedMetricCell('TTFT 中位', fmtSec(r.medianTtftSec)));
      grid.appendChild(createSpeedMetricCell('TPS 中位', fmtTps(r.medianTps)));
      grid.appendChild(createSpeedMetricCell('總耗時中位', fmtSec(r.medianTotalSec)));

      const sub = document.createElement('div');
      sub.className = 'speed-item-sub';
      sub.textContent = `中位輸出 ${fmtInt(r.medianOutputTokens)} tok · 中位思考 ${fmtInt(r.medianThinkingTokens)} tok`;

      item.appendChild(head);
      item.appendChild(grid);
      item.appendChild(sub);
      listEl.appendChild(item);
    }
    return;
  }

  baselineBox.classList.add('hidden');

  if (selectedSpeedView === 'byRoute') {
    filterBar.classList.add('hidden');
    const routes = data?.byRoute || [];
    if (!routes.length) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = '此篩選條件下尚無路由樣本';
      listEl.appendChild(empty);
      return;
    }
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
        badge.textContent = '樣本不足';
        title.appendChild(badge);
      }
      const right = document.createElement('span');
      right.className = 'muted';
      right.textContent = `${fmtInt(r.sampleCount)} 次`;
      head.appendChild(title);
      head.appendChild(right);

      const grid = document.createElement('div');
      grid.className = 'speed-metrics-grid';
      grid.appendChild(createSpeedMetricCell('TTFT 中位', fmtSec(r.medianTtftSec)));
      grid.appendChild(createSpeedMetricCell('TPS 中位', fmtTps(r.medianTps)));
      grid.appendChild(createSpeedMetricCell('總耗時中位', fmtSec(r.medianTotalSec)));

      const sub = document.createElement('div');
      sub.className = 'speed-item-sub';
      sub.textContent = `中位輸出 ${fmtInt(r.medianOutputTokens)} tok · 中位思考 ${fmtInt(r.medianThinkingTokens)} tok`;

      item.appendChild(head);
      item.appendChild(grid);
      item.appendChild(sub);
      listEl.appendChild(item);
    }
    return;
  }

  filterBar.classList.remove('hidden');
  filterLabel.textContent = '模型家族';
  const families = data?.byThinkingTier?.availableFamilies || [];
  if (!selectedSpeedFamily || !families.some((f) => f.family === selectedSpeedFamily)) {
    selectedSpeedFamily = families[0]?.family || '';
  }

  filterSelect.textContent = '';
  if (!families.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '（無符合家族）';
    filterSelect.appendChild(opt);
  } else {
    for (const f of families) {
      const opt = document.createElement('option');
      opt.value = f.family;
      opt.textContent = `${f.family} (${f.sampleCount} 次)`;
      filterSelect.appendChild(opt);
    }
    filterSelect.value = selectedSpeedFamily;
  }

  const group = (data?.byThinkingTier?.groups || []).find((g) => g.family === selectedSpeedFamily);
  const tiers = group?.tiers || [];
  if (!tiers.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '此家族尚無思考層級樣本';
    listEl.appendChild(empty);
    return;
  }

  for (const t of tiers) {
    const item = document.createElement('div');
    item.className = 'speed-item';
    const head = document.createElement('div');
    head.className = 'speed-item-head';
    const title = document.createElement('span');
    title.className = 'speed-item-title';
    title.textContent = `${group.family} · ${t.tier}`;
    if (t.isInsufficient) {
      const badge = document.createElement('span');
      badge.className = 'insufficient-badge';
      badge.textContent = '樣本不足';
      title.appendChild(badge);
    }
    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = `${fmtInt(t.sampleCount)} 次`;
    head.appendChild(title);
    head.appendChild(right);

    const grid = document.createElement('div');
    grid.className = 'speed-metrics-grid tier-primary';
    grid.appendChild(createSpeedMetricCell('總耗時中位', fmtSec(t.medianTotalSec), true));
    grid.appendChild(createSpeedMetricCell('TTFT 中位', fmtSec(t.medianTtftSec), true));

    const sub = document.createElement('div');
    sub.className = 'speed-item-sub';
    sub.textContent = `TPS 中位 ${fmtTps(t.medianTps)} · 中位思考 ${fmtInt(t.medianThinkingTokens)} tok · 中位輸出 ${fmtInt(t.medianOutputTokens)} tok`;

    item.appendChild(head);
    item.appendChild(grid);
    item.appendChild(sub);
    listEl.appendChild(item);
  }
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
    errDiv.textContent = `速度分析讀取失敗：${err?.message || err}`;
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

async function callOverlay(action) {
  const btn = el('overlayToggleBtn');
  const setBtn = el('settingsOverlayToggleBtn');
  const resetBtn = el('settingsResetPosBtn');
  try {
    const res = await apiFetch('/api/overlay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const state = await res.json();
    if (!res.ok || !state?.supported) {
      btn.classList.add('hidden');
      setBtn.disabled = true;
      setBtn.textContent = '僅支援 Windows';
      resetBtn.disabled = true;
      return;
    }
    btn.classList.remove('hidden');
    btn.classList.toggle('active', Boolean(state.running));
    btn.textContent = state.running ? '懸浮列：開' : '懸浮列：關';
    setBtn.disabled = false;
    resetBtn.disabled = false;
    setBtn.classList.toggle('active', Boolean(state.running));
    setBtn.textContent = state.running ? '懸浮列：開（點擊隱藏）' : '懸浮列：關（點擊開啟）';
  } catch {
    btn.classList.add('hidden');
    setBtn.disabled = true;
    setBtn.textContent = '無法連線懸浮列';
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
    foot.textContent = '已重設懸浮列為自動避讓位置（下次輪詢套用）・僅走 127.0.0.1 本機 RPC';
  } catch (err) {
    foot.textContent = `重設失敗：${err?.message || err}`;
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
  void fetchSnapshot(false);
  void callOverlay('status');
  startPolling();
})();
