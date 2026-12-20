/**
 * Pure local loopback RPC client and telemetry analyzer for Antigravity Language Server.
 * Zero external dependencies, zero OAuth extraction, zero cloudcode-pa calls.
 */

import { MODEL_DISPLAY_OVERRIDES, MODEL_FALLBACK_NAMES, MODEL_PRICING_RULES } from '../raw.js';

export const ALLOWED_LS_METHODS = Object.freeze(
  new Set([
    'GetUserStatus',
    'GetAvailableModels',
    'RetrieveUserQuotaSummary',
    'GetAllCascadeTrajectories',
    'GetCascadeTrajectory',
  ])
);

export const QUOTA_TTL_MS = 60_000;
export const MANUAL_COOLDOWN_MS = 5_000;
export const TRAJ_TTL_MS = 2_000;
export const USAGE_TTL_MS = 30_000;
export const USAGE_WINDOWS_MS = Object.freeze({
  '5h': 5 * 3_600_000,
  '24h': 24 * 3_600_000,
  '7d': 7 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
});
export const CONTEXT_WARN_TOKENS = 80_000;
export const CONTEXT_DANGER_TOKENS = 140_000;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Validates that `addr` is strictly a loopback `host:port` string without path, query, or auth.
 * @param {string} addr
 * @returns {boolean}
 */
export function isStrictLoopbackAddress(addr) {
  const raw = String(addr || '').trim();
  if (!raw || /[/?#@\\]/.test(raw) || /^https?:\/\//i.test(raw)) {
    return false;
  }
  const normalized = raw.startsWith('::1:') ? `[::1]:${raw.slice(4)}` : raw;
  try {
    const parsed = new URL(`http://${normalized}`);
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return false;
    }
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Calls a read-only Antigravity Language Server Connect RPC method over strict loopback HTTP.
 */
export async function callLsRpc(
  method,
  body = {},
  {
    lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS,
    csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN,
    timeoutMs = 5000,
    fetchFn = fetch,
  } = {}
) {
  if (!ALLOWED_LS_METHODS.has(method)) {
    throw new Error(`RPC method not allowlisted: ${method}`);
  }
  if (!isStrictLoopbackAddress(lsAddr)) {
    throw new Error(`Refusing non-loopback LS address: ${lsAddr || '(empty)'}`);
  }
  const normalizedAddr = String(lsAddr).trim().startsWith('::1:')
    ? `[::1]:${String(lsAddr).trim().slice(4)}`
    : String(lsAddr).trim();

  const url = `http://${normalizedAddr}/exa.language_server_pb.LanguageServerService/${method}`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(csrfToken ? { 'x-codeium-csrf-token': csrfToken } : {}),
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`LS RPC ${method} failed with HTTP ${res.status}`);
  }
  return res.json();
}

function toFiniteNumber(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function parsePositiveInt(val) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function resolveModelDisplayName(modelId, modelCatalog = {}) {
  return (
    MODEL_DISPLAY_OVERRIDES[modelId] ||
    modelCatalog[modelId]?.displayName ||
    MODEL_FALLBACK_NAMES[modelId] ||
    modelId ||
    'Unknown'
  );
}

/**
 * Builds a model catalog keyed by model enum ID from GetAvailableModels and optional GetUserStatus.
 */
export function parseModelsCatalog(availableModelsRes, userStatusRes = null) {
  const catalog = {};
  const modelsMap = availableModelsRes?.response?.models || availableModelsRes?.models || {};

  for (const [key, item] of Object.entries(modelsMap)) {
    if (!item || typeof item !== 'object') continue;
    const modelId = String(item.model || key || '').trim();
    if (!modelId) continue;

    let compactLimit = null;
    const expStr =
      item?.modelExperiments?.experiments?.CASCADE_USE_EXPERIMENT_CHECKPOINTER?.stringValue;
    if (typeof expStr === 'string' && expStr.trim()) {
      try {
        const expObj = JSON.parse(expStr);
        compactLimit = parsePositiveInt(expObj?.max_token_limit);
      } catch {
        // Ignore malformed experiment JSON
      }
    }

    const entry = {
      modelId,
      displayName: MODEL_DISPLAY_OVERRIDES[modelId] || String(item.displayName || key || modelId),
      maxTokens: parsePositiveInt(item.maxTokens),
      compactLimit,
      remainingFraction: Number.isFinite(item?.quotaInfo?.remainingFraction)
        ? item.quotaInfo.remainingFraction
        : null,
      resetTime: item?.quotaInfo?.resetTime || null,
    };
    catalog[modelId] = entry;
    if (key && key !== modelId) {
      catalog[key] = entry;
    }
  }

  const clientConfigs =
    userStatusRes?.userStatus?.cascadeModelConfigData?.clientModelConfigs ||
    userStatusRes?.cascadeModelConfigData?.clientModelConfigs ||
    [];
  for (const cfg of clientConfigs) {
    const modelId = String(cfg?.modelOrAlias?.model || '').trim();
    if (!modelId || catalog[modelId]) continue;
    catalog[modelId] = {
      modelId,
      displayName: MODEL_DISPLAY_OVERRIDES[modelId] || String(cfg.label || modelId),
      maxTokens: null,
      compactLimit: null,
      remainingFraction: Number.isFinite(cfg?.quotaInfo?.remainingFraction)
        ? cfg.quotaInfo.remainingFraction
        : null,
      resetTime: cfg?.quotaInfo?.resetTime || null,
    };
  }

  // Fallback for removed/retired models no longer returned by live RPCs
  for (const [modelId, displayName] of Object.entries(MODEL_FALLBACK_NAMES)) {
    if (catalog[modelId]) continue;
    catalog[modelId] = {
      modelId,
      displayName,
      maxTokens: null,
      compactLimit: null,
      remainingFraction: null,
      resetTime: null,
    };
  }

  return catalog;
}

/**
 * Parses official RetrieveUserQuotaSummary + GetUserStatus responses.
 */
export function parseQuotaSummary(quotaRes, userStatusRes = null) {
  const rawGroups = quotaRes?.response?.groups || quotaRes?.groups || [];
  let tightestRemainingPct = null;
  let tightestWindow = '';
  let tightestBucketId = '';

  const groups = rawGroups.map((group) => {
    const buckets = (Array.isArray(group?.buckets) ? group.buckets : []).map((b) => {
      const hasFrac = Number.isFinite(b?.remainingFraction);
      const remainingPct = hasFrac
        ? Math.round(b.remainingFraction * 1000) / 10
        : b?.resetTime
          ? 0
          : null;
      const win = String(b?.window || '');
      const bucketId = String(b?.bucketId || '');
      if (remainingPct !== null && (tightestRemainingPct === null || remainingPct < tightestRemainingPct)) {
        tightestRemainingPct = remainingPct;
        tightestWindow = win;
        tightestBucketId = bucketId;
      }
      return {
        bucketId,
        displayName: String(b?.displayName || win),
        window: win,
        remainingPct,
        resetTime: b?.resetTime || null,
        description: String(b?.description || ''),
      };
    });

    return {
      displayName: String(group?.displayName || ''),
      description: String(group?.description || ''),
      buckets,
    };
  });

  const userStatus = userStatusRes?.userStatus || userStatusRes || {};
  const planName = String(
    userStatus?.planStatus?.planInfo?.planName ||
      userStatus?.userTier?.name ||
      userStatus?.userTier?.id ||
      ''
  );

  return {
    planName,
    accountName: String(userStatus?.name || ''),
    tightestRemainingPct,
    tightestWindow,
    tightestBucketId,
    groups,
    note: String(quotaRes?.response?.description || quotaRes?.description || ''),
  };
}

/**
 * Resolves the quota bucket to display based on user preference, falling back to tightest quota.
 */
export function resolveTrackedQuota(quota, trackedBucketId = '') {
  const targetId = String(trackedBucketId || '').trim();
  const groups = Array.isArray(quota?.groups) ? quota.groups : [];
  let tightestMatch = null;

  for (const g of groups) {
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      if (targetId && b.bucketId === targetId) {
        return {
          bucketId: b.bucketId,
          groupName: String(g?.displayName || ''),
          displayName: String(b.displayName || b.window || ''),
          window: String(b.window || ''),
          remainingPct: b.remainingPct ?? null,
          isAuto: false,
          fallbackUsed: false,
        };
      }
      if (!tightestMatch && quota?.tightestBucketId && b.bucketId === quota.tightestBucketId) {
        tightestMatch = {
          bucketId: b.bucketId,
          groupName: String(g?.displayName || ''),
          displayName: String(b.displayName || b.window || ''),
          window: String(b.window || ''),
          remainingPct: b.remainingPct ?? null,
        };
      }
    }
  }

  return {
    bucketId: tightestMatch?.bucketId || String(quota?.tightestBucketId || ''),
    groupName: tightestMatch?.groupName || '',
    displayName: tightestMatch?.displayName || '',
    window: tightestMatch?.window || String(quota?.tightestWindow || ''),
    remainingPct: tightestMatch?.remainingPct ?? quota?.tightestRemainingPct ?? null,
    isAuto: true,
    fallbackUsed: Boolean(targetId),
  };
}

function diffSeconds(startIso, endIso) {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  return (endMs - startMs) / 1000;
}

export function getContextStatusLevel(contextTokens) {
  if (contextTokens >= CONTEXT_DANGER_TOKENS) return 'danger';
  if (contextTokens >= CONTEXT_WARN_TOKENS) return 'warn';
  return 'safe';
}

/**
 * Computes latest context, TTFT/TPS speed, cache hit rate, and session totals from GetCascadeTrajectory.
 */
export function analyzeTrajectory(trajectoryRes, modelCatalog = {}) {
  const steps = trajectoryRes?.trajectory?.steps || trajectoryRes?.steps || [];
  const plannerSteps = [];

  let totalUncachedInput = 0;
  let totalCacheRead = 0;
  let totalThinking = 0;
  let totalOutput = 0;
  let tpsOutputSum = 0;
  let tpsGenSecSum = 0;
  let ttftSum = 0;
  let ttftCount = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step?.type !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') continue;
    const meta = step?.metadata;
    const usage = meta?.modelUsage;
    if (!usage || typeof usage !== 'object') continue;

    const inputTokens = toFiniteNumber(usage.inputTokens);
    const cacheReadTokens = toFiniteNumber(usage.cacheReadTokens);
    const outputTokens = toFiniteNumber(usage.outputTokens);
    const thinkingTokens = toFiniteNumber(usage.thinkingOutputTokens);
    const responseTokens = toFiniteNumber(usage.responseOutputTokens);
    const contextTokens = inputTokens + cacheReadTokens;
    const cacheHitPct =
      contextTokens > 0 ? Math.round((cacheReadTokens / contextTokens) * 1000) / 10 : 0;

    const ttftRaw = diffSeconds(meta.createdAt, meta.viewableAt);
    const ttftSec = ttftRaw !== null ? Math.round(ttftRaw * 100) / 100 : null;
    const genAnchor = meta.viewableAt || meta.createdAt;
    const genSec = diffSeconds(genAnchor, meta.finishedGeneratingAt);
    const tps =
      outputTokens > 0 && genSec !== null && genSec >= 0.05
        ? Math.round((outputTokens / genSec) * 10) / 10
        : null;

    const modelId = String(usage.model || meta.generatorModel || '').trim();
    const modelLabel = resolveModelDisplayName(modelId, modelCatalog);

    totalUncachedInput += inputTokens;
    totalCacheRead += cacheReadTokens;
    totalThinking += thinkingTokens;
    totalOutput += outputTokens;
    if (tps !== null) {
      tpsOutputSum += outputTokens;
      tpsGenSecSum += genSec;
    }
    if (ttftSec !== null) {
      ttftSum += ttftSec;
      ttftCount++;
    }

    plannerSteps.push({
      stepIndex: i,
      createdAt: meta.createdAt || null,
      modelId,
      modelLabel,
      inputTokens,
      cacheReadTokens,
      contextTokens,
      cacheHitPct,
      outputTokens,
      thinkingTokens,
      responseTokens,
      ttftSec,
      genSec: genSec !== null ? Math.round(genSec * 100) / 100 : null,
      tps,
    });
  }

  const last = plannerSteps.at(-1) || null;
  const lastMeta = last ? modelCatalog[last.modelId] || null : null;
  const compactLimit = lastMeta?.compactLimit || null;
  const maxTokens = lastMeta?.maxTokens || null;
  const budgetTokens = compactLimit || maxTokens || 256_000;
  const contextTokens = last ? last.contextTokens : 0;
  const contextPct = Math.min(100, Math.round((contextTokens / budgetTokens) * 1000) / 10);

  const totalInput = totalUncachedInput + totalCacheRead;
  const avgCacheHitPct =
    totalInput > 0 ? Math.round((totalCacheRead / totalInput) * 1000) / 10 : 0;

  return {
    latest: {
      modelId: last?.modelId || '',
      modelLabel: last?.modelLabel || '尚無模型回應',
      contextTokens,
      inputTokens: last?.inputTokens || 0,
      cacheReadTokens: last?.cacheReadTokens || 0,
      cacheHitPct: last?.cacheHitPct || 0,
      outputTokens: last?.outputTokens || 0,
      thinkingTokens: last?.thinkingTokens || 0,
      ttftSec: last?.ttftSec ?? null,
      genSec: last?.genSec ?? null,
      tps: last?.tps ?? null,
      compactLimit,
      maxTokens,
      budgetTokens,
      contextPct,
      statusLevel: getContextStatusLevel(contextTokens),
    },
    sessionTotals: {
      stepCount: plannerSteps.length,
      uncachedInput: totalUncachedInput,
      cacheRead: totalCacheRead,
      thinking: totalThinking,
      output: totalOutput,
      totalTokens: totalInput + totalOutput,
      avgTps: tpsGenSecSum > 0 ? Math.round((tpsOutputSum / tpsGenSecSum) * 10) / 10 : null,
      avgTtftSec: ttftCount > 0 ? Math.round((ttftSum / ttftCount) * 100) / 100 : null,
      avgCacheHitPct,
    },
    recentSteps: plannerSteps.slice(-12).reverse(),
  };
}

/**
 * Extracts lightweight per-step token records from a GetCascadeTrajectory response.
 */
export function extractUsageSteps(trajectoryRes) {
  const steps = trajectoryRes?.trajectory?.steps || trajectoryRes?.steps || [];
  const out = [];
  for (const step of steps) {
    if (step?.type !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') continue;
    const meta = step?.metadata;
    const usage = meta?.modelUsage;
    if (!usage || typeof usage !== 'object') continue;
    const ts = Date.parse(meta?.createdAt || '');
    if (!Number.isFinite(ts)) continue;
    out.push({
      ts,
      modelId: String(usage.model || meta.generatorModel || '').trim() || 'Unknown',
      inputTokens: toFiniteNumber(usage.inputTokens),
      cacheReadTokens: toFiniteNumber(usage.cacheReadTokens),
      outputTokens: toFiniteNumber(usage.outputTokens),
    });
  }
  return out;
}

/**
 * Estimates API-equivalent USD cost from token counts using official per-1M token pricing.
 */
export function estimateModelCostUsd({ modelId = '', modelLabel = '', inputTokens = 0, cacheReadTokens = 0, outputTokens = 0 }) {
  const key = `${modelLabel} ${modelId}`.toLowerCase();
  const rule = MODEL_PRICING_RULES.find((r) => r.match(key));
  if (!rule) return null;
  const usd =
    (toFiniteNumber(inputTokens) * rule.input +
      toFiniteNumber(cacheReadTokens) * rule.cache +
      toFiniteNumber(outputTokens) * rule.output) /
    1_000_000;
  return Math.round(usd * 10000) / 10000;
}

/**
 * Aggregates cross-conversation token usage by model within [cutoffMs, nowMs], sorted descending.
 */
export function aggregateModelUsage(conversationStepsList, { cutoffMs, nowMs, modelCatalog = {} }) {
  const byModel = new Map();
  let totalCalls = 0;
  let totalTokens = 0;
  let conversationCount = 0;

  for (const steps of conversationStepsList || []) {
    let matchedConv = false;
    for (const s of steps || []) {
      if (!Number.isFinite(s?.ts) || s.ts < cutoffMs || s.ts > nowMs) continue;
      matchedConv = true;
      const modelId = String(s.modelId || 'Unknown');
      const inputTokens = toFiniteNumber(s.inputTokens);
      const cacheReadTokens = toFiniteNumber(s.cacheReadTokens);
      const outputTokens = toFiniteNumber(s.outputTokens);
      const stepTotal = inputTokens + cacheReadTokens + outputTokens;

      let bucket = byModel.get(modelId);
      if (!bucket) {
        bucket = {
          modelId,
          modelLabel: resolveModelDisplayName(modelId, modelCatalog),
          calls: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
        };
        byModel.set(modelId, bucket);
      }
      bucket.calls += 1;
      bucket.inputTokens += inputTokens;
      bucket.cacheReadTokens += cacheReadTokens;
      bucket.outputTokens += outputTokens;
      bucket.totalTokens += stepTotal;

      totalCalls += 1;
      totalTokens += stepTotal;
    }
    if (matchedConv) conversationCount += 1;
  }

  let estimatedCostSum = 0;
  let hasEstimatedCost = false;
  const models = Array.from(byModel.values())
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || a.modelLabel.localeCompare(b.modelLabel))
    .map((m) => {
      const estimatedCostUsd = estimateModelCostUsd(m);
      if (estimatedCostUsd !== null) {
        estimatedCostSum += estimatedCostUsd;
        hasEstimatedCost = true;
      }
      return {
        ...m,
        sharePct: totalTokens > 0 ? Math.round((m.totalTokens / totalTokens) * 1000) / 10 : 0,
        estimatedCostUsd,
      };
    });

  return {
    totalTokens,
    totalCalls,
    conversationCount,
    estimatedCostUsd: hasEstimatedCost ? Math.round(estimatedCostSum * 10000) / 10000 : null,
    models,
  };
}

function parseTrajectoryList(allTrajRes) {
  const summaries = allTrajRes?.trajectorySummaries || {};
  return Object.entries(summaries)
    .map(([id, item]) => ({
      id,
      title: String(item?.summary || '未命名對話'),
      stepCount: toFiniteNumber(item?.stepCount),
      status: String(item?.status || ''),
      lastModifiedTime: String(item?.lastModifiedTime || ''),
    }))
    .sort((a, b) => Date.parse(b.lastModifiedTime || 0) - Date.parse(a.lastModifiedTime || 0));
}

/**
 * Resolves which conversation should be displayed based on explicit selection,
 * window title match, panel heartbeat, or currently running/most recent conversation.
 */
export function resolveActiveConversation(
  conversations,
  { requestedId = '', windowTitle = '', lastPanelCascadeId = '', lastPanelSeenAt = 0 } = {}
) {
  const list = Array.isArray(conversations) ? conversations : [];
  const requested = String(requestedId || '').trim();
  if (requested) {
    return (
      list.find((c) => c.id === requested) || {
        id: requested,
        title: '目前對話',
        stepCount: 0,
        status: '',
        lastModifiedTime: '',
      }
    );
  }

  const titleNorm = String(windowTitle || '').trim().toLowerCase();
  if (titleNorm) {
    let bestMatch = null;
    let bestLen = 0;
    for (const conv of list) {
      const cand = String(conv?.title || '').trim().toLowerCase();
      if (cand.length >= 2 && cand !== '未命名對話' && titleNorm.includes(cand) && cand.length > bestLen) {
        bestMatch = conv;
        bestLen = cand.length;
      }
    }
    if (bestMatch) return bestMatch;
  }

  const running = list.find((c) => c.status === 'CASCADE_RUN_STATUS_RUNNING');
  const panelId = String(lastPanelCascadeId || '').trim();
  if (panelId) {
    const panelConv = list.find((c) => c.id === panelId);
    const newerConv = list.find((c) => {
      if (c.id === panelId) return false;
      if (c.status === 'CASCADE_RUN_STATUS_RUNNING') return true;
      const modMs = Date.parse(c.lastModifiedTime || 0);
      return Number.isFinite(modMs) && lastPanelSeenAt > 0 && modMs > lastPanelSeenAt;
    });
    if (!newerConv && panelConv) {
      return panelConv;
    }
  }

  return running || list[0] || null;
}

/**
 * Stateful local-RPC telemetry service with quota TTL & cooldown protection.
 */
export function createTelemetryService({
  rpcFn = callLsRpc,
  nowFn = () => Date.now(),
  lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS,
  csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN,
  quotaTtlMs = QUOTA_TTL_MS,
  manualCooldownMs = MANUAL_COOLDOWN_MS,
  trajTtlMs = TRAJ_TTL_MS,
  usageTtlMs = USAGE_TTL_MS,
  initialTrackedBucketId = '',
} = {}) {
  let quotaCache = null; // { fetchedAtMs, catalog, quota }
  const trajCache = new Map(); // cascadeId -> { fetchedAtMs, raw }
  const convStepsCache = new Map(); // cascadeId -> { lastModifiedTime, stepCount, steps }
  const usageCache = new Map(); // window -> { fetchedAtMs, data }
  let allTrajCache = null; // { fetchedAtMs, list }
  let lastPanelCascadeId = '';
  let lastPanelSeenAt = 0;
  let trackedBucketId = String(initialTrackedBucketId || '').trim();

  function setTrackedBucketId(bucketId = '') {
    trackedBucketId = String(bucketId || '').trim();
    return trackedBucketId;
  }

  function getTrackedBucketId() {
    return trackedBucketId;
  }

  async function invoke(method, body = {}) {
    return rpcFn(method, body, { lsAddr, csrfToken });
  }

  async function getQuotaState(forceQuota, nowMs) {
    const hasCache = Boolean(quotaCache);
    const ageMs = hasCache ? nowMs - quotaCache.fetchedAtMs : Infinity;
    const shouldUseCache =
      hasCache && (forceQuota ? ageMs < manualCooldownMs : ageMs < quotaTtlMs);

    if (shouldUseCache) {
      return { ...quotaCache, cached: true };
    }

    const [quotaRes, modelsRes, statusRes] = await Promise.all([
      invoke('RetrieveUserQuotaSummary', {}),
      invoke('GetAvailableModels', {}),
      invoke('GetUserStatus', {}),
    ]);

    const catalog = parseModelsCatalog(modelsRes, statusRes);
    const quota = parseQuotaSummary(quotaRes, statusRes);
    quotaCache = { fetchedAtMs: nowMs, catalog, quota };
    return { ...quotaCache, cached: false };
  }

  async function getConversationList(nowMs) {
    if (allTrajCache && nowMs - allTrajCache.fetchedAtMs < trajTtlMs) {
      return allTrajCache.list;
    }
    const raw = await invoke('GetAllCascadeTrajectories', {});
    const list = parseTrajectoryList(raw);
    allTrajCache = { fetchedAtMs: nowMs, list };
    return list;
  }

  async function getTrajectoryRaw(cascadeId, nowMs) {
    const cached = trajCache.get(cascadeId);
    if (cached && nowMs - cached.fetchedAtMs < trajTtlMs) {
      return cached.raw;
    }
    const raw = await invoke('GetCascadeTrajectory', { cascadeId });
    trajCache.set(cascadeId, { fetchedAtMs: nowMs, raw });
    return raw;
  }

  async function getSnapshot({ cascadeId = '', windowTitle = '', source = '', forceQuota = false } = {}) {
    const nowMs = nowFn();
    const requested = String(cascadeId || '').trim();
    if (source === 'panel' && requested) {
      lastPanelCascadeId = requested;
      lastPanelSeenAt = nowMs;
    }
    if (forceQuota) {
      allTrajCache = null;
      trajCache.clear();
      usageCache.clear();
    }

    const [quotaState, conversations] = await Promise.all([
      getQuotaState(Boolean(forceQuota), nowMs),
      getConversationList(nowMs),
    ]);

    const activeConv = resolveActiveConversation(conversations, {
      requestedId: requested,
      windowTitle,
      lastPanelCascadeId,
      lastPanelSeenAt,
    });

    let telemetry = analyzeTrajectory(null, quotaState.catalog);
    if (activeConv?.id) {
      const trajRaw = await getTrajectoryRaw(activeConv.id, nowMs);
      telemetry = analyzeTrajectory(trajRaw, quotaState.catalog);
    }

    return {
      fetchedAt: new Date(nowMs).toISOString(),
      quotaFetchedAt: new Date(quotaState.fetchedAtMs).toISOString(),
      quotaAgeSec: Math.max(0, Math.floor((nowMs - quotaState.fetchedAtMs) / 1000)),
      quotaCached: quotaState.cached,
      lsAddress: String(lsAddr || ''),
      conversations,
      activeConversation: activeConv,
      telemetry,
      quota: {
        ...quotaState.quota,
        trackedBucketId,
        tracked: resolveTrackedQuota(quotaState.quota, trackedBucketId),
      },
    };
  }

  async function getUsageDistribution({ window = '24h', force = false } = {}) {
    const winKey = Object.hasOwn(USAGE_WINDOWS_MS, window) ? window : '24h';
    const nowMs = nowFn();

    if (force) {
      allTrajCache = null;
      usageCache.clear();
    } else {
      const cached = usageCache.get(winKey);
      if (cached && nowMs - cached.fetchedAtMs < usageTtlMs) {
        return { ...cached.data, cached: true };
      }
    }

    const [quotaState, conversations] = await Promise.all([
      getQuotaState(false, nowMs),
      getConversationList(nowMs),
    ]);

    const cutoffMs = nowMs - USAGE_WINDOWS_MS[winKey];
    const candidates = conversations.filter((c) => {
      const modMs = Date.parse(c.lastModifiedTime || '');
      return !Number.isFinite(modMs) || modMs >= cutoffMs;
    });

    const stepsLists = [];
    const toFetch = [];
    for (const conv of candidates) {
      const cached = convStepsCache.get(conv.id);
      if (
        cached &&
        conv.lastModifiedTime &&
        cached.lastModifiedTime === conv.lastModifiedTime &&
        cached.stepCount === conv.stepCount
      ) {
        stepsLists.push(cached.steps);
      } else {
        toFetch.push(conv);
      }
    }

    let skippedConversations = 0;
    const BATCH_SIZE = 4;
    for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
      const batch = toFetch.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map(async (conv) => {
          const raw = await invoke('GetCascadeTrajectory', { cascadeId: conv.id });
          const steps = extractUsageSteps(raw);
          // shortcut: cap in-memory cache at 300 conversations; replace with LRU if users exceed 300 weekly chats
          if (convStepsCache.size >= 300 && !convStepsCache.has(conv.id)) {
            convStepsCache.delete(convStepsCache.keys().next().value);
          }
          convStepsCache.set(conv.id, {
            lastModifiedTime: conv.lastModifiedTime,
            stepCount: conv.stepCount,
            steps,
          });
          return steps;
        })
      );
      for (const res of settled) {
        if (res.status === 'fulfilled') {
          stepsLists.push(res.value);
        } else {
          skippedConversations += 1;
        }
      }
    }

    const agg = aggregateModelUsage(stepsLists, {
      cutoffMs,
      nowMs,
      modelCatalog: quotaState.catalog,
    });

    const data = {
      window: winKey,
      fetchedAt: new Date(nowMs).toISOString(),
      cached: false,
      skippedConversations,
      ...agg,
    };
    usageCache.set(winKey, { fetchedAtMs: nowMs, data });
    return data;
  }

  return { getSnapshot, getUsageDistribution, setTrackedBucketId, getTrackedBucketId };
}

export function createStandaloneTicketStore({
  ttlMs = 30_000,
  nowFn = () => Date.now(),
  tokenFn = () => Math.random().toString(36).slice(2) + Date.now().toString(36),
  maxSessions = 8,
} = {}) {
  const tickets = new Map();
  const sessions = new Set();

  function pruneExpired(now) {
    for (const [key, exp] of tickets.entries()) {
      if (exp <= now) tickets.delete(key);
    }
  }

  function issueTicket() {
    const now = nowFn();
    pruneExpired(now);
    const ticket = tokenFn();
    tickets.set(ticket, now + ttlMs);
    return { ticket, expiresInMs: ttlMs };
  }

  function exchangeTicket(ticket) {
    const key = String(ticket || '').trim();
    if (!key) return null;
    const now = nowFn();
    pruneExpired(now);
    const exp = tickets.get(key);
    if (!exp || exp <= now) {
      tickets.delete(key);
      return null;
    }
    tickets.delete(key);
    const sessionToken = tokenFn();
    if (sessions.size >= maxSessions) {
      sessions.delete(sessions.values().next().value);
    }
    sessions.add(sessionToken);
    return sessionToken;
  }

  function isValidSession(token) {
    const key = String(token || '').trim();
    return Boolean(key && sessions.has(key));
  }

  return { issueTicket, exchangeTicket, isValidSession };
}
