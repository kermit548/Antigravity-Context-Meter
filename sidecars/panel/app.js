const POLL_INTERVAL_MS = 4000;
const USAGE_POLL_INTERVAL_MS = 30_000;
const RING_CIRCUMFERENCE = 94.25;
const MODEL_COLORS = [
  '#3b82f6',
  '#a855f7',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#6366f1',
  '#ef4444',
];

let selectedConversationId = window.sidecar?.conversationId || '';
let selectedUsageWindow = '24h';
let pollTimer = null;
let usagePollTimer = null;
let inFlight = false;
let usageReqSeq = 0;
let standaloneSessionToken = '';
let standaloneAuthReady = null;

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

function renderSnapshot(snap) {
  el('errorBanner').classList.add('hidden');
  const latest = snap.telemetry?.latest || {};
  const totals = snap.telemetry?.sessionTotals || {};
  const quota = snap.quota || {};

  const pct = Math.max(0, Math.min(100, Number(latest.contextPct) || 0));
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
  const ringFg = el('capsuleRingFg');
  ringFg.style.strokeDashoffset = offset.toFixed(2);
  ringFg.className = `ring-fg ${latest.statusLevel || 'safe'}`;

  el('capsuleCtxPct').textContent = `${Math.round(pct)}%`;
  el('capsuleModel').textContent = latest.modelLabel || '尚無模型回應';
  el('capsuleTps').textContent = latest.tps !== null ? `${latest.tps} tok/s` : '-- tok/s';
  el('capsuleTtft').textContent = latest.ttftSec !== null ? `TTFT ${latest.ttftSec}s` : 'TTFT --';
  const trackedQuotaPct = quota.tracked?.remainingPct ?? quota.tightestRemainingPct;
  el('capsuleQuota').textContent =
    trackedQuotaPct !== null && trackedQuotaPct !== undefined
      ? `額度 ${trackedQuotaPct}%`
      : '額度 --';

  renderConversations(snap.conversations || [], snap.activeConversation?.id || selectedConversationId);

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
  const listEl = el('usageDistList');
  const footEl = el('usageDistFoot');
  listEl.textContent = '';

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
      valWrap.textContent = `${fmtCompactTokens(m.totalTokens)} `;

      const pctSpan = document.createElement('span');
      pctSpan.className = 'dist-val-pct';
      pctSpan.textContent = `(${m.sharePct ?? 0}%)`;
      valWrap.appendChild(pctSpan);

      head.appendChild(nameWrap);
      head.appendChild(valWrap);

      const track = document.createElement('div');
      track.className = 'dist-track';

      const fill = document.createElement('div');
      fill.className = 'dist-fill';
      const pctNum = Math.max(0, Math.min(100, Number(m.sharePct) || 0));
      fill.style.width = pctNum > 0 ? `max(3px, ${pctNum}%)` : '0%';
      fill.style.background = color;
      track.appendChild(fill);

      const sub = document.createElement('div');
      sub.className = 'dist-sub';
      const parts = [
        `呼叫 ${fmtInt(m.calls)} 次`,
        `輸入 ${fmtCompactTokens(m.inputTokens)}`,
        `快取 ${fmtCompactTokens(m.cacheReadTokens)}`,
        `輸出 ${fmtCompactTokens(m.outputTokens)}`,
      ];
      const usdStr = m.estimatedCostUsd !== null && m.estimatedCostUsd !== undefined ? fmtUsd(m.estimatedCostUsd) : null;
      if (usdStr) {
        parts.push(`相當於 ${usdStr} USD`);
      }
      for (const text of parts) {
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

  const totalText = fmtCompactTokens(data?.totalTokens || 0);
  const totalUsdStr =
    data?.estimatedCostUsd !== null && data?.estimatedCostUsd !== undefined
      ? fmtUsd(data.estimatedCostUsd)
      : null;
  const usdNote = totalUsdStr ? `・相當於 ${totalUsdStr} USD` : '';
  const callsText = fmtInt(data?.totalCalls || 0);
  const convsText = fmtInt(data?.conversationCount || 0);
  const skipNote = data?.skippedConversations > 0 ? `・略過 ${data.skippedConversations} 筆異常對話` : '';
  footEl.textContent = `合計 ${totalText}${usdNote}・${callsText} 次呼叫・${convsText} 個對話${skipNote}・本機留存統計`;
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

function startPolling() {
  stopPolling();
  if (document.hidden) return;
  pollTimer = setInterval(() => {
    if (!document.hidden) void fetchSnapshot(false);
  }, POLL_INTERVAL_MS);
  usagePollTimer = setInterval(() => {
    if (!document.hidden) void fetchUsageDistribution(false);
  }, USAGE_POLL_INTERVAL_MS);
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
}

el('convSelect').addEventListener('change', (e) => {
  selectedConversationId = e.target.value;
  void fetchSnapshot(false);
});

el('refreshQuotaBtn').addEventListener('click', () => {
  void fetchSnapshot(true);
  void fetchUsageDistribution(true);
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

async function callOverlay(action) {
  const btn = el('overlayToggleBtn');
  try {
    const res = await apiFetch('/api/overlay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const state = await res.json();
    if (!res.ok || !state?.supported) {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.remove('hidden');
    btn.classList.toggle('active', Boolean(state.running));
    btn.textContent = state.running ? '懸浮列：開' : '懸浮列：關';
  } catch {
    btn.classList.add('hidden');
  }
}

el('overlayToggleBtn').addEventListener('click', () => {
  void callOverlay('toggle');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopPolling();
  } else {
    void fetchSnapshot(false);
    void fetchUsageDistribution(false);
    void callOverlay('status');
    startPolling();
  }
});

void (async () => {
  await ensureStandaloneAuth();
  void fetchSnapshot(false);
  void fetchUsageDistribution(false);
  void callOverlay('status');
  startPolling();
})();
