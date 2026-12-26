/**
 * Pure local loopback RPC client and telemetry analyzer for Antigravity Language Server.
 * Zero external dependencies, zero OAuth extraction, zero cloudcode-pa calls.
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_PRICING_BY_MODEL_ID, MODEL_DISPLAY_OVERRIDES, MODEL_FALLBACK_NAMES, MODEL_PRICING_RULES, findModelPricingRule } from '../raw.js';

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

const BASE_FALLBACK_CATALOG = Object.create(null);
for (const [modelId, displayName] of Object.entries(MODEL_FALLBACK_NAMES)) {
  BASE_FALLBACK_CATALOG[modelId] = Object.freeze({
    modelId,
    displayName,
    maxTokens: null,
    compactLimit: null,
    remainingFraction: null,
    resetTime: null,
  });
}

/**
 * Builds a model catalog keyed by model enum ID from GetAvailableModels and optional GetUserStatus.
 */
export function parseModelsCatalog(availableModelsRes, userStatusRes = null) {
  const catalog = Object.assign({}, BASE_FALLBACK_CATALOG);
  const modelsMap = availableModelsRes?.response?.models || availableModelsRes?.models || {};

  for (const key in modelsMap) {
    if (!Object.prototype.hasOwnProperty.call(modelsMap, key)) continue;
    const item = modelsMap[key];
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
    null;
  if (Array.isArray(clientConfigs) && clientConfigs.length > 0) {
    for (let i = 0; i < clientConfigs.length; i++) {
      const cfg = clientConfigs[i];
      const modelId = String(cfg?.modelOrAlias?.model || '').trim();
      if (!modelId) continue;
      if (Object.prototype.hasOwnProperty.call(catalog, modelId) && catalog[modelId] !== BASE_FALLBACK_CATALOG[modelId]) continue;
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

const CUM_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function fastIsoMs(str) {
  if (typeof str !== 'string') return NaN;
  const len = str.length;
  if (
    (len === 20 || len === 24) &&
    str.charCodeAt(4) === 45 &&
    str.charCodeAt(7) === 45 &&
    str.charCodeAt(10) === 84 &&
    str.charCodeAt(13) === 58 &&
    str.charCodeAt(16) === 58 &&
    str.charCodeAt(len - 1) === 90
  ) {
    const c0 = str.charCodeAt(0) - 48, c1 = str.charCodeAt(1) - 48, c2 = str.charCodeAt(2) - 48, c3 = str.charCodeAt(3) - 48;
    const c5 = str.charCodeAt(5) - 48, c6 = str.charCodeAt(6) - 48;
    const c8 = str.charCodeAt(8) - 48, c9 = str.charCodeAt(9) - 48;
    const c11 = str.charCodeAt(11) - 48, c12 = str.charCodeAt(12) - 48;
    const c14 = str.charCodeAt(14) - 48, c15 = str.charCodeAt(15) - 48;
    const c17 = str.charCodeAt(17) - 48, c18 = str.charCodeAt(18) - 48;
    if (
      (c0 | c1 | c2 | c3 | c5 | c6 | c8 | c9 | c11 | c12 | c14 | c15 | c17 | c18) >= 0 &&
      c0 <= 9 && c1 <= 9 && c2 <= 9 && c3 <= 9 && c5 <= 9 && c6 <= 9 && c8 <= 9 && c9 <= 9 &&
      c11 <= 9 && c12 <= 9 && c14 <= 9 && c15 <= 9 && c17 <= 9 && c18 <= 9
    ) {
      const y = c0 * 1000 + c1 * 100 + c2 * 10 + c3;
      const m = c5 * 10 + c6;
      const d = c8 * 10 + c9;
      const hh = c11 * 10 + c12;
      const mm = c14 * 10 + c15;
      const ss = c17 * 10 + c18;
      let ms = 0;
      if (len === 24) {
        if (str.charCodeAt(19) !== 46) return Date.parse(str);
        const m0 = str.charCodeAt(20) - 48, m1 = str.charCodeAt(21) - 48, m2 = str.charCodeAt(22) - 48;
        if ((m0 | m1 | m2) < 0 || m0 > 9 || m1 > 9 || m2 > 9) return Date.parse(str);
        ms = m0 * 100 + m1 * 10 + m2;
      }
      if (y >= 1970 && m >= 1 && m <= 12 && hh <= 23 && mm <= 59 && ss <= 59) {
        const isLeap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 1 : 0;
        const maxD = MONTH_DAYS[m - 1] + (m === 2 ? isLeap : 0);
        if (d >= 1 && d <= maxD) {
          const ym1 = y - 1;
          const leaps = ((ym1 / 4) | 0) - ((ym1 / 100) | 0) + ((ym1 / 400) | 0) - 477;
          const days = (y - 1970) * 365 + leaps + CUM_DAYS[m - 1] + (m > 2 ? isLeap : 0) + (d - 1);
          return days * 86_400_000 + hh * 3_600_000 + mm * 60_000 + ss * 1000 + ms;
        }
      }
    }
  }
  return Date.parse(str);
}

export function getContextStatusLevel(contextTokens) {
  if (contextTokens >= CONTEXT_DANGER_TOKENS) return 'danger';
  if (contextTokens >= CONTEXT_WARN_TOKENS) return 'warn';
  return 'safe';
}

export function parsePlannerStepMetrics(step, index, modelCatalog = {}) {
  if (step?.type !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') return null;
  const meta = step.metadata;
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

  const createdMs = meta.createdAt ? fastIsoMs(meta.createdAt) : NaN;
  const viewableMs = meta.viewableAt ? fastIsoMs(meta.viewableAt) : NaN;
  const finishedMs = meta.finishedGeneratingAt ? fastIsoMs(meta.finishedGeneratingAt) : NaN;

  const ttftRaw =
    Number.isFinite(createdMs) && Number.isFinite(viewableMs) && viewableMs >= createdMs
      ? (viewableMs - createdMs) / 1000
      : null;
  const ttftMs = ttftRaw !== null ? Math.round(ttftRaw * 1000) : null;
  const ttftSec = ttftRaw !== null ? Math.round(ttftRaw * 100) / 100 : null;
  const totalRaw =
    Number.isFinite(createdMs) && Number.isFinite(finishedMs) && finishedMs >= createdMs
      ? (finishedMs - createdMs) / 1000
      : null;
  const totalDurationMs = totalRaw !== null ? Math.round(totalRaw * 1000) : null;
  const totalDurationSec = totalRaw !== null ? Math.round(totalRaw * 100) / 100 : null;
  const genAnchorMs = meta.viewableAt ? viewableMs : createdMs;
  const genSecRaw =
    Number.isFinite(genAnchorMs) && Number.isFinite(finishedMs) && finishedMs >= genAnchorMs
      ? (finishedMs - genAnchorMs) / 1000
      : null;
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
    ts: createdMs,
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
  const len = str.length;
  if (len === 0) return 0;
  let cjkCount = 0;
  let i = 0;
  const limit = len - 3;
  for (; i < limit; i += 4) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    const c2 = str.charCodeAt(i + 2);
    const c3 = str.charCodeAt(i + 3);
    if ((c0 | c1 | c2 | c3) >= 0x3000) {
      if (c0 >= 0x3000 && ((c0 >= 0x4e00 && c0 <= 0x9fff) || c0 <= 0x30ff || (c0 >= 0x3400 && c0 <= 0x4dbf) || (c0 >= 0xf900 && c0 <= 0xfaff) || (c0 >= 0xff00 && c0 <= 0xffef))) cjkCount += 1;
      if (c1 >= 0x3000 && ((c1 >= 0x4e00 && c1 <= 0x9fff) || c1 <= 0x30ff || (c1 >= 0x3400 && c1 <= 0x4dbf) || (c1 >= 0xf900 && c1 <= 0xfaff) || (c1 >= 0xff00 && c1 <= 0xffef))) cjkCount += 1;
      if (c2 >= 0x3000 && ((c2 >= 0x4e00 && c2 <= 0x9fff) || c2 <= 0x30ff || (c2 >= 0x3400 && c2 <= 0x4dbf) || (c2 >= 0xf900 && c2 <= 0xfaff) || (c2 >= 0xff00 && c2 <= 0xffef))) cjkCount += 1;
      if (c3 >= 0x3000 && ((c3 >= 0x4e00 && c3 <= 0x9fff) || c3 <= 0x30ff || (c3 >= 0x3400 && c3 <= 0x4dbf) || (c3 >= 0xf900 && c3 <= 0xfaff) || (c3 >= 0xff00 && c3 <= 0xffef))) cjkCount += 1;
    }
  }
  for (; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0x3000 && ((c >= 0x4e00 && c <= 0x9fff) || c <= 0x30ff || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef))) cjkCount += 1;
  }
  const otherCount = len - cjkCount;
  return Math.ceil(cjkCount * 0.7 + otherCount / 3.5);
}

function classifyChatStepBucket(step, fallbackLabel = '') {
  const rawType = step?.type;
  const stepType = typeof rawType === 'string' ? rawType : '';
  if (stepType === 'CORTEX_STEP_TYPE_CHECKPOINT') return 4;
  if (stepType === 'CORTEX_STEP_TYPE_USER_INPUT') return 5;
  if (stepType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') return 6;
  if (
    stepType === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
    stepType === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
    stepType === 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT' ||
    stepType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE'
  ) {
    return 9;
  }
  if (stepType === 'CORTEX_STEP_TYPE_VIEW_FILE') {
    const vf = step.viewFile;
    if (vf?.isSkillFile || (vf?.absolutePathUri && /SKILL\.md$/i.test(vf.absolutePathUri))) {
      return 3;
    }
    return 81; // toolResults -> fileReads
  }
  if (stepType === 'CORTEX_STEP_TYPE_RUN_COMMAND') {
    return 82; // toolResults -> otherOutputs
  }
  const rawTool = step?.metadata?.toolCall?.name;
  const toolName = rawTool ? String(rawTool).trim().toLowerCase() : '';
  const upperType = stepType ? stepType.toUpperCase() : '';
  const upperLabel = fallbackLabel ? String(fallbackLabel).toUpperCase() : '';

  if (upperType === 'CORTEX_STEP_TYPE_CHECKPOINT' || (upperLabel && upperLabel.includes('CHECKPOINT'))) return 4;
  if (upperType === 'CORTEX_STEP_TYPE_USER_INPUT' || (upperLabel && upperLabel.includes('USER_INPUT'))) return 5;
  if (upperType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' || (upperLabel && upperLabel.includes('PLANNER_RESPONSE'))) return 6;
  if (
    upperType === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
    upperType === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
    upperType === 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT' ||
    upperType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' ||
    (upperLabel && (
      upperLabel.includes('SYSTEM_MESSAGE') ||
      upperLabel.includes('EPHEMERAL_MESSAGE') ||
      upperLabel.includes('INVOKE_SUBAGENT') ||
      upperLabel.includes('ERROR_MESSAGE')
    ))
  ) {
    return 9;
  }
  if (upperType === 'CORTEX_STEP_TYPE_VIEW_FILE' || (upperLabel && upperLabel.includes('VIEW_FILE'))) {
    const uri = String(step?.viewFile?.absolutePathUri || '');
    if (step?.viewFile?.isSkillFile || /SKILL\.md$/i.test(uri)) return 3;
    return 81;
  }
  if (upperType === 'CORTEX_STEP_TYPE_GENERIC' || toolName) {
    if (READ_TOOL_NAMES.has(toolName)) {
      const pathArg = String(step?.generic?.args?.Path || step?.viewFile?.absolutePathUri || '');
      if (step?.viewFile?.isSkillFile || /SKILL\.md$/i.test(pathArg)) return 3;
      return 81;
    }
    if (SUBAGENT_TASK_TOOL_NAMES.has(toolName)) return 9;
  }
  return 82;
}

function estimateFallbackStepTokens(step) {
  const stepType = step?.type;
  if (stepType === 'CORTEX_STEP_TYPE_USER_INPUT') {
    const ui = step.userInput;
    return ui ? estimateTextTokens(ui.userResponse || ui.items || '') : 0;
  }
  if (stepType === 'CORTEX_STEP_TYPE_VIEW_FILE') {
    return estimateTextTokens(step.viewFile?.content || '');
  }
  if (stepType === 'CORTEX_STEP_TYPE_RUN_COMMAND') {
    const rc = step.runCommand;
    if (!rc) return 0;
    return (
      estimateTextTokens(rc.commandLine || '') +
      estimateTextTokens(rc.combinedOutput?.full || rc.combinedOutput || '')
    );
  }
  if (stepType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
    const pr = step.plannerResponse;
    if (!pr) return 0;
    return (
      estimateTextTokens(pr.response || pr.modifiedResponse || '') +
      estimateTextTokens(pr.toolCalls || '')
    );
  }
  if (stepType === 'CORTEX_STEP_TYPE_CHECKPOINT') {
    const cp = step.checkpoint;
    if (!cp) return 0;
    return (
      estimateTextTokens(cp.sessionSummary || '') +
      estimateTextTokens(cp.capturedUserRequests || '') +
      estimateTextTokens(cp.artifactSnapshots || '')
    );
  }
  const upper = String(stepType || '').toUpperCase();
  if (upper === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return estimateTextTokens(step?.systemMessage?.message || '');
  if (upper === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE') return estimateTextTokens(step?.ephemeralMessage?.content || '');
  if (upper === 'CORTEX_STEP_TYPE_CODE_ACTION') return estimateTextTokens(step?.codeAction || '');
  if (upper === 'CORTEX_STEP_TYPE_SEARCH_WEB') return estimateTextTokens(step?.searchWeb?.summary || step?.searchWeb || '');
  if (upper === 'CORTEX_STEP_TYPE_MCP_TOOL') return estimateTextTokens(step?.mcpTool?.resultString || step?.mcpTool || '');
  if (upper === 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT') return estimateTextTokens(step?.invokeSubagent || '');
  if (upper === 'CORTEX_STEP_TYPE_ERROR_MESSAGE') return estimateTextTokens(step?.errorMessage?.error || step?.errorMessage || '');
  if (upper === 'CORTEX_STEP_TYPE_GENERIC') {
    const res = step?.generic?.result;
    return estimateTextTokens(res?.result ?? res ?? step?.generic?.args ?? '');
  }
  return 0;
}

function distributeRoundedTotals(rawItems, targetTotal) {
  const n = rawItems.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (rawItems[i] > 0) sum += rawItems[i];
  }
  const floors = new Array(n);
  if (targetTotal <= 0 || sum <= 0) {
    floors.fill(0);
    return floors;
  }
  const order = new Array(n);
  let floorSum = 0;
  const scale = targetTotal / sum;
  for (let i = 0; i < n; i++) {
    const v = rawItems[i] > 0 ? rawItems[i] * scale : 0;
    const fl = Math.floor(v);
    floors[i] = fl;
    floorSum += fl;
    order[i] = { i, frac: v - fl };
  }
  const remainder = targetTotal - floorSum;
  if (remainder > 0) {
    order.sort((a, b) => b.frac - a.frac);
    for (let k = 0; k < remainder && k < n; k++) {
      floors[order[k].i] += 1;
    }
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

  // Indices match CONTEXT_BREAKDOWN_SCHEMA:
  // 0:systemPrompt, 1:toolDefs, 2:userRules, 3:skills, 4:compactionSummary,
  // 5:userMessages, 6:assistantReplies, 7:thinking, 8:toolResults, 9:subagentAndNotices
  const toks = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const est = [false, false, false, false, false, false, false, false, false, false];
  const unavail = [false, false, false, false, false, false, false, false, false, false];
  let residualSys = 0;
  let tdBuiltin = 0, tdMcp = 0, tdBuiltinEst = false, tdMcpEst = false;
  let trReads = 0, trOther = 0, trReadsEst = false, trOtherEst = false;

  const addBucket = (bucketCode, num, markEst) => {
    if (bucketCode === 81) {
      toks[8] += num;
      trReads += num;
      if (markEst) {
        est[8] = true;
        trReadsEst = true;
      }
    } else if (bucketCode === 82) {
      toks[8] += num;
      trOther += num;
      if (markEst) {
        est[8] = true;
        trOtherEst = true;
      }
    } else {
      toks[bucketCode] += num;
      if (markEst) est[bucketCode] = true;
    }
  };

  let source = 'steps_estimate';
  let hasBaseData = false;
  const targetTotal = Math.max(0, Math.round(toFiniteNumber(contextUsedTokens)));
  const measuredThinking = Math.max(0, Math.round(toFiniteNumber(thinkingTokens)));

  if (Array.isArray(breakdownGroups) && breakdownGroups.length > 0) {
    source = 'generator_metadata';
    hasBaseData = true;
    let chatGroupTokens = 0;
    let chatGroupChildren = [];

    for (let i = 0; i < breakdownGroups.length; i++) {
      const g = breakdownGroups[i];
      const type = String(g?.type || '');
      const num = Math.max(0, Math.round(toFiniteNumber(g?.numTokens)));
      if (type === 'TOKEN_TYPE_SYSTEM_PROMPT' || type === 'TOKEN_TYPE_PLUGINS' || type === 'TOKEN_TYPE_SUBAGENTS') {
        toks[0] += num;
      } else if (type === 'TOKEN_TYPE_TOOLS') {
        toks[1] += num;
        tdBuiltin += num;
      } else if (type === 'TOKEN_TYPE_MCP_TOOLS') {
        toks[1] += num;
        tdMcp += num;
      } else if (type === 'TOKEN_TYPE_RULES') {
        toks[2] += num;
      } else if (type === 'TOKEN_TYPE_SKILLS') {
        toks[3] += num;
      } else if (type === 'TOKEN_TYPE_CHAT_MESSAGES') {
        chatGroupTokens += num;
        if (Array.isArray(g?.children)) chatGroupChildren = g.children;
      }
    }

    const messagePrompts = Array.isArray(lastChatModel?.messagePrompts) ? lastChatModel.messagePrompts : [];
    if (messagePrompts.length > 0) {
      for (let i = 0; i < messagePrompts.length; i++) {
        const mp = messagePrompts[i];
        const idx = Number.isInteger(mp?.stepIdx) ? mp.stepIdx : -1;
        const step = idx >= 0 && idx < steps.length ? steps[idx] : null;
        const num = Math.max(0, Math.round(toFiniteNumber(mp?.numTokens)));
        if (num <= 0) continue;
        addBucket(classifyChatStepBucket(step, mp?.source || ''), num, false);
      }
    } else if (chatGroupChildren.length > 0) {
      for (let i = 0; i < chatGroupChildren.length; i++) {
        const ch = chatGroupChildren[i];
        const chName = String(ch?.name || '');
        const num = Math.max(0, Math.round(toFiniteNumber(ch?.numTokens)));
        if (num <= 0) continue;
        const idxMatch = /^(\d+):/.exec(chName);
        const step = idxMatch ? steps[Number(idxMatch[1])] : null;
        addBucket(classifyChatStepBucket(step, chName), num, false);
      }
    } else if (chatGroupTokens > 0) {
      toks[6] += chatGroupTokens;
      est[6] = true;
    }

    if (measuredThinking > 0) {
      toks[7] = measuredThinking;
      est[7] = false;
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
      const tok = estimateFallbackStepTokens(step);
      if (tok > 0) {
        addBucket(classifyChatStepBucket(step), tok, true);
      }
      if (step.type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && step.plannerResponse?.thinking) {
        estimatedThinkingSum += estimateTextTokens(step.plannerResponse.thinking);
      }
    }

    if (measuredThinking > 0) {
      toks[7] = measuredThinking;
      est[7] = false;
    } else if (estimatedThinkingSum > 0) {
      toks[7] = estimatedThinkingSum;
      est[7] = true;
    }
  }

  let visibleSum = 0;
  for (let i = 0; i < 10; i++) visibleSum += toks[i];

  let scaledDown = false;
  let residualTokens = 0;

  if (targetTotal > 0 && visibleSum > targetTotal) {
    scaledDown = true;
    const scaledVals = distributeRoundedTotals(toks, targetTotal);
    for (let i = 0; i < 10; i++) {
      const newVal = scaledVals[i];
      if (i === 1) {
        const sc = distributeRoundedTotals([tdBuiltin, tdMcp], newVal);
        tdBuiltin = sc[0];
        tdMcp = sc[1];
        tdBuiltinEst = true;
        tdMcpEst = true;
      } else if (i === 8) {
        const sc = distributeRoundedTotals([trReads, trOther], newVal);
        trReads = sc[0];
        trOther = sc[1];
        trReadsEst = true;
        trOtherEst = true;
      }
      toks[i] = newVal;
      if (newVal > 0 || est[i]) est[i] = true;
    }
  } else if (targetTotal > 0 && visibleSum < targetTotal) {
    residualTokens = targetTotal - visibleSum;
    toks[0] += residualTokens;
    residualSys = residualTokens;
    est[0] = true;
    if (!hasBaseData) {
      if (toks[1] === 0) { unavail[1] = true; est[1] = true; }
      if (toks[2] === 0) { unavail[2] = true; est[2] = true; }
      if (toks[3] === 0) { unavail[3] = true; est[3] = true; }
    }
  } else if (targetTotal === 0 && !hasBaseData) {
    for (let i = 0; i < 4; i++) {
      unavail[i] = true;
      est[i] = true;
    }
  }

  const effectiveTotal = targetTotal > 0 ? targetTotal : visibleSum;
  const baseTokens = toks[0] + toks[1] + toks[2] + toks[3];
  const dynamicTokens = toks[4] + toks[5] + toks[6] + toks[7] + toks[8] + toks[9];

  const categories = new Array(10);
  for (let i = 0; i < 10; i++) {
    const def = CONTEXT_BREAKDOWN_SCHEMA[i];
    let children = [];
    if (i === 1) {
      const c0 = def.children[0], c1 = def.children[1];
      children = [
        { key: c0.key, label: c0.label, group: c0.group, tokens: tdBuiltin, pct: calcPct(tdBuiltin, effectiveTotal), estimated: tdBuiltinEst, children: [] },
        { key: c1.key, label: c1.label, group: c1.group, tokens: tdMcp, pct: calcPct(tdMcp, effectiveTotal), estimated: tdMcpEst, children: [] },
      ];
    } else if (i === 8) {
      const c0 = def.children[0], c1 = def.children[1];
      children = [
        { key: c0.key, label: c0.label, group: c0.group, tokens: trReads, pct: calcPct(trReads, effectiveTotal), estimated: trReadsEst, children: [] },
        { key: c1.key, label: c1.label, group: c1.group, tokens: trOther, pct: calcPct(trOther, effectiveTotal), estimated: trOtherEst, children: [] },
      ];
    }
    categories[i] = {
      key: def.key,
      label: def.label,
      group: def.group,
      tokens: toks[i],
      pct: calcPct(toks[i], effectiveTotal),
      estimated: est[i],
      unavailable: unavail[i],
      residualTokens: i === 0 ? residualSys : 0,
      children,
    };
  }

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

  let totalUncachedInput = 0;
  let totalCacheRead = 0;
  let totalThinking = 0;
  let totalOutput = 0;
  let tpsOutputSum = 0;
  let tpsGenSecSum = 0;
  let ttftSum = 0;
  let ttftCount = 0;
  let stepCount = 0;
  const recentBuf = new Array(12);

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step?.type !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') continue;
    const meta = step.metadata;
    const usage = meta?.modelUsage;
    if (!usage || typeof usage !== 'object') continue;

    const inputTokens = toFiniteNumber(usage.inputTokens);
    const cacheReadTokens = toFiniteNumber(usage.cacheReadTokens);
    const outputTokens = toFiniteNumber(usage.outputTokens);
    const thinkingTokens = toFiniteNumber(usage.thinkingOutputTokens ?? usage.thinkingTokens);
    const responseTokens = toFiniteNumber(usage.responseOutputTokens);
    const contextTokens = inputTokens + cacheReadTokens;
    const cacheHitPct =
      contextTokens > 0 ? Math.round((cacheReadTokens / contextTokens) * 1000) / 10 : 0;

    const createdMs = meta.createdAt ? fastIsoMs(meta.createdAt) : NaN;
    const viewableMs = meta.viewableAt ? fastIsoMs(meta.viewableAt) : NaN;
    const finishedMs = meta.finishedGeneratingAt ? fastIsoMs(meta.finishedGeneratingAt) : NaN;

    const ttftRaw =
      Number.isFinite(createdMs) && Number.isFinite(viewableMs) && viewableMs >= createdMs
        ? (viewableMs - createdMs) / 1000
        : null;
    const ttftSec = ttftRaw !== null ? Math.round(ttftRaw * 100) / 100 : null;
    const genAnchorMs = meta.viewableAt ? viewableMs : createdMs;
    const genSecRaw =
      Number.isFinite(genAnchorMs) && Number.isFinite(finishedMs) && finishedMs >= genAnchorMs
        ? (finishedMs - genAnchorMs) / 1000
        : null;
    const genSec = genSecRaw !== null ? Math.round(genSecRaw * 100) / 100 : null;
    const tps =
      outputTokens > 0 && genSecRaw !== null && genSecRaw >= 0.05
        ? Math.round((outputTokens / genSecRaw) * 10) / 10
        : null;

    totalUncachedInput += inputTokens;
    totalCacheRead += cacheReadTokens;
    totalThinking += thinkingTokens;
    totalOutput += outputTokens;
    if (tps !== null) {
      tpsOutputSum += outputTokens;
      tpsGenSecSum += genSecRaw;
    }
    if (ttftSec !== null) {
      ttftSum += ttftSec;
      ttftCount++;
    }

    recentBuf[stepCount % 12] = {
      stepIndex: i,
      createdAt: meta.createdAt || null,
      modelId: String(usage.model || meta.generatorModel || '').trim(),
      inputTokens,
      cacheReadTokens,
      contextTokens,
      cacheHitPct,
      outputTokens,
      thinkingTokens,
      responseTokens,
      ttftSec,
      genSec,
      tps,
    };
    stepCount++;
  }

  const recentCount = Math.min(stepCount, 12);
  const recentSteps = new Array(recentCount);
  for (let k = 0; k < recentCount; k++) {
    const item = recentBuf[(stepCount - 1 - k) % 12];
    item.modelLabel = resolveModelDisplayName(item.modelId, modelCatalog);
    recentSteps[k] = item;
  }

  const last = recentSteps[0] || null;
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
      stepCount,
      uncachedInput: totalUncachedInput,
      cacheRead: totalCacheRead,
      thinking: totalThinking,
      output: totalOutput,
      totalTokens: totalInput + totalOutput,
      avgTps: tpsGenSecSum > 0 ? Math.round((tpsOutputSum / tpsGenSecSum) * 10) / 10 : null,
      avgTtftSec: ttftCount > 0 ? Math.round((ttftSum / ttftCount) * 100) / 100 : null,
      avgCacheHitPct,
    },
    recentSteps,
    contextBreakdown,
  };
}

/**
 * Extracts lightweight per-step token and speed records from a GetCascadeTrajectory response.
 */
export function extractUsageSteps(trajectoryRes, _modelCatalog = {}) {
  const steps = trajectoryRes?.trajectory?.steps || trajectoryRes?.steps || [];
  const out = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step?.type !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') continue;
    const meta = step.metadata;
    const usage = meta?.modelUsage;
    if (!usage || typeof usage !== 'object') continue;
    const createdStr = meta.createdAt;
    if (!createdStr) continue;
    const ts = fastIsoMs(createdStr);
    if (!Number.isFinite(ts)) continue;

    const inputTokens = toFiniteNumber(usage.inputTokens);
    const cacheReadTokens = toFiniteNumber(usage.cacheReadTokens);
    const outputTokens = toFiniteNumber(usage.outputTokens);
    const thinkingTokens = toFiniteNumber(usage.thinkingOutputTokens ?? usage.thinkingTokens);

    const viewableStr = meta.viewableAt;
    const finishedStr = meta.finishedGeneratingAt;
    const viewableMs = viewableStr ? fastIsoMs(viewableStr) : NaN;
    const finishedMs = finishedStr ? fastIsoMs(finishedStr) : NaN;

    const ttftRaw =
      Number.isFinite(viewableMs) && viewableMs >= ts ? (viewableMs - ts) / 1000 : null;
    const ttftMs = ttftRaw !== null ? Math.round(ttftRaw * 1000) : null;
    const totalRaw =
      Number.isFinite(finishedMs) && finishedMs >= ts ? (finishedMs - ts) / 1000 : null;
    const totalDurationMs = totalRaw !== null ? Math.round(totalRaw * 1000) : null;
    const genAnchorMs = viewableStr ? viewableMs : ts;
    const genSecRaw =
      Number.isFinite(genAnchorMs) && Number.isFinite(finishedMs) && finishedMs >= genAnchorMs
        ? (finishedMs - genAnchorMs) / 1000
        : null;
    const genSec = genSecRaw !== null ? Math.round(genSecRaw * 100) / 100 : null;
    const tps =
      outputTokens > 0 && genSecRaw !== null && genSecRaw >= 0.05
        ? Math.round((outputTokens / genSecRaw) * 10) / 10
        : null;

    out.push({
      ts,
      modelId: String(usage.model || meta.generatorModel || '').trim() || 'Unknown',
      inputTokens,
      cacheReadTokens,
      outputTokens,
      thinkingTokens,
      ttftMs,
      totalDurationMs,
      genSec,
      tps,
    });
  }
  return out;
}

export function computeMedian(values) {
  if (!values || !values.length) return null;
  const nums = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') continue;
    const n = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(n)) nums.push(n);
  }
  const n = nums.length;
  if (n === 0) return null;
  if (n === 1) return nums[0];
  if (n === 2) return (nums[0] + nums[1]) * 0.5;
  if (n <= 16) {
    for (let i = 1; i < n; i++) {
      const x = nums[i];
      let j = i - 1;
      while (j >= 0 && nums[j] > x) {
        nums[j + 1] = nums[j];
        j--;
      }
      nums[j + 1] = x;
    }
  } else {
    nums.sort((a, b) => a - b);
  }
  const mid = n >> 1;
  return (n & 1) === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) * 0.5;
}

export function matchesLengthBucket(outputTokens, bucket = 'all') {
  if (bucket === 'all' || !bucket) return true;
  const n = typeof outputTokens === 'number' && Number.isFinite(outputTokens) ? outputTokens : toFiniteNumber(outputTokens);
  if (bucket === 'short') return n < 500;
  if (bucket === 'medium') return n >= 500 && n <= 2000;
  if (bucket === 'long') return n > 2000;
  return true;
}

const familyTierCache = new Map();

export function parseModelFamilyAndTier(modelId = '', modelLabel = '') {
  let byLabel = familyTierCache.get(modelId);
  let hit = byLabel !== undefined ? byLabel.get(modelLabel) : undefined;
  if (hit !== undefined) return hit;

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

  hit = Object.freeze({ family, tier });
  if (familyTierCache.size >= 256) familyTierCache.clear();
  if (!byLabel) {
    byLabel = new Map();
    familyTierCache.set(modelId, byLabel);
  }
  if (byLabel.size < 256) byLabel.set(modelLabel, hit);
  return hit;
}

function roundOrNull(val, decimals) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  if (decimals === 0) return Math.round(val);
  if (decimals === 1) return Math.round(val * 10) / 10;
  if (decimals === 2) return Math.round(val * 100) / 100;
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

function pad2(n) {
  return n < 10 ? `0${n}` : String(n);
}

function dayIdxToParts(dayIdx) {
  // Civil-from-days algorithm (Howard Hinnant), exact for UTC dayIdx
  const z = dayIdx + 719468;
  const era = (z >= 0 ? z : z - 146096) / 146097 | 0;
  const doe = z - era * 146097;
  const yoe = (doe - ((doe / 1460) | 0) + ((doe / 36524) | 0) - ((doe / 146096) | 0)) / 365 | 0;
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + (yoe >> 2) - ((yoe / 100) | 0));
  const mp = (5 * doy + 2) / 153 | 0;
  const d = doy - ((153 * mp + 2) / 5 | 0) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const yr = y + (m <= 2 ? 1 : 0);
  return { yr, mStr: pad2(m), dStr: pad2(d) };
}

function formatLocalParts(tsMs, tzOffsetMin) {
  const shifted = tsMs + tzOffsetMin * 60_000;
  const dayIdx = Math.floor(shifted / 86_400_000);
  const msInDay = shifted - dayIdx * 86_400_000;
  const h = Math.floor(msInDay / 3_600_000);
  const { yr, mStr, dStr } = dayIdxToParts(dayIdx);
  const hStr = pad2(h);
  return {
    dateKey: `${yr}-${mStr}-${dStr}`,
    hourKey: `${yr}-${mStr}-${dStr} ${hStr}:00`,
    mmdd: `${mStr}/${dStr}`,
    hhmm: `${hStr}:00`,
  };
}

function formatShortModelId(modelId) {
  const raw = String(modelId || '');
  const placeholderMatch = /_(M\d+)$/i.exec(raw);
  if (placeholderMatch) return placeholderMatch[1];
  return raw.replace(/^MODEL_/i, '').slice(0, 18) || 'Unknown';
}

function quickselectK(arr, left, right, k) {
  while (left < right) {
    if (right - left <= 16) {
      for (let i = left + 1; i <= right; i++) {
        const x = arr[i];
        let j = i - 1;
        while (j >= left && arr[j] > x) {
          arr[j + 1] = arr[j];
          j--;
        }
        arr[j + 1] = x;
      }
      return arr[k];
    }
    const mid = (left + right) >> 1;
    if (arr[mid] < arr[left]) { const t = arr[left]; arr[left] = arr[mid]; arr[mid] = t; }
    if (arr[right] < arr[left]) { const t = arr[left]; arr[left] = arr[right]; arr[right] = t; }
    if (arr[mid] > arr[right]) { const t = arr[mid]; arr[mid] = arr[right]; arr[right] = t; }
    const pivot = arr[mid];
    let i = left + 1;
    let j = right - 1;
    while (true) {
      while (arr[i] < pivot) i++;
      while (arr[j] > pivot) j--;
      if (i >= j) break;
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
      i++;
      j--;
    }
    if (j < k) left = j + 1;
    else right = j;
  }
  return arr[k];
}

function medianFloatBuf(buf, len) {
  if (len === 0) return null;
  if (len === 1) return buf[0];
  if (len === 2) return (buf[0] + buf[1]) * 0.5;
  if (len <= 24) {
    for (let i = 1; i < len; i++) {
      const x = buf[i];
      let j = i - 1;
      while (j >= 0 && buf[j] > x) {
        buf[j + 1] = buf[j];
        j--;
      }
      buf[j + 1] = x;
    }
    const mid = len >> 1;
    return (len & 1) === 1 ? buf[mid] : (buf[mid - 1] + buf[mid]) * 0.5;
  }
  const mid = len >> 1;
  const hi = quickselectK(buf, 0, len - 1, mid);
  if ((len & 1) === 1) return hi;
  let lo = buf[0];
  for (let i = 1; i < mid; i++) {
    if (buf[i] > lo) lo = buf[i];
  }
  return (lo + hi) * 0.5;
}

let spdScratchCap = 1024;
let spdTtftBuf = new Float64Array(spdScratchCap);
let spdTotBuf = new Float64Array(spdScratchCap);
let spdTpsBuf = new Float64Array(spdScratchCap);
let spdOutBuf = new Float64Array(spdScratchCap);
let spdThkBuf = new Float64Array(spdScratchCap);

function ensureSpdScratch(n) {
  if (n <= spdScratchCap) return;
  spdScratchCap = Math.max(n, spdScratchCap * 2);
  spdTtftBuf = new Float64Array(spdScratchCap);
  spdTotBuf = new Float64Array(spdScratchCap);
  spdTpsBuf = new Float64Array(spdScratchCap);
  spdOutBuf = new Float64Array(spdScratchCap);
  spdThkBuf = new Float64Array(spdScratchCap);
}

function summarizeSpeedGroup(items) {
  const sampleCount = items.length;
  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      isInsufficient: true,
      medianTtftSec: null,
      medianTotalSec: null,
      medianTps: null,
      medianOutputTokens: null,
      medianThinkingTokens: null,
    };
  }
  ensureSpdScratch(sampleCount);
  let nTtft = 0, nTot = 0, nTps = 0;
  for (let i = 0; i < sampleCount; i++) {
    const s = items[i];
    const ttft = s.ttftMs;
    if (typeof ttft === 'number') {
      if (Number.isFinite(ttft)) spdTtftBuf[nTtft++] = ttft / 1000;
    } else if (ttft !== null && ttft !== undefined && ttft !== '' && typeof ttft !== 'boolean') {
      const v = Number(ttft);
      if (Number.isFinite(v)) spdTtftBuf[nTtft++] = v / 1000;
    }

    const tot = s.totalDurationMs;
    if (typeof tot === 'number') {
      if (Number.isFinite(tot)) spdTotBuf[nTot++] = tot / 1000;
    } else if (tot !== null && tot !== undefined && tot !== '' && typeof tot !== 'boolean') {
      const v = Number(tot);
      if (Number.isFinite(v)) spdTotBuf[nTot++] = v / 1000;
    }

    const tps = s.tps;
    if (typeof tps === 'number') {
      if (Number.isFinite(tps)) spdTpsBuf[nTps++] = tps;
    } else if (tps !== null && tps !== undefined && tps !== '' && typeof tps !== 'boolean') {
      const v = Number(tps);
      if (Number.isFinite(v)) spdTpsBuf[nTps++] = v;
    }

    const out = s.outputTokens;
    spdOutBuf[i] = typeof out === 'number' && Number.isFinite(out) ? out : toFiniteNumber(out);
    const thk = s.thinkingTokens;
    spdThkBuf[i] = typeof thk === 'number' && Number.isFinite(thk) ? thk : toFiniteNumber(thk);
  }

  return {
    sampleCount,
    isInsufficient: sampleCount < SPEED_MIN_SAMPLES,
    medianTtftSec: roundOrNull(medianFloatBuf(spdTtftBuf, nTtft), 2),
    medianTotalSec: roundOrNull(medianFloatBuf(spdTotBuf, nTot), 2),
    medianTps: roundOrNull(medianFloatBuf(spdTpsBuf, nTps), 1),
    medianOutputTokens: roundOrNull(medianFloatBuf(spdOutBuf, sampleCount), 0),
    medianThinkingTokens: roundOrNull(medianFloatBuf(spdThkBuf, sampleCount), 0),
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
  const tzOffsetMs = tzOffsetMin * 60_000;

  const todayDayIdx = Math.floor((nowMs + tzOffsetMs) / 86_400_000);
  const yesterdayDayIdx = todayDayIdx - 1;
  const todayStartMs = todayDayIdx * 86_400_000 - tzOffsetMs;
  const todayEndMs = todayStartMs + 86_400_000;

  const checkBucket = lengthBucket && lengthBucket !== 'all';
  const baseInsideWindow = effectiveBaselineCutoff >= cutoffMs;
  const todayInsideWindow = todayStartMs >= cutoffMs;
  const modelMetaCache = new Map();
  const routeMap = new Map();
  const familyMap = new Map();
  const extraBaselineItems = baseInsideWindow ? null : new Map();
  const extraTodayItems = todayInsideWindow ? null : new Map();
  let totalSamples = 0;

  let lastRawId = undefined;
  let lastMeta = null;

  if (conversationStepsList) {
    for (let c = 0; c < conversationStepsList.length; c++) {
      const steps = conversationStepsList[c];
      if (!steps) continue;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const ts = s?.ts;
        if (typeof ts !== 'number' || ts - ts !== 0 || ts < minCutoff || ts > nowMs) continue;
        if (checkBucket && !matchesLengthBucket(s.outputTokens, lengthBucket)) continue;

        const rawId = s.modelId || 'Unknown';
        let meta;
        if (rawId === lastRawId) {
          meta = lastMeta;
        } else {
          meta = modelMetaCache.get(rawId);
          if (!meta) {
            const modelId = String(rawId);
            const modelLabel = resolveModelDisplayName(modelId, modelCatalog);
            const ft = parseModelFamilyAndTier(modelId, modelLabel);
            meta = {
              modelId,
              modelLabel,
              shortModelId: formatShortModelId(modelId),
              family: ft.family,
              tier: ft.tier,
              routeItems: [],
              familyTierItems: null,
              familyEntry: null,
            };
            modelMetaCache.set(rawId, meta);
            routeMap.set(modelId, meta);

            let fEntry = familyMap.get(ft.family);
            if (!fEntry) {
              fEntry = { family: ft.family, sampleCount: 0, tierMap: new Map() };
              familyMap.set(ft.family, fEntry);
            }
            let tItems = fEntry.tierMap.get(ft.tier);
            if (!tItems) {
              tItems = [];
              fEntry.tierMap.set(ft.tier, tItems);
            }
            meta.familyEntry = fEntry;
            meta.familyTierItems = tItems;
          }
          lastRawId = rawId;
          lastMeta = meta;
        }

        if (ts >= cutoffMs) {
          totalSamples += 1;
          meta.routeItems.push(s);
          meta.familyEntry.sampleCount += 1;
          meta.familyTierItems.push(s);
        } else {
          if (extraBaselineItems && ts >= effectiveBaselineCutoff) {
            let bArr = extraBaselineItems.get(meta.modelId);
            if (!bArr) { bArr = [s]; extraBaselineItems.set(meta.modelId, bArr); }
            else bArr.push(s);
          }
          if (extraTodayItems && ts >= todayStartMs && ts < todayEndMs) {
            let tArr = extraTodayItems.get(meta.modelId);
            if (!tArr) { tArr = [s]; extraTodayItems.set(meta.modelId, tArr); }
            else tArr.push(s);
          }
        }
      }
    }
  }

  const byRoute = [];
  const availableModels = [];
  for (const m of routeMap.values()) {
    const cnt = m.routeItems.length;
    if (cnt === 0) continue;
    availableModels.push({
      modelId: m.modelId,
      modelLabel: m.modelLabel,
      shortModelId: m.shortModelId,
      sampleCount: cnt,
    });
    byRoute.push({
      modelId: m.modelId,
      shortModelId: m.shortModelId,
      modelLabel: m.modelLabel,
      family: m.family,
      tier: m.tier,
      ...summarizeSpeedGroup(m.routeItems),
    });
  }
  availableModels.sort((a, b) => b.sampleCount - a.sampleCount || a.modelLabel.localeCompare(b.modelLabel));
  byRoute.sort((a, b) => b.sampleCount - a.sampleCount || a.modelLabel.localeCompare(b.modelLabel));

  const selectedModelId =
    dateModelId && routeMap.get(dateModelId)?.routeItems.length > 0
      ? dateModelId
      : availableModels[0]?.modelId || '';

  const isHourly = window === '5h';
  const dateBuckets = new Map();
  const selMeta = selectedModelId ? routeMap.get(selectedModelId) : null;
  const selRouteItems = selMeta ? selMeta.routeItems : [];
  for (let i = 0; i < selRouteItems.length; i++) {
    const s = selRouteItems[i];
    const shifted = s.ts + tzOffsetMs;
    const keyNum = isHourly ? Math.floor(shifted / 3_600_000) : Math.floor(shifted / 86_400_000);
    let bucket = dateBuckets.get(keyNum);
    if (!bucket) {
      bucket = { keyNum, firstShifted: shifted, items: [s] };
      dateBuckets.set(keyNum, bucket);
    } else {
      bucket.items.push(s);
    }
  }

  const sortedBuckets = Array.from(dateBuckets.values()).sort((a, b) => b.keyNum - a.keyNum);
  const dateRows = new Array(sortedBuckets.length);
  for (let i = 0; i < sortedBuckets.length; i++) {
    const b = sortedBuckets[i];
    const dayIdx = isHourly ? Math.floor(b.keyNum / 24) : b.keyNum;
    const firstDayIdx = Math.floor(b.firstShifted / 86_400_000);
    const firstHour = Math.floor((b.firstShifted - firstDayIdx * 86_400_000) / 3_600_000);
    const { yr, mStr, dStr } = dayIdxToParts(dayIdx);
    const mmdd = `${mStr}/${dStr}`;
    const hhmm = `${pad2(firstHour)}:00`;
    const key = isHourly ? `${yr}-${mStr}-${dStr} ${hhmm}` : `${yr}-${mStr}-${dStr}`;
    const dayTag = dayIdx === todayDayIdx ? 'today' : dayIdx === yesterdayDayIdx ? 'yesterday' : '';
    const label = isHourly
      ? (dayTag === 'today' ? `今日 ${hhmm}` : `${mmdd} ${hhmm}`)
      : dayTag === 'today'
        ? `${mmdd}（今日）`
        : dayTag === 'yesterday'
          ? `${mmdd}（昨日）`
          : mmdd;
    dateRows[i] = {
      key,
      label,
      dayTag,
      isHourly,
      mmdd,
      hhmm,
      ...summarizeSpeedGroup(b.items),
    };
  }

  const selBaselineItems = [];
  const selTodayItems = [];
  for (let i = 0; i < selRouteItems.length; i++) {
    const s = selRouteItems[i];
    if (s.ts >= effectiveBaselineCutoff) selBaselineItems.push(s);
    if (s.ts >= todayStartMs && s.ts < todayEndMs) selTodayItems.push(s);
  }
  if (extraBaselineItems && selectedModelId) {
    const extraB = extraBaselineItems.get(selectedModelId);
    if (extraB) for (let i = 0; i < extraB.length; i++) selBaselineItems.push(extraB[i]);
  }
  if (extraTodayItems && selectedModelId) {
    const extraT = extraTodayItems.get(selectedModelId);
    if (extraT) for (let i = 0; i < extraT.length; i++) selTodayItems.push(extraT[i]);
  }
  const baselineSummary = summarizeSpeedGroup(selBaselineItems);
  const todaySummary = summarizeSpeedGroup(selTodayItems);
  const todayVsBaseline = {
    todaySampleCount: todaySummary.sampleCount,
    baselineSampleCount: baselineSummary.sampleCount,
    ttftDeltaPct: calcDeltaPct(todaySummary.medianTtftSec, baselineSummary.medianTtftSec),
    tpsDeltaPct: calcDeltaPct(todaySummary.medianTps, baselineSummary.medianTps),
    totalDeltaPct: calcDeltaPct(todaySummary.medianTotalSec, baselineSummary.medianTotalSec),
  };

  const nonEmptyFamilies = [];
  for (const f of familyMap.values()) {
    if (f.sampleCount > 0) nonEmptyFamilies.push(f);
  }
  nonEmptyFamilies.sort((a, b) => b.sampleCount - a.sampleCount || a.family.localeCompare(b.family));
  const familyGroups = new Array(nonEmptyFamilies.length);
  const availableFamilies = new Array(nonEmptyFamilies.length);
  for (let i = 0; i < nonEmptyFamilies.length; i++) {
    const f = nonEmptyFamilies[i];
    const tiers = [];
    for (let t = 0; t < THINKING_TIER_ORDER.length; t++) {
      const tName = THINKING_TIER_ORDER[t];
      const items = f.tierMap.get(tName);
      if (items && items.length > 0) {
        tiers.push({
          tier: tName,
          tierKey: tName === '未標示' ? 'unknown' : tName,
          ...summarizeSpeedGroup(items),
        });
      }
    }
    familyGroups[i] = { family: f.family, sampleCount: f.sampleCount, tiers };
    availableFamilies[i] = { family: f.family, sampleCount: f.sampleCount };
  }

  return {
    totalSamples,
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

const pricingRuleCache = new Map();

/**
 * Estimates API-equivalent USD cost from token counts using official per-1M token pricing.
 */
export function estimateModelCostUsd({ modelId = '', modelLabel = '', inputTokens = 0, cacheReadTokens = 0, outputTokens = 0 }) {
  const def = DEFAULT_PRICING_BY_MODEL_ID.get(modelId);
  let rule;
  if (def !== undefined && def.label === modelLabel) {
    rule = def.rule;
  } else {
    let byModel = pricingRuleCache.get(modelLabel);
    rule = byModel !== undefined ? byModel.get(modelId) : undefined;
    if (rule === undefined) {
      rule = findModelPricingRule(modelId, modelLabel);
      if (pricingRuleCache.size >= 256) pricingRuleCache.clear();
      if (!byModel) {
        byModel = new Map();
        pricingRuleCache.set(modelLabel, byModel);
      }
      if (byModel.size < 256) byModel.set(modelId, rule);
    }
  }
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

const hmTokensArr = new Float64Array(84);
const hmCallsArr = new Int32Array(84);
const hmTtftCounts = new Int32Array(84);
const hmTtftBufs = Array.from({ length: 84 }, () => new Float64Array(128));

export function aggregateUsageHeatmap(
  conversationStepsList,
  { cutoffMs, nowMs, tzOffsetMin = -new Date().getTimezoneOffset() } = {}
) {
  const tzOffsetMs = tzOffsetMin * 60_000;
  hmTokensArr.fill(0);
  hmCallsArr.fill(0);
  hmTtftCounts.fill(0);

  if (conversationStepsList) {
    for (let c = 0; c < conversationStepsList.length; c++) {
      const steps = conversationStepsList[c];
      if (!steps) continue;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const ts = s?.ts;
        if (typeof ts !== 'number' || ts - ts !== 0 || ts < cutoffMs || ts > nowMs) continue;
        const shifted = ts + tzOffsetMs;
        const dayIdx = Math.floor(shifted / 86_400_000);
        const day = (((dayIdx + 4) % 7) + 7) % 7;
        const msInDay = shifted - dayIdx * 86_400_000;
        let slot = (msInDay / 7_200_000) | 0;
        if (slot > 11) slot = 11;
        else if (slot < 0) slot = 0;

        const idx = day * 12 + slot;
        const vIn = s.inputTokens;
        const inTok = typeof vIn === 'number' ? (vIn - vIn === 0 ? vIn : 0) : toFiniteNumber(vIn);
        const vCr = s.cacheReadTokens;
        const crTok = typeof vCr === 'number' ? (vCr - vCr === 0 ? vCr : 0) : toFiniteNumber(vCr);
        const vOut = s.outputTokens;
        const outTok = typeof vOut === 'number' ? (vOut - vOut === 0 ? vOut : 0) : toFiniteNumber(vOut);
        hmTokensArr[idx] += inTok + crTok + outTok;
        hmCallsArr[idx] += 1;

        const ttftMs = s.ttftMs;
        if (typeof ttftMs === 'number' && ttftMs - ttftMs === 0) {
          const cnt = hmTtftCounts[idx];
          let buf = hmTtftBufs[idx];
          if (cnt >= buf.length) {
            const next = new Float64Array(buf.length * 2);
            next.set(buf);
            buf = next;
            hmTtftBufs[idx] = buf;
          }
          buf[cnt] = ttftMs;
          hmTtftCounts[idx] = cnt + 1;
        }
      }
    }
  }

  let tokMin = Infinity;
  let tokMax = 0;
  let callMin = Infinity;
  let callMax = 0;
  let ttftMin = Infinity;
  let ttftMax = -Infinity;

  const matrix = new Array(7);
  for (let d = 0; d < 7; d++) {
    const row = new Array(12);
    const baseIdx = d * 12;
    for (let s = 0; s < 12; s++) {
      const idx = baseIdx + s;
      const calls = hmCallsArr[idx];
      const tokVal = hmTokensArr[idx];
      const tokens = Math.round(tokVal);
      const tCnt = hmTtftCounts[idx];
      const medianTtftSec = tCnt > 0 ? roundOrNull(medianFloatBuf(hmTtftBufs[idx], tCnt) / 1000, 2) : null;
      if (calls > 0) {
        if (tokVal < tokMin) tokMin = tokVal;
        if (tokVal > tokMax) tokMax = tokVal;
        if (calls < callMin) callMin = calls;
        if (calls > callMax) callMax = calls;
      }
      if (medianTtftSec !== null) {
        if (medianTtftSec < ttftMin) ttftMin = medianTtftSec;
        if (medianTtftSec > ttftMax) ttftMax = medianTtftSec;
      }
      row[s] = { tokens, calls, medianTtftSec };
    }
    matrix[d] = row;
  }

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

  let lastModelId = undefined;
  let lastBucket = null;

  if (conversationStepsList) {
    for (let c = 0; c < conversationStepsList.length; c++) {
      const steps = conversationStepsList[c];
      if (!steps) continue;
      let matchedConv = false;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const ts = s?.ts;
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < cutoffMs || ts > nowMs) continue;
        matchedConv = true;
        const modelId = s.modelId ? String(s.modelId) : 'Unknown';
        const vIn = s.inputTokens;
        const inputTokens = typeof vIn === 'number' ? (vIn - vIn === 0 ? vIn : 0) : toFiniteNumber(vIn);
        const vCr = s.cacheReadTokens;
        const cacheReadTokens = typeof vCr === 'number' ? (vCr - vCr === 0 ? vCr : 0) : toFiniteNumber(vCr);
        const vOut = s.outputTokens;
        const outputTokens = typeof vOut === 'number' ? (vOut - vOut === 0 ? vOut : 0) : toFiniteNumber(vOut);
        const stepTotal = inputTokens + cacheReadTokens + outputTokens;

        let bucket;
        if (modelId === lastModelId) {
          bucket = lastBucket;
        } else {
          bucket = byModel.get(modelId);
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
          lastModelId = modelId;
          lastBucket = bucket;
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
  }

  let estimatedCostSum = 0;
  let hasEstimatedCost = false;
  const models = Array.from(byModel.values()).sort(
    (a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || a.modelLabel.localeCompare(b.modelLabel)
  );
  for (let i = 0; i < models.length; i++) {
    const m = models[i];
    const estimatedCostUsd = estimateModelCostUsd(m);
    if (estimatedCostUsd !== null) {
      estimatedCostSum += estimatedCostUsd;
      hasEstimatedCost = true;
    }
    m.sharePct = totalTokens > 0 ? Math.round((m.totalTokens / totalTokens) * 1000) / 10 : 0;
    m.estimatedCostUsd = estimatedCostUsd;
  }

  return {
    totalTokens,
    totalCalls,
    conversationCount,
    estimatedCostUsd: hasEstimatedCost ? Math.round(estimatedCostSum * 10000) / 10000 : null,
    models,
  };
}

function parseTrajectoryList(allTrajRes) {
  const summaries = allTrajRes?.trajectorySummaries;
  if (!summaries || typeof summaries !== 'object') return [];
  const pairs = [];
  for (const id in summaries) {
    if (!Object.prototype.hasOwnProperty.call(summaries, id)) continue;
    const item = summaries[id];
    const lastModifiedTime = String(item?.lastModifiedTime || '');
    pairs.push([
      {
        id,
        title: String(item?.summary || '未命名對話'),
        isUntitled: !item?.summary,
        stepCount: toFiniteNumber(item?.stepCount),
        status: String(item?.status || ''),
        lastModifiedTime,
      },
      lastModifiedTime ? fastIsoMs(lastModifiedTime) : 0,
    ]);
  }
  pairs.sort((a, b) => (b[1] || 0) - (a[1] || 0));
  const out = new Array(pairs.length);
  for (let i = 0; i < pairs.length; i++) {
    out[i] = pairs[i][0];
  }
  return out;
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
      const modMs = c.lastModifiedTime ? fastIsoMs(c.lastModifiedTime) : 0;
      return Number.isFinite(modMs) && lastPanelSeenAt > 0 && modMs > lastPanelSeenAt;
    });
    if (!newerConv && panelConv) {
      return panelConv;
    }
  }

  return running || list[0] || null;
}

export function loadConversationHierarchy({
  dbPath = join(homedir(), '.gemini', 'antigravity', 'conversation_summaries.db'),
  brainDir = join(homedir(), '.gemini', 'antigravity', 'brain'),
} = {}) {
  const parentById = new Map();
  const childrenByParent = new Map();
  const swarmIds = new Set();
  if (!dbPath || !existsSync(dbPath)) {
    return { parentById, childrenByParent, swarmIds };
  }
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare(
        "SELECT conversation_id, parent_conversation_id, agent_name, nesting_depth, title, step_count FROM conversation_summaries WHERE parent_conversation_id != ''"
      )
      .all();
    for (const row of rows) {
      const id = String(row?.conversation_id || '').trim();
      const parentId = String(row?.parent_conversation_id || '').trim();
      if (!id || !parentId || id === parentId) continue;
      parentById.set(id, parentId);
      let list = childrenByParent.get(parentId);
      if (!list) {
        list = [];
        childrenByParent.set(parentId, list);
      }
      list.push({
        id,
        agentName: String(row?.agent_name || '').trim(),
        nestingDepth: toFiniteNumber(row?.nesting_depth),
        title: String(row?.title || ''),
        stepCount: toFiniteNumber(row?.step_count),
      });
    }
  } catch {
    return { parentById, childrenByParent, swarmIds };
  } finally {
    try {
      db?.close();
    } catch {}
  }

  for (const parentId of childrenByParent.keys()) {
    const membersPath = join(brainDir, parentId, '.system_generated', 'swarm', 'members.json');
    if (!existsSync(membersPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(membersPath, 'utf8'));
      const members = parsed?.members;
      if (!members || typeof members !== 'object') continue;
      for (const m of Object.values(members)) {
        const cid = String(m?.conversation_id || '').trim();
        if (cid && cid !== parentId && m?.role !== 'coordinator') {
          swarmIds.add(cid);
        }
      }
    } catch {}
  }
  return { parentById, childrenByParent, swarmIds };
}

export function buildAgentTree(activeConv, conversations, hierarchy) {
  const activeId = String(activeConv?.id || '').trim();
  if (!activeId || !hierarchy?.parentById || !hierarchy?.childrenByParent) return null;

  let rootId = activeId;
  const seen = new Set([rootId]);
  while (hierarchy.parentById.has(rootId)) {
    const p = hierarchy.parentById.get(rootId);
    if (!p || seen.has(p)) break;
    seen.add(p);
    rootId = p;
  }

  const rawChildren = hierarchy.childrenByParent.get(rootId);
  if (!Array.isArray(rawChildren) || rawChildren.length === 0) return null;

  const convById = new Map();
  if (Array.isArray(conversations)) {
    for (const c of conversations) {
      if (c?.id) convById.set(c.id, c);
    }
  }

  const swarmItems = [];
  const subItems = [];
  const swarmIds = hierarchy.swarmIds instanceof Set ? hierarchy.swarmIds : new Set();
  for (const child of rawChildren) {
    const conv = convById.get(child.id);
    const stepCount = Math.max(toFiniteNumber(conv?.stepCount), toFiniteNumber(child.stepCount));
    const entry = {
      id: child.id,
      agentName: String(child.agentName || '').trim(),
      title: String(conv?.title || child.title || ''),
      stepCount,
    };
    if (swarmIds.has(child.id)) swarmItems.push(entry);
    else subItems.push(entry);
  }
  const sortDesc = (a, b) => b.stepCount - a.stepCount || a.agentName.localeCompare(b.agentName);
  swarmItems.sort(sortDesc);
  subItems.sort(sortDesc);

  const rootConv = convById.get(rootId);
  const nodes = [
    {
      id: rootId,
      role: 'main',
      index: 0,
      agentName: '',
      title: String(rootConv?.title || (rootId === activeId ? activeConv?.title : '') || ''),
      stepCount: toFiniteNumber(rootConv?.stepCount || (rootId === activeId ? activeConv?.stepCount : 0)),
      contextPct: null,
      contextUsedTokens: 0,
      contextLimit: 0,
      statusLevel: 'safe',
    },
  ];
  swarmItems.forEach((item, idx) => {
    nodes.push({
      ...item,
      role: 'swarm',
      index: idx + 1,
      contextPct: null,
      contextUsedTokens: 0,
      contextLimit: 0,
      statusLevel: 'safe',
    });
  });
  subItems.forEach((item, idx) => {
    nodes.push({
      ...item,
      role: 'subagent',
      index: idx + 1,
      contextPct: null,
      contextUsedTokens: 0,
      contextLimit: 0,
      statusLevel: 'safe',
    });
  });

  const activeNode = nodes.find((n) => n.id === activeId) || nodes[0];
  return {
    rootId,
    activeId,
    activeRole: activeNode.role,
    activeIndex: activeNode.index,
    activeAgentName: activeNode.agentName,
    nodes,
  };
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
  hierarchyFn = loadConversationHierarchy,
} = {}) {
  let quotaCache = null; // { fetchedAtMs, catalog, quota }
  const trajCache = new Map(); // cascadeId -> { fetchedAtMs, raw }
  const convStepsCache = new Map(); // cascadeId -> { lastModifiedTime, stepCount, steps }
  const usageCache = new Map(); // window -> { fetchedAtMs, data }
  const speedCache = new Map(); // cacheKey -> { fetchedAtMs, data }
  let allTrajCache = null; // { fetchedAtMs, list }
  let hierarchyCache = null; // { fetchedAtMs, data }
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

  async function getHierarchy(nowMs) {
    if (hierarchyCache && nowMs - hierarchyCache.fetchedAtMs < trajTtlMs) {
      return hierarchyCache.data;
    }
    let data = { parentById: new Map(), childrenByParent: new Map(), swarmIds: new Set() };
    try {
      const loaded = await hierarchyFn();
      if (loaded?.parentById && loaded?.childrenByParent) data = loaded;
    } catch {}
    hierarchyCache = { fetchedAtMs: nowMs, data };
    return data;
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
      hierarchyCache = null;
      trajCache.clear();
      usageCache.clear();
      speedCache.clear();
    }

    const [quotaState, conversations, hierarchy] = await Promise.all([
      getQuotaState(Boolean(forceQuota), nowMs),
      getConversationList(nowMs),
      getHierarchy(nowMs),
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

    const agentTree = buildAgentTree(activeConv, conversations, hierarchy);
    if (agentTree) {
      await Promise.all(
        agentTree.nodes.map(async (node) => {
          try {
            const nodeTel =
              node.id === activeConv?.id
                ? telemetry
                : analyzeTrajectory(await getTrajectoryRaw(node.id, nowMs), quotaState.catalog);
            const latest = nodeTel?.latest;
            node.contextUsedTokens = latest?.contextTokens || 0;
            node.contextLimit = latest?.budgetTokens || 0;
            node.contextPct = latest?.hasModelResponse ? (latest.contextPct ?? null) : null;
            node.statusLevel = latest?.statusLevel || 'safe';
          } catch {}
        })
      );
    }

    return {
      fetchedAt: new Date(nowMs).toISOString(),
      quotaFetchedAt: new Date(quotaState.fetchedAtMs).toISOString(),
      quotaAgeSec: Math.max(0, Math.floor((nowMs - quotaState.fetchedAtMs) / 1000)),
      quotaCached: quotaState.cached,
      lsAddress: String(lsAddr || ''),
      conversations,
      activeConversation: activeConv,
      agentTree,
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

    const candidates = [];
    for (let i = 0; i < conversations.length; i++) {
      const c = conversations[i];
      const modMs = c.lastModifiedTime ? fastIsoMs(c.lastModifiedTime) : NaN;
      if (!Number.isFinite(modMs) || modMs >= cutoffMs) {
        candidates.push(c);
      }
    }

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
