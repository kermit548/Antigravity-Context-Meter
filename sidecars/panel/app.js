const POLL_INTERVAL_MS = 4000;
const RING_CIRCUMFERENCE = 94.25;

let selectedConversationId = window.sidecar?.conversationId || '';
let pollTimer = null;
let inFlight = false;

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

function renderQuota(quota, quotaAgeSec, quotaCached) {
  el('quotaPlanText').textContent = quota?.planName || '官方訂閱';
  const container = el('quotaGroups');
  container.textContent = '';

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

        const rightSpan = document.createElement('span');
        const pctLabel = b.remainingPct !== null ? `${b.remainingPct}%` : '--';
        rightSpan.textContent = `${pctLabel} · ${fmtCountdown(b.resetTime)}`;

        rowDiv.appendChild(leftSpan);
        rowDiv.appendChild(rightSpan);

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
  el('quotaMetaFoot').textContent = `${cacheNote}・快取 60 秒・僅走 127.0.0.1 本機 RPC`;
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
  el('capsuleQuota').textContent =
    quota.tightestRemainingPct !== null && quota.tightestRemainingPct !== undefined
      ? `額度 ${quota.tightestRemainingPct}%`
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
    const fetcher = window.sidecar?.fetch || fetch;
    const res = await fetcher(endpoint, {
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

function startPolling() {
  stopPolling();
  if (document.hidden) return;
  pollTimer = setInterval(() => {
    if (!document.hidden) void fetchSnapshot(false);
  }, POLL_INTERVAL_MS);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

el('convSelect').addEventListener('change', (e) => {
  selectedConversationId = e.target.value;
  void fetchSnapshot(false);
});

el('refreshQuotaBtn').addEventListener('click', () => {
  void fetchSnapshot(true);
});

async function callOverlay(action) {
  const btn = el('overlayToggleBtn');
  try {
    const fetcher = window.sidecar?.fetch || fetch;
    const res = await fetcher('/api/overlay', {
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
    void callOverlay('status');
    startPolling();
  }
});

void fetchSnapshot(false);
void callOverlay('status');
startPolling();
