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
  '14d': 14 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
});
export const CONTEXT_WARN_TOKENS = 80_000;
export const CONTEXT_DANGER_TOKENS = 140_000;
export const SPEED_MIN_SAMPLES = 5;
export const THINKING_TIER_ORDER = Object.freeze(['Low', 'Medium', 'High', 'XHigh', '未標示']);

export const CONTEXT_BREAKDOWN_SCHEMA = Object.freeze([
  Object.freeze({ key: 'systemPrompt', label: '系統提示詞', group: 'base', children: Object.freeze([]) }),
  Object.freeze({
    key: 'toolDefs',
    label: '工具定義',
    group: 'base',
    children: Object.freeze([
      Object.freeze({ key: 'builtinTools', label: '內建工具', group: 'base' }),
      Object.freeze({ key: 'mcpTools', label: 'MCP 工具', group: 'base' }),
    ]),
  }),
  Object.freeze({ key: 'userRules', label: '使用者規則', group: 'base', children: Object.freeze([]) }),
  Object.freeze({ key: 'skills', label: '技能（Skills）', group: 'base', children: Object.freeze([]) }),
  Object.freeze({ key: 'compactionSummary', label: '壓縮摘要', group: 'dynamic', children: Object.freeze([]) }),
  Object.freeze({ key: 'userMessages', label: '使用者訊息', group: 'dynamic', children: Object.freeze([]) }),
  Object.freeze({ key: 'assistantReplies', label: '模型回覆', group: 'dynamic', children: Object.freeze([]) }),
  Object.freeze({ key: 'thinking', label: '思考（Thinking）', group: 'dynamic', children: Object.freeze([]) }),
  Object.freeze({
    key: 'toolResults',
    label: '工具結果',
    group: 'dynamic',
    children: Object.freeze([
      Object.freeze({ key: 'fileReads', label: '讀取檔案', group: 'dynamic' }),
      Object.freeze({ key: 'otherOutputs', label: '指令與其他回傳', group: 'dynamic' }),
    ]),
  }),
  Object.freeze({ key: 'subagentAndNotices', label: '子代理與系統通知', group: 'dynamic', children: Object.freeze([]) }),
]);

const READ_TOOL_NAMES = new Set(['read_file', 'view_file', 'view_file_outline', 'view_code_item']);
const SUBAGENT_TASK_TOOL_NAMES = new Set([
  'invoke_subagent',
  'send_message',
  'manage_subagents',
  'define_subagent',
  'manage_task',
  'schedule',
]);
const CJK_CHAR_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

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

export function parsePlannerStepMetrics(step, index, modelCatalog = {}) {
  if (step?.type !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') return null;
  const meta = step?.metadata;
  const usage = meta?.modelUsage;
  if (!usage || typeof usage !== 'object') return null;

  const inputTokens = toFiniteNumber(usage.inputTokens);
  const cacheReadTokens = toFiniteNumber(usage.cacheReadTokens);
  const outputTokens = toFiniteNumber(usage.outputTokens);
  const thinkingTokens = toFiniteNumber(usage.thinkingOutputTokens ?? usage.thinkingTokens);
  const responseTokens = toFiniteNumber(usage.responseOutputTokens);
  const contextTokens = inputTokens + cacheReadTokens;
  const cacheHitPct =
    contextTokens > 0 ? Math.round((cacheReadTokens / contextTokens) * 1000) / 10 : 0;

  const ttftRaw = diffSeconds(meta.createdAt, meta.viewableAt);
  const ttftMs = ttftRaw !== null ? Math.round(ttftRaw * 1000) : null;
  const ttftSec = ttftRaw !== null ? Math.round(ttftRaw * 100) / 100 : null;
  const totalRaw = diffSeconds(meta.createdAt, meta.finishedGeneratingAt);
  const totalDurationMs = totalRaw !== null ? Math.round(totalRaw * 1000) : null;
  const totalDurationSec = totalRaw !== null ? Math.round(totalRaw * 100) / 100 : null;
  const genAnchor = meta.viewableAt || meta.createdAt;
  const genSecRaw = diffSeconds(genAnchor, meta.finishedGeneratingAt);
  const genSec = genSecRaw !== null ? Math.round(genSecRaw * 100) / 100 : null;
  const tps =
    outputTokens > 0 && genSecRaw !== null && genSecRaw >= 0.05
      ? Math.round((outputTokens / genSecRaw) * 10) / 10
      : null;

  const modelId = String(usage.model || meta.generatorModel || '').trim();
  const modelLabel = resolveModelDisplayName(modelId, modelCatalog);

  return {
    stepIndex: index,
    createdAt: meta.createdAt || null,
    ts: Date.parse(meta.createdAt || ''),
    modelId,
    modelLabel,
    inputTokens,
    cacheReadTokens,
    contextTokens,
    cacheHitPct,
    outputTokens,
    thinkingTokens,
    responseTokens,
    ttftMs,
    ttftSec,
    totalDurationMs,
    totalDurationSec,
    genSecRaw,
    genSec,
    tps,
  };
}

export function estimateTextTokens(text) {
  if (text === null || text === undefined) return 0;
  const str = typeof text === 'string' ? text : JSON.stringify(text);
  if (!str) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < str.length; i++) {
    if (CJK_CHAR_RE.test(str[i])) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.ceil(cjkCount * 0.7 + otherCount / 3.5);
}

function classifyChatStepBucket(step, fallbackLabel = '') {
  const stepType = String(step?.type || '').toUpperCase();
  const upperLabel = String(fallbackLabel || '').toUpperCase();
  const toolName = String(step?.metadata?.toolCall?.name || '').trim().toLowerCase();

  if (stepType === 'CORTEX_STEP_TYPE_CHECKPOINT' || upperLabel.includes('CHECKPOINT')) {
    return { key: 'compactionSummary', childKey: '' };
  }
  if (stepType === 'CORTEX_STEP_TYPE_USER_INPUT' || upperLabel.includes('USER_INPUT')) {
    return { key: 'userMessages', childKey: '' };
  }
  if (stepType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' || upperLabel.includes('PLANNER_RESPONSE')) {
    return { key: 'assistantReplies', childKey: '' };
  }
  if (
    stepType === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
    stepType === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
    stepType === 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT' ||
    stepType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' ||
    upperLabel.includes('SYSTEM_MESSAGE') ||
    upperLabel.includes('EPHEMERAL_MESSAGE') ||
    upperLabel.includes('INVOKE_SUBAGENT') ||
    upperLabel.includes('ERROR_MESSAGE')
  ) {
    return { key: 'subagentAndNotices', childKey: '' };
  }
  if (stepType === 'CORTEX_STEP_TYPE_VIEW_FILE' || upperLabel.includes('VIEW_FILE')) {
    const uri = String(step?.viewFile?.absolutePathUri || '');
    if (step?.viewFile?.isSkillFile || /SKILL\.md$/i.test(uri)) {
      return { key: 'skills', childKey: '' };
    }
    return { key: 'toolResults', childKey: 'fileReads' };
  }
  if (stepType === 'CORTEX_STEP_TYPE_GENERIC' || toolName) {
    if (READ_TOOL_NAMES.has(toolName)) {
      const pathArg = String(step?.generic?.args?.Path || step?.viewFile?.absolutePathUri || '');
      if (step?.viewFile?.isSkillFile || /SKILL\.md$/i.test(pathArg)) {
        return { key: 'skills', childKey: '' };
      }
      return { key: 'toolResults', childKey: 'fileReads' };
    }
    if (SUBAGENT_TASK_TOOL_NAMES.has(toolName)) {
      return { key: 'subagentAndNotices', childKey: '' };
    }
  }
  return { key: 'toolResults', childKey: 'otherOutputs' };
}

function estimateFallbackStepTokens(step) {
  const stepType = String(step?.type || '').toUpperCase();
  if (stepType === 'CORTEX_STEP_TYPE_CHECKPOINT') {
    const cp = step?.checkpoint || {};
    return (
      estimateTextTokens(cp.sessionSummary || '') +
      estimateTextTokens(cp.capturedUserRequests || '') +
      estimateTextTokens(cp.artifactSnapshots || '')
    );
  }
  if (stepType === 'CORTEX_STEP_TYPE_USER_INPUT') {
    const ui = step?.userInput || {};
    return estimateTextTokens(ui.userResponse || ui.items || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
    const pr = step?.plannerResponse || {};
    return (
      estimateTextTokens(pr.response || pr.modifiedResponse || '') +
      estimateTextTokens(pr.toolCalls || '')
    );
  }
  if (stepType === 'CORTEX_STEP_TYPE_VIEW_FILE') {
    return estimateTextTokens(step?.viewFile?.content || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_RUN_COMMAND') {
    const rc = step?.runCommand || {};
    return (
      estimateTextTokens(rc.commandLine || '') +
      estimateTextTokens(rc.combinedOutput?.full || rc.combinedOutput || '')
    );
  }
  if (stepType === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') {
    return estimateTextTokens(step?.systemMessage?.message || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE') {
    return estimateTextTokens(step?.ephemeralMessage?.content || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_CODE_ACTION') {
    return estimateTextTokens(step?.codeAction || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_SEARCH_WEB') {
    return estimateTextTokens(step?.searchWeb?.summary || step?.searchWeb || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_MCP_TOOL') {
    return estimateTextTokens(step?.mcpTool?.resultString || step?.mcpTool || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT') {
    return estimateTextTokens(step?.invokeSubagent || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE') {
    return estimateTextTokens(step?.errorMessage?.error || step?.errorMessage || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_GENERIC') {
    const res = step?.generic?.result;
    return estimateTextTokens(res?.result ?? res ?? step?.generic?.args ?? '');
  }
  return 0;
}

function distributeRoundedTotals(rawItems, targetTotal) {
  const sum = rawItems.reduce((acc, v) => acc + Math.max(0, v), 0);
  if (targetTotal <= 0 || sum <= 0) return rawItems.map(() => 0);
  const scaled = rawItems.map((v) => (Math.max(0, v) / sum) * targetTotal);
  const floors = scaled.map((v) => Math.floor(v));
  let remainder = targetTotal - floors.reduce((acc, v) => acc + v, 0);
  const order = scaled
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < remainder && k < order.length; k++) {
    floors[order[k].i] += 1;
  }
  return floors;
}

function calcPct(tokens, total) {
  if (total <= 0 || tokens <= 0) return 0;
  return Math.round((tokens / total) * 1000) / 10;
}

export function analyzeContextBreakdown(trajectoryRes, { contextUsedTokens = 0, thinkingTokens = 0 } = {}) {
  const steps = trajectoryRes?.trajectory?.steps || trajectoryRes?.steps || [];
  const genMetas = trajectoryRes?.trajectory?.generatorMetadata || [];
  const lastChatModel = genMetas.length > 0 ? genMetas[genMetas.length - 1]?.chatModel || null : null;
  const breakdownGroups = lastChatModel?.chatStartMetadata?.contextWindowMetadata?.tokenBreakdown?.groups;

  const rawMap = new Map();
  for (const def of CONTEXT_BREAKDOWN_SCHEMA) {
    rawMap.set(def.key, {
      tokens: 0,
      estimated: false,
      unavailable: false,
      residualTokens: 0,
      children: new Map(def.children.map((c) => [c.key, { tokens: 0, estimated: false }])),
    });
  }

  let source = 'steps_estimate';
  let hasBaseData = false;
  const targetTotal = Math.max(0, Math.round(toFiniteNumber(contextUsedTokens)));
  const measuredThinking = Math.max(0, Math.round(toFiniteNumber(thinkingTokens)));

  if (Array.isArray(breakdownGroups) && breakdownGroups.length > 0) {
    source = 'generator_metadata';
    hasBaseData = true;
    let chatGroupTokens = 0;
    let chatGroupChildren = [];

    for (const g of breakdownGroups) {
      const type = String(g?.type || '');
      const num = Math.max(0, Math.round(toFiniteNumber(g?.numTokens)));
      if (type === 'TOKEN_TYPE_SYSTEM_PROMPT' || type === 'TOKEN_TYPE_PLUGINS' || type === 'TOKEN_TYPE_SUBAGENTS') {
        rawMap.get('systemPrompt').tokens += num;
      } else if (type === 'TOKEN_TYPE_TOOLS') {
        rawMap.get('toolDefs').tokens += num;
        rawMap.get('toolDefs').children.get('builtinTools').tokens += num;
      } else if (type === 'TOKEN_TYPE_MCP_TOOLS') {
        rawMap.get('toolDefs').tokens += num;
        rawMap.get('toolDefs').children.get('mcpTools').tokens += num;
      } else if (type === 'TOKEN_TYPE_RULES') {
        rawMap.get('userRules').tokens += num;
      } else if (type === 'TOKEN_TYPE_SKILLS') {
        rawMap.get('skills').tokens += num;
      } else if (type === 'TOKEN_TYPE_CHAT_MESSAGES') {
        chatGroupTokens += num;
        if (Array.isArray(g?.children)) chatGroupChildren = g.children;
      }
    }

    const messagePrompts = Array.isArray(lastChatModel?.messagePrompts) ? lastChatModel.messagePrompts : [];
    if (messagePrompts.length > 0) {
      for (const mp of messagePrompts) {
        const idx = Number.isInteger(mp?.stepIdx) ? mp.stepIdx : -1;
        const step = idx >= 0 && idx < steps.length ? steps[idx] : null;
        const num = Math.max(0, Math.round(toFiniteNumber(mp?.numTokens)));
        if (num <= 0) continue;
        const { key, childKey } = classifyChatStepBucket(step, mp?.source || '');
        const entry = rawMap.get(key);
        entry.tokens += num;
        if (childKey && entry.children.has(childKey)) {
          entry.children.get(childKey).tokens += num;
        }
      }
    } else if (chatGroupChildren.length > 0) {
      for (const ch of chatGroupChildren) {
        const chName = String(ch?.name || '');
        const num = Math.max(0, Math.round(toFiniteNumber(ch?.numTokens)));
        if (num <= 0) continue;
        const idxMatch = /^(\d+):/.exec(chName);
        const step = idxMatch ? steps[Number(idxMatch[1])] : null;
        const { key, childKey } = classifyChatStepBucket(step, chName);
        const entry = rawMap.get(key);
        entry.tokens += num;
        if (childKey && entry.children.has(childKey)) {
          entry.children.get(childKey).tokens += num;
        }
      }
    } else if (chatGroupTokens > 0) {
      rawMap.get('assistantReplies').tokens += chatGroupTokens;
      rawMap.get('assistantReplies').estimated = true;
    }

    if (measuredThinking > 0) {
      rawMap.get('thinking').tokens = measuredThinking;
      rawMap.get('thinking').estimated = false;
    }
  } else {
    let startIdx = 0;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i]?.type === 'CORTEX_STEP_TYPE_CHECKPOINT') {
        startIdx = i;
        break;
      }
    }

    let estimatedThinkingSum = 0;
    for (let i = startIdx; i < steps.length; i++) {
      const step = steps[i];
      if (!step) continue;
      const { key, childKey } = classifyChatStepBucket(step);
      const tok = estimateFallbackStepTokens(step);
      if (tok > 0) {
        const entry = rawMap.get(key);
        entry.tokens += tok;
        entry.estimated = true;
        if (childKey && entry.children.has(childKey)) {
          entry.children.get(childKey).tokens += tok;
          entry.children.get(childKey).estimated = true;
        }
      }
      if (step.type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && step?.plannerResponse?.thinking) {
        estimatedThinkingSum += estimateTextTokens(step.plannerResponse.thinking);
      }
    }

    if (measuredThinking > 0) {
      rawMap.get('thinking').tokens = measuredThinking;
      rawMap.get('thinking').estimated = false;
    } else if (estimatedThinkingSum > 0) {
      rawMap.get('thinking').tokens = estimatedThinkingSum;
      rawMap.get('thinking').estimated = true;
    }
  }

  let visibleSum = 0;
  for (const def of CONTEXT_BREAKDOWN_SCHEMA) {
    visibleSum += rawMap.get(def.key).tokens;
  }

  let scaledDown = false;
  let residualTokens = 0;

  if (targetTotal > 0 && visibleSum > targetTotal) {
    scaledDown = true;
    const rawVals = CONTEXT_BREAKDOWN_SCHEMA.map((def) => rawMap.get(def.key).tokens);
    const scaledVals = distributeRoundedTotals(rawVals, targetTotal);
    CONTEXT_BREAKDOWN_SCHEMA.forEach((def, idx) => {
      const entry = rawMap.get(def.key);
      const newVal = scaledVals[idx];
      if (def.children.length > 0) {
        const childVals = def.children.map((c) => entry.children.get(c.key).tokens);
        const scaledChildren = distributeRoundedTotals(childVals, newVal);
        def.children.forEach((c, cIdx) => {
          const ce = entry.children.get(c.key);
          ce.tokens = scaledChildren[cIdx];
          ce.estimated = true;
        });
      }
      entry.tokens = newVal;
      if (newVal > 0 || entry.estimated) entry.estimated = true;
    });
  } else if (targetTotal > 0 && visibleSum < targetTotal) {
    residualTokens = targetTotal - visibleSum;
    const sysEntry = rawMap.get('systemPrompt');
    sysEntry.tokens += residualTokens;
    sysEntry.residualTokens = residualTokens;
    sysEntry.estimated = true;
    if (!hasBaseData) {
      for (const baseKey of ['toolDefs', 'userRules', 'skills']) {
        const be = rawMap.get(baseKey);
        if (be.tokens === 0) {
          be.unavailable = true;
          be.estimated = true;
        }
      }
    }
  } else if (targetTotal === 0 && !hasBaseData) {
    for (const baseKey of ['systemPrompt', 'toolDefs', 'userRules', 'skills']) {
      const be = rawMap.get(baseKey);
      be.unavailable = true;
      be.estimated = true;
    }
  }

  const effectiveTotal = targetTotal > 0 ? targetTotal : visibleSum;
  let baseTokens = 0;
  let dynamicTokens = 0;

  const categories = CONTEXT_BREAKDOWN_SCHEMA.map((def) => {
    const entry = rawMap.get(def.key);
    if (def.group === 'base') baseTokens += entry.tokens;
    else dynamicTokens += entry.tokens;
    const children = def.children.map((c) => {
      const ce = entry.children.get(c.key);
      return {
        key: c.key,
        label: c.label,
        group: c.group,
        tokens: ce.tokens,
        pct: calcPct(ce.tokens, effectiveTotal),
        estimated: ce.estimated,
        children: [],
      };
    });
    return {
      key: def.key,
      label: def.label,
      group: def.group,
      tokens: entry.tokens,
      pct: calcPct(entry.tokens, effectiveTotal),
      estimated: entry.estimated,
      unavailable: entry.unavailable,
      residualTokens: entry.residualTokens,
      children,
    };
  });

  const basePct = effectiveTotal > 0 ? Math.round((baseTokens / effectiveTotal) * 1000) / 10 : 0;
  const dynamicPct = effectiveTotal > 0 ? Math.round((100 - basePct) * 10) / 10 : 0;

  return {
    totalTokens: effectiveTotal,
    baseTokens,
    basePct,
    dynamicTokens,
    dynamicPct,
    calibrated: targetTotal > 0,
    scaledDown,
    residualTokens,
    source,
    categories,
  };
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
    const m = parsePlannerStepMetrics(steps[i], i, modelCatalog);
    if (!m) continue;

    totalUncachedInput += m.inputTokens;
    totalCacheRead += m.cacheReadTokens;
    totalThinking += m.thinkingTokens;
    totalOutput += m.outputTokens;
    if (m.tps !== null) {
      tpsOutputSum += m.outputTokens;
      tpsGenSecSum += m.genSecRaw;
    }
    if (m.ttftSec !== null) {
      ttftSum += m.ttftSec;
      ttftCount++;
    }

    plannerSteps.push({
      stepIndex: m.stepIndex,
      createdAt: m.createdAt,
      modelId: m.modelId,
      modelLabel: m.modelLabel,
      inputTokens: m.inputTokens,
      cacheReadTokens: m.cacheReadTokens,
      contextTokens: m.contextTokens,
      cacheHitPct: m.cacheHitPct,
      outputTokens: m.outputTokens,
      thinkingTokens: m.thinkingTokens,
      responseTokens: m.responseTokens,
      ttftSec: m.ttftSec,
      genSec: m.genSec,
      tps: m.tps,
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

  const contextBreakdown = analyzeContextBreakdown(trajectoryRes, {
    contextUsedTokens: contextTokens,
    thinkingTokens: last?.thinkingTokens || 0,
  });

  return {
    latest: {
      modelId: last?.modelId || '',
      modelLabel: last?.modelLabel || '尚無模型回應',
      hasModelResponse: Boolean(last),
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
    contextBreakdown,
  };
}

/**
 * Extracts lightweight per-step token and speed records from a GetCascadeTrajectory response.
 */
export function extractUsageSteps(trajectoryRes, modelCatalog = {}) {
  const steps = trajectoryRes?.trajectory?.steps || trajectoryRes?.steps || [];
  const out = [];
  for (let i = 0; i < steps.length; i++) {
    const m = parsePlannerStepMetrics(steps[i], i, modelCatalog);
    if (!m || !Number.isFinite(m.ts)) continue;
    out.push({
      ts: m.ts,
      modelId: m.modelId || 'Unknown',
      inputTokens: m.inputTokens,
      cacheReadTokens: m.cacheReadTokens,
      outputTokens: m.outputTokens,
      thinkingTokens: m.thinkingTokens,
      ttftMs: m.ttftMs,
      totalDurationMs: m.totalDurationMs,
      genSec: m.genSec,
      tps: m.tps,
    });
  }
  return out;
}

export function computeMedian(values) {
  const nums = [];
  for (const v of values || []) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') continue;
    const n = Number(v);
    if (Number.isFinite(n)) nums.push(n);
  }
  if (!nums.length) return null;
  nums.sort((a, b) => a - b);
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

export function matchesLengthBucket(outputTokens, bucket = 'all') {
  const n = toFiniteNumber(outputTokens);
  if (bucket === 'short') return n < 500;
  if (bucket === 'medium') return n >= 500 && n <= 2000;
  if (bucket === 'long') return n > 2000;
  return true;
}

export function parseModelFamilyAndTier(modelId = '', modelLabel = '') {
  const combined = `${modelLabel || ''} ${modelId || ''}`;
  let tier = '未標示';
  if (/\bxhigh\b/i.test(combined)) tier = 'XHigh';
  else if (/\bhigh\b/i.test(combined)) tier = 'High';
  else if (/\bmedium\b/i.test(combined)) tier = 'Medium';
  else if (/\blow\b/i.test(combined)) tier = 'Low';

  let family = String(modelLabel || modelId || 'Unknown')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*-\s*(Tiered|API|Default)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  family = family.replace(/^Gemini\s+4\s+(Neon|Hydrogen|Carbon|Argon)$/i, 'Gemini $1');
  if (!family) family = 'Unknown';

  return { family, tier };
}

function roundOrNull(val, decimals) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

function formatLocalParts(tsMs, tzOffsetMin) {
  const shifted = new Date(tsMs + tzOffsetMin * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const h = String(shifted.getUTCHours()).padStart(2, '0');
  return { dateKey: `${y}-${m}-${d}`, hourKey: `${y}-${m}-${d} ${h}:00`, mmdd: `${m}/${d}`, hhmm: `${h}:00` };
}

function formatShortModelId(modelId) {
  const raw = String(modelId || '');
  const placeholderMatch = /_(M\d+)$/i.exec(raw);
  if (placeholderMatch) return placeholderMatch[1];
  return raw.replace(/^MODEL_/i, '').slice(0, 18) || 'Unknown';
}

function summarizeSpeedGroup(items) {
  const sampleCount = items.length;
  return {
    sampleCount,
    isInsufficient: sampleCount < SPEED_MIN_SAMPLES,
    medianTtftSec: roundOrNull(computeMedian(items.map((s) => (Number.isFinite(s.ttftMs) ? s.ttftMs / 1000 : null))), 2),
    medianTotalSec: roundOrNull(computeMedian(items.map((s) => (Number.isFinite(s.totalDurationMs) ? s.totalDurationMs / 1000 : null))), 2),
    medianTps: roundOrNull(computeMedian(items.map((s) => (Number.isFinite(s.tps) ? s.tps : null))), 1),
    medianOutputTokens: roundOrNull(computeMedian(items.map((s) => toFiniteNumber(s.outputTokens))), 0),
    medianThinkingTokens: roundOrNull(computeMedian(items.map((s) => toFiniteNumber(s.thinkingTokens))), 0),
  };
}

function calcDeltaPct(curr, base) {
  if (curr === null || base === null || !Number.isFinite(curr) || !Number.isFinite(base) || base <= 0) {
    return null;
  }
  return Math.round(((curr - base) / base) * 1000) / 10;
}

export function aggregateSpeedAnalysis(
  conversationStepsList,
  {
    cutoffMs,
    nowMs,
    baselineCutoffMs,
    modelCatalog = {},
    lengthBucket = 'all',
    dateModelId = '',
    tzOffsetMin = -new Date().getTimezoneOffset(),
    window = '24h',
  } = {}
) {
  const effectiveBaselineCutoff = Number.isFinite(baselineCutoffMs)
    ? baselineCutoffMs
    : nowMs - USAGE_WINDOWS_MS['7d'];
  const minCutoff = Math.min(cutoffMs, effectiveBaselineCutoff);

  const windowSteps = [];
  const baselineSteps = [];
  const todaySteps = [];

  const todayKey = formatLocalParts(nowMs, tzOffsetMin).dateKey;
  const yesterdayKey = formatLocalParts(nowMs - 86_400_000, tzOffsetMin).dateKey;

  for (const steps of conversationStepsList || []) {
    for (const s of steps || []) {
      if (!Number.isFinite(s?.ts) || s.ts < minCutoff || s.ts > nowMs) continue;
      if (!matchesLengthBucket(s.outputTokens, lengthBucket)) continue;
      const modelId = String(s.modelId || 'Unknown');
      const modelLabel = resolveModelDisplayName(modelId, modelCatalog);
      const enriched = { ...s, modelId, modelLabel };
      if (s.ts >= cutoffMs) windowSteps.push(enriched);
      if (s.ts >= effectiveBaselineCutoff) baselineSteps.push(enriched);
      if (formatLocalParts(s.ts, tzOffsetMin).dateKey === todayKey) todaySteps.push(enriched);
    }
  }

  const modelCountMap = new Map();
  for (const s of windowSteps) {
    let entry = modelCountMap.get(s.modelId);
    if (!entry) {
      entry = { modelId: s.modelId, modelLabel: s.modelLabel, shortModelId: formatShortModelId(s.modelId), sampleCount: 0 };
      modelCountMap.set(s.modelId, entry);
    }
    entry.sampleCount += 1;
  }
  const availableModels = Array.from(modelCountMap.values()).sort(
    (a, b) => b.sampleCount - a.sampleCount || a.modelLabel.localeCompare(b.modelLabel)
  );
  const selectedModelId =
    dateModelId && availableModels.some((m) => m.modelId === dateModelId)
      ? dateModelId
      : availableModels[0]?.modelId || '';

  const isHourly = window === '5h';
  const dateBuckets = new Map();
  for (const s of windowSteps) {
    if (s.modelId !== selectedModelId) continue;
    const parts = formatLocalParts(s.ts, tzOffsetMin);
    const key = isHourly ? parts.hourKey : parts.dateKey;
    const dayTag = parts.dateKey === todayKey ? 'today' : parts.dateKey === yesterdayKey ? 'yesterday' : '';
    const label = isHourly
      ? (parts.dateKey === todayKey ? `今日 ${parts.hhmm}` : `${parts.mmdd} ${parts.hhmm}`)
      : parts.dateKey === todayKey
        ? `${parts.mmdd}（今日）`
        : parts.dateKey === yesterdayKey
          ? `${parts.mmdd}（昨日）`
          : parts.mmdd;
    let bucket = dateBuckets.get(key);
    if (!bucket) {
      bucket = { key, label, dayTag, isHourly, mmdd: parts.mmdd, hhmm: parts.hhmm, items: [] };
      dateBuckets.set(key, bucket);
    }
    bucket.items.push(s);
  }
  const dateRows = Array.from(dateBuckets.values())
    .sort((a, b) => b.key.localeCompare(a.key))
    .map((b) => ({
      key: b.key,
      label: b.label,
      dayTag: b.dayTag,
      isHourly: b.isHourly,
      mmdd: b.mmdd,
      hhmm: b.hhmm,
      ...summarizeSpeedGroup(b.items),
    }));

  const baselineSummary = summarizeSpeedGroup(baselineSteps.filter((s) => s.modelId === selectedModelId));
  const todaySummary = summarizeSpeedGroup(todaySteps.filter((s) => s.modelId === selectedModelId));
  const todayVsBaseline = {
    todaySampleCount: todaySummary.sampleCount,
    baselineSampleCount: baselineSummary.sampleCount,
    ttftDeltaPct: calcDeltaPct(todaySummary.medianTtftSec, baselineSummary.medianTtftSec),
    tpsDeltaPct: calcDeltaPct(todaySummary.medianTps, baselineSummary.medianTps),
    totalDeltaPct: calcDeltaPct(todaySummary.medianTotalSec, baselineSummary.medianTotalSec),
  };

  const routeMap = new Map();
  for (const s of windowSteps) {
    let bucket = routeMap.get(s.modelId);
    if (!bucket) {
      const { family, tier } = parseModelFamilyAndTier(s.modelId, s.modelLabel);
      bucket = {
        modelId: s.modelId,
        shortModelId: formatShortModelId(s.modelId),
        modelLabel: s.modelLabel,
        family,
        tier,
        items: [],
      };
      routeMap.set(s.modelId, bucket);
    }
    bucket.items.push(s);
  }
  const byRoute = Array.from(routeMap.values())
    .map((b) => ({
      modelId: b.modelId,
      shortModelId: b.shortModelId,
      modelLabel: b.modelLabel,
      family: b.family,
      tier: b.tier,
      ...summarizeSpeedGroup(b.items),
    }))
    .sort((a, b) => b.sampleCount - a.sampleCount || a.modelLabel.localeCompare(b.modelLabel));

  const familyMap = new Map();
  for (const s of windowSteps) {
    const { family, tier } = parseModelFamilyAndTier(s.modelId, s.modelLabel);
    let fEntry = familyMap.get(family);
    if (!fEntry) {
      fEntry = { family, sampleCount: 0, tierMap: new Map() };
      familyMap.set(family, fEntry);
    }
    fEntry.sampleCount += 1;
    let tItems = fEntry.tierMap.get(tier);
    if (!tItems) {
      tItems = [];
      fEntry.tierMap.set(tier, tItems);
    }
    tItems.push(s);
  }
  const familyGroups = Array.from(familyMap.values())
    .sort((a, b) => b.sampleCount - a.sampleCount || a.family.localeCompare(b.family))
    .map((f) => ({
      family: f.family,
      sampleCount: f.sampleCount,
      tiers: THINKING_TIER_ORDER.filter((t) => f.tierMap.has(t)).map((t) => ({
        tier: t,
        tierKey: t === '未標示' ? 'unknown' : t,
        ...summarizeSpeedGroup(f.tierMap.get(t)),
      })),
    }));
  const availableFamilies = familyGroups.map((g) => ({ family: g.family, sampleCount: g.sampleCount }));

  return {
    totalSamples: windowSteps.length,
    lengthBucket,
    byDate: {
      selectedModelId,
      availableModels,
      rows: dateRows,
      baseline: baselineSummary,
      todayVsBaseline,
    },
    byRoute,
    byThinkingTier: {
      availableFamilies,
      groups: familyGroups,
    },
  };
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

export const HEATMAP_DAY_LABELS = Object.freeze(['週日', '週一', '週二', '週三', '週四', '週五', '週六']);
export const HEATMAP_SLOT_LABELS = Object.freeze(
  Array.from({ length: 12 }, (_, i) => {
    const start = String(i * 2).padStart(2, '0');
    const end = String(i * 2 + 2).padStart(2, '0');
    return `${start}:00-${end}:00`;
  })
);

export function aggregateUsageHeatmap(
  conversationStepsList,
  { cutoffMs, nowMs, tzOffsetMin = -new Date().getTimezoneOffset() } = {}
) {
  const buckets = Array.from({ length: 7 }, () =>
    Array.from({ length: 12 }, () => ({ tokens: 0, calls: 0, ttftSecs: [] }))
  );

  for (const steps of conversationStepsList || []) {
    for (const s of steps || []) {
      if (!Number.isFinite(s?.ts) || s.ts < cutoffMs || s.ts > nowMs) continue;
      const shifted = new Date(s.ts + tzOffsetMin * 60_000);
      const day = shifted.getUTCDay();
      const slot = Math.min(11, Math.floor(shifted.getUTCHours() / 2));
      const cell = buckets[day][slot];
      const stepTotal =
        toFiniteNumber(s.inputTokens) +
        toFiniteNumber(s.cacheReadTokens) +
        toFiniteNumber(s.outputTokens);
      cell.tokens += stepTotal;
      cell.calls += 1;
      if (Number.isFinite(s.ttftMs)) {
        cell.ttftSecs.push(s.ttftMs / 1000);
      }
    }
  }

  let tokMin = Infinity;
  let tokMax = 0;
  let callMin = Infinity;
  let callMax = 0;
  let ttftMin = Infinity;
  let ttftMax = -Infinity;

  const matrix = buckets.map((row) =>
    row.map((cell) => {
      const medianTtftSec = roundOrNull(computeMedian(cell.ttftSecs), 2);
      if (cell.calls > 0) {
        if (cell.tokens < tokMin) tokMin = cell.tokens;
        if (cell.tokens > tokMax) tokMax = cell.tokens;
        if (cell.calls < callMin) callMin = cell.calls;
        if (cell.calls > callMax) callMax = cell.calls;
      }
      if (medianTtftSec !== null) {
        if (medianTtftSec < ttftMin) ttftMin = medianTtftSec;
        if (medianTtftSec > ttftMax) ttftMax = medianTtftSec;
      }
      return {
        tokens: Math.round(cell.tokens),
        calls: cell.calls,
        medianTtftSec,
      };
    })
  );

  return {
    dayLabels: [...HEATMAP_DAY_LABELS],
    slotLabels: [...HEATMAP_SLOT_LABELS],
    matrix,
    ranges: {
      tokens: Number.isFinite(tokMin) ? { min: Math.round(tokMin), max: Math.round(tokMax) } : { min: 0, max: 0 },
      calls: Number.isFinite(callMin) ? { min: callMin, max: callMax } : { min: 0, max: 0 },
      ttftSec: Number.isFinite(ttftMin) ? { min: ttftMin, max: ttftMax } : { min: null, max: null },
    },
  };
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
      isUntitled: !item?.summary,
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
        isCurrentFallback: true,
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
  const speedCache = new Map(); // cacheKey -> { fetchedAtMs, data }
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
      speedCache.clear();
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

  async function collectConversationSteps({ cutoffMs, nowMs, force = false }) {
    if (force) {
      allTrajCache = null;
    }
    const [quotaState, conversations] = await Promise.all([
      getQuotaState(false, nowMs),
      getConversationList(nowMs),
    ]);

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
          const steps = extractUsageSteps(raw, quotaState.catalog);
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

    return { quotaState, stepsLists, skippedConversations };
  }

  async function getUsageDistribution({ window = '24h', force = false } = {}) {
    const winKey = Object.hasOwn(USAGE_WINDOWS_MS, window) ? window : '24h';
    const nowMs = nowFn();

    if (force) {
      usageCache.clear();
      speedCache.clear();
    } else {
      const cached = usageCache.get(winKey);
      if (cached && nowMs - cached.fetchedAtMs < usageTtlMs) {
        return { ...cached.data, cached: true };
      }
    }

    const cutoffMs = nowMs - USAGE_WINDOWS_MS[winKey];
    const { quotaState, stepsLists, skippedConversations } = await collectConversationSteps({
      cutoffMs,
      nowMs,
      force,
    });

    const agg = aggregateModelUsage(stepsLists, {
      cutoffMs,
      nowMs,
      modelCatalog: quotaState.catalog,
    });

    const hasEnoughPeriod = USAGE_WINDOWS_MS[winKey] >= USAGE_WINDOWS_MS['7d'];
    const heatmap = hasEnoughPeriod ? aggregateUsageHeatmap(stepsLists, { cutoffMs, nowMs }) : null;

    const data = {
      window: winKey,
      fetchedAt: new Date(nowMs).toISOString(),
      cached: false,
      skippedConversations,
      hasEnoughPeriod,
      heatmap,
      ...agg,
    };
    usageCache.set(winKey, { fetchedAtMs: nowMs, data });
    return data;
  }

  async function getSpeedAnalysis({ window = '24h', lengthBucket = 'all', dateModelId = '', force = false } = {}) {
    const winKey = Object.hasOwn(USAGE_WINDOWS_MS, window) ? window : '24h';
    const bucketKey = ['all', 'short', 'medium', 'long'].includes(lengthBucket) ? lengthBucket : 'all';
    const modelFilter = String(dateModelId || '').trim();
    const cacheKey = `${winKey}|${bucketKey}|${modelFilter}`;
    const nowMs = nowFn();

    if (force) {
      usageCache.clear();
      speedCache.clear();
    } else {
      const cached = speedCache.get(cacheKey);
      if (cached && nowMs - cached.fetchedAtMs < usageTtlMs) {
        return { ...cached.data, cached: true };
      }
    }

    const cutoffMs = nowMs - USAGE_WINDOWS_MS[winKey];
    const baselineCutoffMs = nowMs - USAGE_WINDOWS_MS['7d'];
    const collectCutoffMs = Math.min(cutoffMs, baselineCutoffMs);

    const { quotaState, stepsLists, skippedConversations } = await collectConversationSteps({
      cutoffMs: collectCutoffMs,
      nowMs,
      force,
    });

    const agg = aggregateSpeedAnalysis(stepsLists, {
      cutoffMs,
      nowMs,
      baselineCutoffMs,
      modelCatalog: quotaState.catalog,
      lengthBucket: bucketKey,
      dateModelId: modelFilter,
      window: winKey,
    });

    const data = {
      window: winKey,
      fetchedAt: new Date(nowMs).toISOString(),
      cached: false,
      skippedConversations,
      ...agg,
    };
    speedCache.set(cacheKey, { fetchedAtMs: nowMs, data });
    return data;
  }

  return { getSnapshot, getUsageDistribution, getSpeedAnalysis, setTrackedBucketId, getTrackedBucketId };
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
