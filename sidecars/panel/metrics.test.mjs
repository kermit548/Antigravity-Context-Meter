import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SUPPORTED_LOCALES,
  buildOverlayLabels,
  detectAntigravityAppLocale,
  formatMessage,
  loadLocaleCatalog,
  normalizeLocale,
  normalizeLocalePref,
  resolveEffectiveLocale,
} from './i18n.mjs';
import {
  USAGE_WINDOWS_MS,
  aggregateModelUsage,
  aggregateSpeedAnalysis,
  aggregateUsageHeatmap,
  analyzeContextBreakdown,
  analyzeTrajectory,
  buildAgentTree,
  callLsRpc,
  computeMedian,
  createStandaloneTicketStore,
  createTelemetryService,
  estimateModelCostUsd,
  estimateTextTokens,
  extractUsageSteps,
  isStrictLoopbackAddress,
  matchesLengthBucket,
  parseModelFamilyAndTier,
  parseModelsCatalog,
  parseQuotaSummary,
  resolveActiveConversation,
  resolveTrackedQuota,
} from './metrics.mjs';
import { MODEL_PRICING_RULES, findModelPricingRule } from '../raw.js';

test('isStrictLoopbackAddress accepts loopback host:port and rejects remote hosts', () => {
  assert.equal(isStrictLoopbackAddress('localhost:54247'), true);
  assert.equal(isStrictLoopbackAddress('127.0.0.1:5387'), true);
  assert.equal(isStrictLoopbackAddress('[::1]:5387'), true);
  assert.equal(isStrictLoopbackAddress('::1:5387'), true);

  assert.equal(isStrictLoopbackAddress('cloudcode-pa.googleapis.com:443'), false);
  assert.equal(isStrictLoopbackAddress('192.168.1.1:80'), false);
  assert.equal(isStrictLoopbackAddress('example.com'), false);
  assert.equal(isStrictLoopbackAddress('http://127.0.0.1:5387'), false);
  assert.equal(isStrictLoopbackAddress('127.0.0.1:99999'), false);
  assert.equal(isStrictLoopbackAddress(''), false);
});

test('callLsRpc rejects non-allowlisted methods and non-loopback addresses', async () => {
  await assert.rejects(
    () => callLsRpc('SetCloudCodeURL', {}, { lsAddr: '127.0.0.1:5387', csrfToken: 't' }),
    /not allowlisted/
  );
  await assert.rejects(
    () =>
      callLsRpc(
        'GetUserStatus',
        {},
        { lsAddr: 'cloudcode-pa.googleapis.com:443', csrfToken: 't' }
      ),
    /non-loopback/
  );
});

test('parseModelsCatalog and parseQuotaSummary extract limits and pools accurately', () => {
  const modelsRes = {
    response: {
      models: {
        'gemini-4-neon-high': {
          displayName: 'Gemini 4 Neon (High)',
          maxTokens: 1048576,
          model: 'MODEL_PLACEHOLDER_M532',
          quotaInfo: { remainingFraction: 0.8855, resetTime: '2026-12-01T05:00:39Z' },
          modelExperiments: {
            experiments: {
              CASCADE_USE_EXPERIMENT_CHECKPOINTER: {
                stringValue: JSON.stringify({ max_token_limit: '512000' }),
              },
            },
          },
        },
      },
    },
  };

  const statusRes = {
    userStatus: {
      name: 'Kermit',
      userTier: { name: 'Google AI Pro' },
      cascadeModelConfigData: { clientModelConfigs: [] },
    },
  };

  const quotaRes = {
    response: {
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [
            {
              bucketId: 'gemini-weekly',
              displayName: 'Weekly Limit Remaining',
              window: 'weekly',
              remainingFraction: 0.7853,
              resetTime: '2026-12-03T07:57:31Z',
            },
            {
              bucketId: 'gemini-5h',
              displayName: 'Five Hour Limit Remaining',
              window: '5h',
              remainingFraction: 0.91114,
              resetTime: '2026-12-01T05:00:39Z',
            },
          ],
        },
      ],
    },
  };

  const catalog = parseModelsCatalog(modelsRes, statusRes);
  assert.equal(catalog.MODEL_PLACEHOLDER_M532.displayName, 'Gemini 4 Neon (High)');
  assert.equal(catalog.MODEL_PLACEHOLDER_M532.compactLimit, 512000);
  assert.equal(catalog.MODEL_PLACEHOLDER_M532.maxTokens, 1048576);

  const quota = parseQuotaSummary(quotaRes, statusRes);
  assert.equal(quota.planName, 'Google AI Pro');
  assert.equal(quota.tightestRemainingPct, 78.5);
  assert.equal(quota.tightestWindow, 'weekly');
  assert.equal(quota.groups[0].buckets[1].remainingPct, 91.1);
});

test('analyzeTrajectory coerces string tokens, computes TPS/TTFT/cache hit and status level', () => {
  const catalog = {
    MODEL_PLACEHOLDER_M532: {
      displayName: 'Gemini 4 Neon (High)',
      compactLimit: 512000,
      maxTokens: 1048576,
    },
  };

  const traj = {
    trajectory: {
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: {} },
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            createdAt: '2026-12-01T02:00:00.000Z',
            viewableAt: '2026-12-01T02:00:02.000Z',
            finishedGeneratingAt: '2026-12-01T02:00:06.000Z',
            modelUsage: {
              model: 'MODEL_PLACEHOLDER_M532',
              inputTokens: '10000',
              cacheReadTokens: '90000',
              outputTokens: '400',
              thinkingOutputTokens: '100',
              responseOutputTokens: '300',
            },
          },
        },
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            createdAt: '2026-12-01T02:01:00.000Z',
            viewableAt: '2026-12-01T02:01:01.500Z',
            finishedGeneratingAt: '2026-12-01T02:01:06.500Z',
            modelUsage: {
              model: 'MODEL_PLACEHOLDER_M532',
              inputTokens: '5000',
              cacheReadTokens: '145000',
              outputTokens: '500',
              thinkingOutputTokens: '150',
              responseOutputTokens: '350',
            },
          },
        },
      ],
    },
  };

  const result = analyzeTrajectory(traj, catalog);
  assert.equal(result.latest.contextTokens, 150000);
  assert.equal(result.latest.cacheHitPct, 96.7);
  assert.equal(result.latest.ttftSec, 1.5);
  assert.equal(result.latest.tps, 100);
  assert.equal(result.latest.statusLevel, 'danger');
  assert.equal(result.latest.contextPct, 29.3);

  assert.equal(result.sessionTotals.stepCount, 2);
  assert.equal(result.sessionTotals.uncachedInput, 15000);
  assert.equal(result.sessionTotals.cacheRead, 235000);
  assert.equal(result.sessionTotals.output, 900);
  assert.equal(result.sessionTotals.avgTps, 100);
  assert.equal(result.sessionTotals.avgTtftSec, 1.75);
});

test('createTelemetryService enforces 60s quota TTL and 5s manual cooldown', async () => {
  let now = 1_000_000;
  const counts = {};
  const mockRpc = async (method) => {
    counts[method] = (counts[method] || 0) + 1;
    if (method === 'RetrieveUserQuotaSummary') return { response: { groups: [] } };
    if (method === 'GetAvailableModels') return { response: { models: {} } };
    if (method === 'GetUserStatus') return { userStatus: {} };
    if (method === 'GetAllCascadeTrajectories') {
      return {
        trajectorySummaries: {
          c1: { summary: 'Test', stepCount: 1, lastModifiedTime: '2026-12-01T00:00:00Z' },
        },
      };
    }
    if (method === 'GetCascadeTrajectory') return { trajectory: { steps: [] } };
    throw new Error(`Unexpected ${method}`);
  };

  const svc = createTelemetryService({
    rpcFn: mockRpc,
    nowFn: () => now,
    lsAddr: '127.0.0.1:5387',
    csrfToken: 'x',
  });

  const s1 = await svc.getSnapshot({ cascadeId: 'c1' });
  assert.equal(s1.quotaCached, false);
  assert.equal(counts.RetrieveUserQuotaSummary, 1);

  // Within 60s TTL -> cached even if normal poll repeats
  now += 10_000;
  const s2 = await svc.getSnapshot({ cascadeId: 'c1' });
  assert.equal(s2.quotaCached, true);
  assert.equal(counts.RetrieveUserQuotaSummary, 1);

  // Manual forceQuota within 5s of previous fetch -> blocked by cooldown
  now = 1_003_000;
  const s3 = await svc.getSnapshot({ cascadeId: 'c1', forceQuota: true });
  assert.equal(s3.quotaCached, true);
  assert.equal(counts.RetrieveUserQuotaSummary, 1);

  // Manual forceQuota after 5s cooldown -> refreshes quota
  now = 1_006_000;
  const s4 = await svc.getSnapshot({ cascadeId: 'c1', forceQuota: true });
  assert.equal(s4.quotaCached, false);
  assert.equal(counts.RetrieveUserQuotaSummary, 2);

  // Past 60s TTL -> auto refreshes quota
  now = 1_070_000;
  const s5 = await svc.getSnapshot({ cascadeId: 'c1' });
  assert.equal(s5.quotaCached, false);
  assert.equal(counts.RetrieveUserQuotaSummary, 3);
});

test('resolveActiveConversation follows explicit ID, windowTitle, running conv, and forceQuota busts traj cache', async () => {
  const convs = [
    { id: 'c2', title: 'Rpage 資料更新', status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-12-02T04:10:00Z' },
    { id: 'c1', title: 'AI Agent Token 效能極限', status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedTime: '2026-12-02T04:05:00Z' },
  ];

  // Explicit requestedId wins
  assert.equal(resolveActiveConversation(convs, { requestedId: 'c2' }).id, 'c2');
  // Window title substring wins when no requestedId
  assert.equal(
    resolveActiveConversation(convs, { windowTitle: 'Antigravity - Rpage 資料更新' }).id,
    'c2'
  );
  // Running conversation beats idle newer panel heartbeat
  assert.equal(
    resolveActiveConversation(convs, { lastPanelCascadeId: 'c2', lastPanelSeenAt: Date.parse('2026-12-02T04:00:00Z') }).id,
    'c1'
  );

  // forceQuota busts trajectory cache even within trajTtlMs (2s)
  let now = 2_000_000;
  let trajCalls = 0;
  let listCalls = 0;
  const svc = createTelemetryService({
    nowFn: () => now,
    lsAddr: '127.0.0.1:5387',
    csrfToken: 'x',
    rpcFn: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') return { response: { groups: [] } };
      if (method === 'GetAvailableModels') return { response: { models: {} } };
      if (method === 'GetUserStatus') return { userStatus: {} };
      if (method === 'GetAllCascadeTrajectories') {
        listCalls++;
        return { trajectorySummaries: { c1: { summary: 'A', stepCount: 1, lastModifiedTime: '2026-12-02T04:00:00Z' } } };
      }
      if (method === 'GetCascadeTrajectory') {
        trajCalls++;
        return { trajectory: { steps: [] } };
      }
      throw new Error(method);
    },
  });

  await svc.getSnapshot({ cascadeId: 'c1', source: 'panel' });
  assert.equal(listCalls, 1);
  assert.equal(trajCalls, 1);

  now += 500; // within 2s trajTtlMs
  await svc.getSnapshot({ source: 'overlay' });
  assert.equal(listCalls, 1);
  assert.equal(trajCalls, 1);

  await svc.getSnapshot({ source: 'overlay', forceQuota: true });
  assert.equal(listCalls, 2);
  assert.equal(trajCalls, 2);
});

test('extractUsageSteps and aggregateModelUsage filter by time window and sort descending by totalTokens', () => {
  const nowMs = Date.parse('2026-12-05T00:00:00Z');
  const catalog = {
    M_NEON: { displayName: 'Gemini 4 Neon (High)' },
    M_OPUS: { displayName: 'Claude Opus' },
  };

  const convA = extractUsageSteps({
    trajectory: {
      steps: [
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            createdAt: '2026-12-04T22:00:00Z', // 2h ago (in 5h, 24h, 7d)
            modelUsage: { model: 'M_NEON', inputTokens: '1000', cacheReadTokens: '4000', outputTokens: '500' },
          },
        },
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            createdAt: '2026-12-04T12:00:00Z', // 12h ago (in 24h, 7d only)
            modelUsage: { model: 'M_OPUS', inputTokens: '2000', cacheReadTokens: '8000', outputTokens: '1000' },
          },
        },
      ],
    },
  });

  const convB = extractUsageSteps({
    trajectory: {
      steps: [
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            createdAt: '2026-12-01T00:00:00Z', // 4d ago (in 7d only)
            modelUsage: { model: 'M_NEON', inputTokens: '5000', cacheReadTokens: '15000', outputTokens: '2000' },
          },
        },
      ],
    },
  });

  const r5h = aggregateModelUsage([convA, convB], {
    cutoffMs: nowMs - 5 * 3_600_000,
    nowMs,
    modelCatalog: catalog,
  });
  assert.equal(r5h.totalTokens, 5500);
  assert.equal(r5h.totalCalls, 1);
  assert.equal(r5h.conversationCount, 1);
  assert.equal(r5h.models[0].modelLabel, 'Gemini 4 Neon (High)');
  assert.equal(r5h.models[0].sharePct, 100);

  const r24h = aggregateModelUsage([convA, convB], {
    cutoffMs: nowMs - 24 * 3_600_000,
    nowMs,
    modelCatalog: catalog,
  });
  assert.equal(r24h.totalTokens, 16500);
  assert.equal(r24h.totalCalls, 2);
  assert.equal(r24h.conversationCount, 1);
  assert.equal(r24h.models[0].modelLabel, 'Claude Opus'); // 11000 > 5500
  assert.equal(r24h.models[0].sharePct, 66.7);
  assert.equal(r24h.models[1].modelLabel, 'Gemini 4 Neon (High)');
  assert.equal(r24h.models[1].sharePct, 33.3);

  const r7d = aggregateModelUsage([convA, convB], {
    cutoffMs: nowMs - 7 * 24 * 3_600_000,
    nowMs,
    modelCatalog: catalog,
  });
  assert.equal(r7d.totalTokens, 38500);
  assert.equal(r7d.conversationCount, 2);
  assert.equal(r7d.models[0].modelLabel, 'Gemini 4 Neon (High)'); // 27500 > 11000
  assert.equal(r7d.models[0].calls, 2);
});

test('getUsageDistribution skips old conversations, reuses step cache, and tolerates single RPC failure', async () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  const trajCalls = [];

  const svc = createTelemetryService({
    nowFn: () => now,
    lsAddr: '127.0.0.1:5387',
    csrfToken: 'x',
    rpcFn: async (method, body) => {
      if (method === 'RetrieveUserQuotaSummary') return { response: { groups: [] } };
      if (method === 'GetAvailableModels') {
        return { response: { models: { M1: { model: 'M1', displayName: 'Model One' } } } };
      }
      if (method === 'GetUserStatus') return { userStatus: {} };
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            recentOk: { summary: 'Ok', stepCount: 2, lastModifiedTime: '2026-12-04T23:00:00Z' },
            recentBroken: { summary: 'Err', stepCount: 1, lastModifiedTime: '2026-12-04T22:00:00Z' },
            oldConv: { summary: 'Old', stepCount: 5, lastModifiedTime: '2026-11-01T00:00:00Z' },
          },
        };
      }
      if (method === 'GetCascadeTrajectory') {
        trajCalls.push(body.cascadeId);
        if (body.cascadeId === 'recentBroken') throw new Error('boom');
        return {
          trajectory: {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                metadata: {
                  createdAt: '2026-12-04T23:00:00Z',
                  modelUsage: { model: 'M1', inputTokens: '500', cacheReadTokens: '1500', outputTokens: '200' },
                },
              },
            ],
          },
        };
      }
      throw new Error(method);
    },
  });

  const d24 = await svc.getUsageDistribution({ window: '24h' });
  assert.equal(d24.cached, false);
  assert.equal(d24.skippedConversations, 1);
  assert.equal(d24.totalTokens, 2200);
  assert.equal(d24.models[0].modelLabel, 'Model One');
  assert.equal(trajCalls.includes('oldConv'), false);

  // Switching to 5h reuses convStepsCache for recentOk (no redundant RPC for recentOk)
  const callsBefore5h = trajCalls.filter((id) => id === 'recentOk').length;
  const d5 = await svc.getUsageDistribution({ window: '5h' });
  const callsAfter5h = trajCalls.filter((id) => id === 'recentOk').length;
  assert.equal(callsBefore5h, 1);
  assert.equal(callsAfter5h, 1);
  assert.equal(d5.totalTokens, 2200);

  const d30 = await svc.getUsageDistribution({ window: '30d' });
  assert.equal(d30.window, '30d');
  assert.equal(d30.totalTokens, 2200);
});

test('resolveTrackedQuota and setTrackedBucketId support auto, pinned bucket, and fallback', async () => {
  const quota = {
    tightestRemainingPct: 11.4,
    tightestWindow: 'weekly',
    tightestBucketId: 'claude-weekly',
    groups: [
      {
        displayName: 'Gemini Models',
        buckets: [
          { bucketId: 'gemini-weekly', displayName: 'Weekly', window: 'weekly', remainingPct: 67.8 },
          { bucketId: 'gemini-5h', displayName: '5h', window: '5h', remainingPct: 68.8 },
        ],
      },
      {
        displayName: 'Claude and GPT models',
        buckets: [
          { bucketId: 'claude-weekly', displayName: 'Weekly', window: 'weekly', remainingPct: 11.4 },
        ],
      },
    ],
  };

  const auto = resolveTrackedQuota(quota, '');
  assert.equal(auto.isAuto, true);
  assert.equal(auto.fallbackUsed, false);
  assert.equal(auto.bucketId, 'claude-weekly');
  assert.equal(auto.remainingPct, 11.4);

  const pinned = resolveTrackedQuota(quota, 'gemini-5h');
  assert.equal(pinned.isAuto, false);
  assert.equal(pinned.fallbackUsed, false);
  assert.equal(pinned.groupName, 'Gemini Models');
  assert.equal(pinned.remainingPct, 68.8);

  const missing = resolveTrackedQuota(quota, 'nonexistent-bucket');
  assert.equal(missing.isAuto, true);
  assert.equal(missing.fallbackUsed, true);
  assert.equal(missing.remainingPct, 11.4);

  const svc = createTelemetryService({
    lsAddr: '127.0.0.1:5387',
    csrfToken: 'x',
    initialTrackedBucketId: 'gemini-weekly',
    rpcFn: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') {
        return {
          response: {
            groups: [
              {
                displayName: 'Gemini Models',
                buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.678 }],
              },
              {
                displayName: 'Claude and GPT models',
                buckets: [{ bucketId: 'claude-weekly', window: 'weekly', remainingFraction: 0.114 }],
              },
            ],
          },
        };
      }
      if (method === 'GetAvailableModels') return { response: { models: {} } };
      if (method === 'GetUserStatus') return { userStatus: {} };
      if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: {} };
      throw new Error(method);
    },
  });

  const s1 = await svc.getSnapshot({});
  assert.equal(s1.quota.trackedBucketId, 'gemini-weekly');
  assert.equal(s1.quota.tracked.remainingPct, 67.8);

  svc.setTrackedBucketId('');
  const s2 = await svc.getSnapshot({});
  assert.equal(s2.quota.trackedBucketId, '');
  assert.equal(s2.quota.tracked.remainingPct, 11.4);
});

test('estimateModelCostUsd calculates official API USD cost and returns null for unknown models', () => {
  // Gemini 4 Neon: input $3.00, cache $0.15, output $15.00 per 1M
  const neonUsd = estimateModelCostUsd({
    modelLabel: 'Gemini 4 Neon (High)',
    inputTokens: 1_000_000,
    cacheReadTokens: 2_000_000,
    outputTokens: 100_000,
  });
  assert.equal(neonUsd, 4.8); // 3.00 + 0.30 + 1.50

  // Gemini 4 Hydrogen: input $1.50, cache $0.075, output $7.50 per 1M
  const hydrogenUsd = estimateModelCostUsd({
    modelLabel: 'Gemini 4 Hydrogen (Medium)',
    inputTokens: 500_000,
    cacheReadTokens: 1_000_000,
    outputTokens: 100_000,
  });
  assert.equal(hydrogenUsd, 1.575); // 0.75 + 0.075 + 0.75

  // Unknown model returns null
  assert.equal(
    estimateModelCostUsd({ modelLabel: 'Custom Local Model', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 500 }),
    null
  );
});

test('parseModelsCatalog and aggregateModelUsage fall back to raw.js for removed models while live catalog wins', () => {
  const catalog = parseModelsCatalog({
    response: {
      models: {
        custom: { model: 'MODEL_PLACEHOLDER_M319', displayName: 'Live Override 3.8' },
      },
    },
  });
  assert.equal(catalog.MODEL_PLACEHOLDER_M319.displayName, 'Live Override 3.8');
  assert.equal(catalog.MODEL_PLACEHOLDER_M417.displayName, 'Gemini 4 Argon (High)');

  const nowMs = Date.parse('2026-12-09T10:00:00.000Z');
  const agg = aggregateModelUsage(
    [[
      { ts: nowMs - 1000, modelId: 'MODEL_PLACEHOLDER_M320', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 200 },
      { ts: nowMs - 500, modelId: 'MODEL_PLACEHOLDER_M417', inputTokens: 2000, cacheReadTokens: 0, outputTokens: 500 },
    ]],
    { cutoffMs: nowMs - 60_000, nowMs, modelCatalog: {} }
  );
  assert.equal(agg.models[0].modelLabel, 'Gemini 4 Argon (High)');
  assert.equal(agg.models[1].modelLabel, 'Gemini 3.8 Flash (Low)');
  assert.ok(agg.models[0].estimatedCostUsd > 0);
  assert.ok(agg.models[1].estimatedCostUsd > 0);

  // Verify newly added Gemini 3.x / 2.5 Flash-Lite rules and image exclusion
  assert.equal(
    estimateModelCostUsd({ modelLabel: 'Gemini 3.8 Flash (Medium)', inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 }),
    4.575 // 0.75 + 0.075 + 3.75
  );
  assert.equal(
    estimateModelCostUsd({ modelLabel: 'Gemini 3.1 Flash Lite', inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 }),
    1.775 // 0.25 + 0.025 + 1.50
  );
  assert.equal(
    estimateModelCostUsd({ modelLabel: 'Gemini 3.1 Flash Image', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 100_000 }),
    null
  );

  // Forced display overrides for tiered Hydrogen & aliased Flash Lite models beat live catalog labels
  const tieredCatalog = parseModelsCatalog({
    response: {
      models: {
        'gemini-4-hydrogen-high': { model: 'MODEL_PLACEHOLDER_M525', displayName: 'Gemini 4 Hydrogen (High)' },
        'gemini-4-hydrogen-tiered-high': { model: 'MODEL_PLACEHOLDER_M530', displayName: 'Gemini 4 Hydrogen (High)' },
        'gemini-4-hydrogen-tiered-xhigh': { model: 'MODEL_PLACEHOLDER_M531', displayName: 'Gemini 4 Hydrogen (XHigh)' },
        'gemini-3.5-flash-lite': { model: 'MODEL_PLACEHOLDER_M198', displayName: 'Gemini 3.5 Flash Lite' },
        'gemini-2.5-flash': { model: 'MODEL_GOOGLE_GEMINI_2_5_FLASH', displayName: 'Gemini 3.5 Flash Lite' },
        'gemini-2.5-flash-lite': { model: 'MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE', displayName: 'Gemini 3.5 Flash Lite' },
        'gemini-2.5-flash-thinking': { model: 'MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING', displayName: 'Gemini 3.5 Flash Lite' },
      },
    },
  });
  assert.equal(tieredCatalog.MODEL_PLACEHOLDER_M525.displayName, 'Gemini 4 Hydrogen (High)');
  assert.equal(tieredCatalog.MODEL_PLACEHOLDER_M530.displayName, 'Gemini 4 Hydrogen (High - Tiered)');
  assert.equal(tieredCatalog.MODEL_PLACEHOLDER_M531.displayName, 'Gemini 4 Hydrogen (XHigh - Tiered)');
  assert.equal(tieredCatalog.MODEL_PLACEHOLDER_M198.displayName, 'Gemini 3.5 Flash Lite');
  assert.equal(tieredCatalog.MODEL_GOOGLE_GEMINI_2_5_FLASH.displayName, 'Gemini 3.5 Flash Lite (2.5 Flash)');
  assert.equal(tieredCatalog.MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE.displayName, 'Gemini 3.5 Flash Lite (2.5 Lite)');
  assert.equal(tieredCatalog.MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING.displayName, 'Gemini 3.5 Flash Lite (2.5 Thinking)');

  const tieredUsd = estimateModelCostUsd({
    modelId: 'MODEL_PLACEHOLDER_M530',
    modelLabel: 'Gemini 4 Hydrogen (High - Tiered)',
    inputTokens: 500_000,
    cacheReadTokens: 1_000_000,
    outputTokens: 100_000,
  });
  assert.equal(tieredUsd, 1.575);
});

test('createStandaloneTicketStore enforces single-use exchange, TTL expiry, and session cap', () => {
  let now = 10_000;
  let seq = 0;
  const store = createStandaloneTicketStore({
    ttlMs: 30_000,
    nowFn: () => now,
    tokenFn: () => `tok-${++seq}`,
    maxSessions: 2,
  });

  const { ticket, expiresInMs } = store.issueTicket();
  assert.equal(expiresInMs, 30_000);
  const s1 = store.exchangeTicket(ticket);
  assert.ok(s1);
  assert.equal(store.isValidSession(s1), true);
  assert.equal(store.exchangeTicket(ticket), null);

  const expired = store.issueTicket().ticket;
  now += 31_000;
  assert.equal(store.exchangeTicket(expired), null);

  const s2 = store.exchangeTicket(store.issueTicket().ticket);
  const s3 = store.exchangeTicket(store.issueTicket().ticket);
  assert.equal(store.isValidSession(s1), false);
  assert.equal(store.isValidSession(s2), true);
  assert.equal(store.isValidSession(s3), true);
});

test('USAGE_WINDOWS_MS includes 14d and getUsageDistribution filters 14d window accurately', async () => {
  assert.equal(USAGE_WINDOWS_MS['14d'], 14 * 24 * 3_600_000);
  const now = Date.parse('2026-12-20T00:00:00Z');
  const svc = createTelemetryService({
    nowFn: () => now,
    lsAddr: '127.0.0.1:5387',
    csrfToken: 'x',
    rpcFn: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') return { response: { groups: [] } };
      if (method === 'GetAvailableModels') return { response: { models: {} } };
      if (method === 'GetUserStatus') return { userStatus: {} };
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            c1: { summary: 'Mixed', stepCount: 2, lastModifiedTime: '2026-12-19T00:00:00Z' },
          },
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          trajectory: {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                metadata: {
                  createdAt: '2026-12-10T00:00:00Z',
                  modelUsage: { model: 'M1', inputTokens: '100', cacheReadTokens: '400', outputTokens: '50' },
                },
              },
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                metadata: {
                  createdAt: '2026-12-01T00:00:00Z',
                  modelUsage: { model: 'M1', inputTokens: '1000', cacheReadTokens: '2000', outputTokens: '500' },
                },
              },
            ],
          },
        };
      }
      throw new Error(method);
    },
  });

  const d14 = await svc.getUsageDistribution({ window: '14d' });
  assert.equal(d14.window, '14d');
  assert.equal(d14.totalTokens, 550);
  assert.equal(d14.totalCalls, 1);
});

test('computeMedian and matchesLengthBucket handle edge cases and bucket boundaries', () => {
  assert.equal(computeMedian([3, 1, 2]), 2);
  assert.equal(computeMedian([4, 1, 3, 2]), 2.5);
  assert.equal(computeMedian([null, undefined, NaN, '', 10, 20, false]), 15);
  assert.equal(computeMedian([]), null);
  assert.equal(computeMedian([null, NaN]), null);

  assert.equal(matchesLengthBucket(499, 'short'), true);
  assert.equal(matchesLengthBucket(500, 'short'), false);
  assert.equal(matchesLengthBucket(500, 'medium'), true);
  assert.equal(matchesLengthBucket(2000, 'medium'), true);
  assert.equal(matchesLengthBucket(2001, 'medium'), false);
  assert.equal(matchesLengthBucket(2001, 'long'), true);
  assert.equal(matchesLengthBucket(0, 'all'), true);
});

test('extractUsageSteps produces speed fields consistent with analyzeTrajectory', () => {
  const traj = {
    trajectory: {
      steps: [
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            createdAt: '2026-12-20T01:00:00.000Z',
            viewableAt: '2026-12-20T01:00:02.000Z',
            finishedGeneratingAt: '2026-12-20T01:00:07.000Z',
            modelUsage: {
              model: 'MODEL_PLACEHOLDER_M532',
              inputTokens: '1000',
              cacheReadTokens: '9000',
              outputTokens: '500',
              thinkingOutputTokens: '120',
            },
          },
        },
      ],
    },
  };
  const analyzed = analyzeTrajectory(traj, {});
  const extracted = extractUsageSteps(traj, {});
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].ttftMs, 2000);
  assert.equal(extracted[0].ttftMs / 1000, analyzed.latest.ttftSec);
  assert.equal(extracted[0].totalDurationMs, 7000);
  assert.equal(extracted[0].tps, analyzed.latest.tps);
  assert.equal(extracted[0].thinkingTokens, analyzed.latest.thinkingTokens);
});

test('aggregateSpeedAnalysis computes byDate baseline deltas, strict byRoute IDs, and byThinkingTier families', () => {
  const nowMs = Date.parse('2026-12-25T10:00:00Z');
  const catalog = {
    MODEL_PLACEHOLDER_M525: { displayName: 'Gemini 4 Hydrogen (High)' },
    MODEL_PLACEHOLDER_M530: { displayName: 'Gemini 4 Hydrogen (High - Tiered)' },
    MODEL_PLACEHOLDER_M526: { displayName: 'Gemini 4 Hydrogen (Medium)' },
    MODEL_PLACEHOLDER_M527: { displayName: 'Gemini 4 Hydrogen (Low)' },
    MODEL_PLACEHOLDER_M470: { displayName: 'Nano Banana 3' },
  };
  const steps = [
    ...Array.from({ length: 5 }, (_, i) => ({
      ts: nowMs - (i + 1) * 60_000,
      modelId: 'MODEL_PLACEHOLDER_M525',
      outputTokens: 600,
      thinkingTokens: 100,
      ttftMs: 2000,
      totalDurationMs: 6000,
      tps: 150,
    })),
    {
      ts: nowMs - 2 * 86_400_000,
      modelId: 'MODEL_PLACEHOLDER_M525',
      outputTokens: 600,
      thinkingTokens: 100,
      ttftMs: 1000,
      totalDurationMs: 5000,
      tps: 100,
    },
    {
      ts: nowMs - 30_000,
      modelId: 'MODEL_PLACEHOLDER_M530',
      outputTokens: 600,
      thinkingTokens: 120,
      ttftMs: 1500,
      totalDurationMs: 4500,
      tps: 200,
    },
    {
      ts: nowMs - 40_000,
      modelId: 'MODEL_PLACEHOLDER_M526',
      outputTokens: 600,
      thinkingTokens: 60,
      ttftMs: 900,
      totalDurationMs: 3000,
      tps: 180,
    },
    {
      ts: nowMs - 50_000,
      modelId: 'MODEL_PLACEHOLDER_M527',
      outputTokens: 600,
      thinkingTokens: 20,
      ttftMs: 500,
      totalDurationMs: 2000,
      tps: 220,
    },
    {
      ts: nowMs - 60_000,
      modelId: 'MODEL_PLACEHOLDER_M470',
      outputTokens: 600,
      thinkingTokens: 0,
      ttftMs: 800,
      totalDurationMs: 3500,
      tps: 140,
    },
  ];

  assert.deepEqual(parseModelFamilyAndTier('MODEL_PLACEHOLDER_M530', 'Gemini 4 Hydrogen (High - Tiered)'), {
    family: 'Gemini Hydrogen',
    tier: 'High',
  });
  assert.deepEqual(parseModelFamilyAndTier('MODEL_PLACEHOLDER_M470', 'Nano Banana 3'), {
    family: 'Nano Banana 3',
    tier: '未標示',
  });

  const res = aggregateSpeedAnalysis([steps], {
    cutoffMs: nowMs - 7 * 86_400_000,
    nowMs,
    baselineCutoffMs: nowMs - 7 * 86_400_000,
    modelCatalog: catalog,
    lengthBucket: 'medium',
    tzOffsetMin: 0,
    window: '7d',
  });

  assert.equal(res.byDate.selectedModelId, 'MODEL_PLACEHOLDER_M525');
  assert.equal(res.byDate.rows.length, 2);
  assert.equal(res.byDate.rows[0].isInsufficient, false);
  assert.equal(res.byDate.rows[1].isInsufficient, true);
  assert.equal(res.byDate.todayVsBaseline.ttftDeltaPct, 0);

  const routeIds = res.byRoute.map((r) => r.modelId);
  assert.equal(routeIds.includes('MODEL_PLACEHOLDER_M525'), true);
  assert.equal(routeIds.includes('MODEL_PLACEHOLDER_M530'), true);
  const tieredRoute = res.byRoute.find((r) => r.modelId === 'MODEL_PLACEHOLDER_M530');
  assert.equal(tieredRoute.shortModelId, 'M530');

  const hGroup = res.byThinkingTier.groups.find((g) => g.family === 'Gemini Hydrogen');
  assert.deepEqual(
    hGroup.tiers.map((t) => t.tier),
    ['Low', 'Medium', 'High']
  );
  const nanoGroup = res.byThinkingTier.groups.find((g) => g.family === 'Nano Banana 3');
  assert.equal(nanoGroup.tiers[0].tier, '未標示');
});

test('analyzeContextBreakdown supports generatorMetadata, steps fallback, calibration, and edge cases', () => {
  assert.equal(estimateTextTokens(''), 0);
  assert.ok(estimateTextTokens('繁體中文測試') > 0);
  assert.ok(estimateTextTokens('Hello world!') > 0);

  const emptyBd = analyzeContextBreakdown(null, { contextUsedTokens: 0, thinkingTokens: 0 });
  assert.equal(emptyBd.categories.length, 10);
  assert.equal(emptyBd.baseTokens, 0);
  assert.equal(emptyBd.dynamicTokens, 0);
  assert.equal(emptyBd.categories.find((c) => c.key === 'toolDefs').children.length, 2);
  assert.equal(emptyBd.categories.find((c) => c.key === 'toolResults').children.length, 2);

  const gmTraj = {
    trajectory: {
      steps: [
        { type: 'CORTEX_STEP_TYPE_CHECKPOINT', checkpoint: { sessionSummary: 'sum' } },
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'hi' } },
        { type: 'CORTEX_STEP_TYPE_GENERIC', metadata: { toolCall: { name: 'read_file' } } },
        { type: 'CORTEX_STEP_TYPE_GENERIC', metadata: { toolCall: { name: 'run_command' } } },
        { type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE', systemMessage: { message: 'hook' } },
      ],
      generatorMetadata: [
        {
          chatModel: {
            chatStartMetadata: {
              contextWindowMetadata: {
                tokenBreakdown: {
                  groups: [
                    { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 500 },
                    { type: 'TOKEN_TYPE_TOOLS', numTokens: 1000 },
                    { type: 'TOKEN_TYPE_MCP_TOOLS', numTokens: 200 },
                    { type: 'TOKEN_TYPE_RULES', numTokens: 300 },
                    { type: 'TOKEN_TYPE_SKILLS', numTokens: 400 },
                    { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 2600 },
                  ],
                },
              },
            },
            messagePrompts: [
              { stepIdx: 0, numTokens: 1000, source: 'CHAT_MESSAGE_SOURCE_USER' },
              { stepIdx: 1, numTokens: 200, source: 'CHAT_MESSAGE_SOURCE_USER' },
              { stepIdx: 2, numTokens: 600, source: 'CHAT_MESSAGE_SOURCE_TOOL' },
              { stepIdx: 3, numTokens: 500, source: 'CHAT_MESSAGE_SOURCE_TOOL' },
              { stepIdx: 4, numTokens: 300, source: 'CHAT_MESSAGE_SOURCE_USER' },
            ],
          },
        },
      ],
    },
  };

  const scaled = analyzeContextBreakdown(gmTraj, { contextUsedTokens: 4000, thinkingTokens: 200 });
  assert.equal(scaled.source, 'generator_metadata');
  assert.equal(scaled.scaledDown, true);
  assert.equal(scaled.baseTokens + scaled.dynamicTokens, 4000);
  assert.equal(Math.round((scaled.basePct + scaled.dynamicPct) * 10) / 10, 100);
  const td = scaled.categories.find((c) => c.key === 'toolDefs');
  assert.equal(td.children[0].tokens + td.children[1].tokens, td.tokens);
  const tr = scaled.categories.find((c) => c.key === 'toolResults');
  assert.equal(tr.children[0].tokens + tr.children[1].tokens, tr.tokens);
  assert.ok(scaled.categories.find((c) => c.key === 'thinking').tokens > 0);

  const fallbackTraj = {
    trajectory: {
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'old before checkpoint' } },
        { type: 'CORTEX_STEP_TYPE_CHECKPOINT', checkpoint: { sessionSummary: 'summary text here' } },
        { type: 'CORTEX_STEP_TYPE_VIEW_FILE', viewFile: { absolutePathUri: 'file:///a/SKILL.md', isSkillFile: true, content: 'skill body' } },
        { type: 'CORTEX_STEP_TYPE_VIEW_FILE', viewFile: { absolutePathUri: 'file:///a/index.js', content: 'console.log(1);' } },
        { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', runCommand: { commandLine: 'ls', combinedOutput: { full: 'file1 file2' } } },
        { type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE', systemMessage: { message: 'background task done' } },
      ],
    },
  };

  const residual = analyzeContextBreakdown(fallbackTraj, { contextUsedTokens: 10000, thinkingTokens: 0 });
  assert.equal(residual.source, 'steps_estimate');
  assert.equal(residual.scaledDown, false);
  assert.ok(residual.residualTokens > 0);
  assert.equal(residual.baseTokens + residual.dynamicTokens, 10000);
  assert.equal(Math.round((residual.basePct + residual.dynamicPct) * 10) / 10, 100);
  assert.ok(residual.categories.find((c) => c.key === 'skills').tokens > 0);
  assert.ok(residual.categories.find((c) => c.key === 'compactionSummary').tokens > 0);
  assert.ok(residual.categories.find((c) => c.key === 'subagentAndNotices').tokens > 0);
  assert.equal(residual.categories.find((c) => c.key === 'toolDefs').unavailable, true);
  assert.equal(residual.categories.find((c) => c.key === 'thinking').tokens, 0);
});

test('aggregateUsageHeatmap builds 7x12 matrix, median TTFT, ranges, and empty boundary', () => {
  const emptyHm = aggregateUsageHeatmap([], { cutoffMs: 0, nowMs: 1000, tzOffsetMin: 0 });
  assert.equal(emptyHm.dayLabels.length, 7);
  assert.equal(emptyHm.dayLabels[0], '週日');
  assert.equal(emptyHm.dayLabels[6], '週六');
  assert.equal(emptyHm.slotLabels.length, 12);
  assert.equal(emptyHm.matrix.length, 7);
  assert.equal(emptyHm.matrix[0].length, 12);
  assert.deepEqual(emptyHm.ranges.tokens, { min: 0, max: 0 });
  assert.deepEqual(emptyHm.ranges.calls, { min: 0, max: 0 });
  assert.deepEqual(emptyHm.ranges.ttftSec, { min: null, max: null });

  const sun05 = Date.parse('2026-12-20T05:15:00Z');
  const sun05b = Date.parse('2026-12-20T05:45:00Z');
  const sat23 = Date.parse('2026-12-26T23:10:00Z');
  const hm = aggregateUsageHeatmap(
    [[
      { ts: sun05, inputTokens: 100, cacheReadTokens: 400, outputTokens: 50, ttftMs: 1000 },
      { ts: sun05b, inputTokens: 200, cacheReadTokens: 300, outputTokens: 100, ttftMs: 3000 },
      { ts: sat23, inputTokens: 50, cacheReadTokens: 50, outputTokens: 25, ttftMs: null },
    ]],
    { cutoffMs: sun05 - 1000, nowMs: sat23 + 1000, tzOffsetMin: 0 }
  );

  assert.equal(hm.matrix[0][2].calls, 2);
  assert.equal(hm.matrix[0][2].tokens, 1150);
  assert.equal(hm.matrix[0][2].medianTtftSec, 2);
  assert.equal(hm.matrix[6][11].calls, 1);
  assert.equal(hm.matrix[6][11].tokens, 125);
  assert.equal(hm.matrix[6][11].medianTtftSec, null);
  assert.deepEqual(hm.ranges.tokens, { min: 125, max: 1150 });
  assert.deepEqual(hm.ranges.calls, { min: 1, max: 2 });
  assert.deepEqual(hm.ranges.ttftSec, { min: 2, max: 2 });
});

test('getUsageDistribution exposes hasEnoughPeriod and heatmap only for >= 7d windows', async () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const svc = createTelemetryService({
    nowFn: () => now,
    lsAddr: '127.0.0.1:5387',
    csrfToken: 'x',
    rpcFn: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') return { response: { groups: [] } };
      if (method === 'GetAvailableModels') return { response: { models: {} } };
      if (method === 'GetUserStatus') return { userStatus: {} };
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            c1: { summary: 'HM', stepCount: 1, lastModifiedTime: '2026-12-25T11:00:00Z' },
          },
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          trajectory: {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                metadata: {
                  createdAt: '2026-12-25T11:00:00Z',
                  viewableAt: '2026-12-25T11:00:02Z',
                  modelUsage: { model: 'M1', inputTokens: '100', cacheReadTokens: '200', outputTokens: '50' },
                },
              },
            ],
          },
        };
      }
      throw new Error(method);
    },
  });

  const d5h = await svc.getUsageDistribution({ window: '5h' });
  assert.equal(d5h.hasEnoughPeriod, false);
  assert.equal(d5h.heatmap, null);

  const d24h = await svc.getUsageDistribution({ window: '24h' });
  assert.equal(d24h.hasEnoughPeriod, false);
  assert.equal(d24h.heatmap, null);

  const d7d = await svc.getUsageDistribution({ window: '7d' });
  assert.equal(d7d.hasEnoughPeriod, true);
  assert.equal(d7d.heatmap.matrix.length, 7);
  assert.equal(d7d.heatmap.matrix[0].length, 12);
});

test('i18n catalogs have identical non-empty keys across en, zh-TW, and zh-CN', () => {
  const catalogs = Object.fromEntries(SUPPORTED_LOCALES.map((loc) => [loc, loadLocaleCatalog(loc)]));
  const enKeys = Object.keys(catalogs.en).sort();
  assert.ok(enKeys.length >= 150);

  for (const loc of SUPPORTED_LOCALES) {
    const keys = Object.keys(catalogs[loc]).sort();
    assert.deepEqual(keys, enKeys, `Key mismatch in i18n/${loc}.json`);
    for (const k of keys) {
      assert.equal(typeof catalogs[loc][k], 'string', `Non-string value for ${loc}.${k}`);
      assert.ok(catalogs[loc][k].trim().length > 0, `Empty value for ${loc}.${k}`);
    }
  }
});

test('i18n locale normalization, app_storage detection, priority, formatting, and overlay labels', () => {
  assert.equal(normalizeLocale('zh-TW'), 'zh-TW');
  assert.equal(normalizeLocale('zh_HK'), 'zh-TW');
  assert.equal(normalizeLocale('zh-Hant-TW'), 'zh-TW');
  assert.equal(normalizeLocale('zh-CN'), 'zh-CN');
  assert.equal(normalizeLocale('zh-SG'), 'zh-CN');
  assert.equal(normalizeLocale('zh-Hans'), 'zh-CN');
  assert.equal(normalizeLocale('zh'), 'zh-CN');
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('ja-JP'), 'en');
  assert.equal(normalizeLocalePref('zh-TW'), 'zh-TW');
  assert.equal(normalizeLocalePref('fr'), 'auto');

  const dir = mkdtempSync(join(tmpdir(), 'cm-i18n-test-'));
  try {
    const storagePath = join(dir, 'app_storage.json');
    writeFileSync(storagePath, JSON.stringify({ 'agy.locale': 'zh-TW' }), 'utf-8');
    const detectedApp = detectAntigravityAppLocale({ appStoragePath: storagePath, fallbackLocale: 'en-US' });
    assert.deepEqual(detectedApp, { locale: 'zh-TW', source: 'app_storage', raw: 'zh-TW' });

    writeFileSync(storagePath, JSON.stringify({}), 'utf-8');
    const detectedFallback = detectAntigravityAppLocale({ appStoragePath: storagePath, fallbackLocale: 'zh-CN' });
    assert.deepEqual(detectedFallback, { locale: 'zh-CN', source: 'system', raw: 'zh-CN' });

    assert.equal(
      resolveEffectiveLocale({ uiLocalePref: 'en', appLocale: detectedApp, clientLocale: 'zh-CN' }),
      'en'
    );
    assert.equal(
      resolveEffectiveLocale({ uiLocalePref: 'auto', appLocale: detectedApp, clientLocale: 'en-US' }),
      'zh-TW'
    );
    assert.equal(
      resolveEffectiveLocale({ uiLocalePref: 'auto', appLocale: detectedFallback, clientLocale: 'en-US' }),
      'en'
    );
    assert.equal(
      resolveEffectiveLocale({ uiLocalePref: 'auto', appLocale: detectedFallback, clientLocale: '' }),
      'zh-CN'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const enCat = loadLocaleCatalog('en');
  const twCat = loadLocaleCatalog('zh-TW');
  assert.equal(formatMessage({ hi: 'Hello {name}' }, enCat, 'hi', { name: 'AGY' }), 'Hello AGY');
  assert.equal(formatMessage({}, enCat, 'tabs.tab1'), enCat['tabs.tab1']);
  assert.equal(formatMessage({}, {}, 'missing.key'), 'missing.key');

  const ovTw = buildOverlayLabels(twCat, enCat);
  assert.equal(ovTw.quota, twCat['overlay.quota']);
  assert.equal(ovTw.noModelResponse, twCat['overlay.noModelResponse']);
  assert.equal(ovTw.untitledConv, twCat['overlay.untitledConv']);
  assert.equal(ovTw.currentConv, twCat['overlay.currentConv']);
  assert.equal(Object.keys(ovTw.breakdownLabels).length, 10);
  assert.equal(ovTw.breakdownLabels.systemPrompt, twCat['ctx.cat.systemPrompt']);
});

test('parseModelsCatalog clientModelConfigs and findModelPricingRule preserve exact edge-case parity', () => {
  const catalog = parseModelsCatalog(
    {
      response: {
        models: {
          'live-m526': {
            model: 'MODEL_PLACEHOLDER_M526',
            displayName: 'Live Hydrogen Medium',
            maxTokens: 200000,
            quotaInfo: { remainingFraction: 0.9, resetTime: '2026-12-26T00:00:00Z' },
          },
        },
      },
    },
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              modelOrAlias: { model: 'MODEL_PLACEHOLDER_M525' },
              label: 'Custom Client Hydrogen High',
              quotaInfo: { remainingFraction: 0.42, resetTime: '2026-12-26T01:00:00Z' },
            },
            {
              modelOrAlias: { model: 'MODEL_PLACEHOLDER_M530' },
              label: 'Client Hydrogen Tiered High',
              quotaInfo: { remainingFraction: 0.33, resetTime: '2026-12-26T02:00:00Z' },
            },
            {
              modelOrAlias: { model: 'MODEL_PLACEHOLDER_M526' },
              label: 'Should Not Override Live',
              quotaInfo: { remainingFraction: 0.11, resetTime: '2026-12-26T03:00:00Z' },
            },
          ],
        },
      },
    }
  );
  assert.equal(catalog.MODEL_PLACEHOLDER_M525.displayName, 'Custom Client Hydrogen High');
  assert.equal(catalog.MODEL_PLACEHOLDER_M525.remainingFraction, 0.42);
  assert.equal(catalog.MODEL_PLACEHOLDER_M525.resetTime, '2026-12-26T01:00:00Z');
  assert.equal(catalog.MODEL_PLACEHOLDER_M530.displayName, 'Gemini 4 Hydrogen (High - Tiered)');
  assert.equal(catalog.MODEL_PLACEHOLDER_M530.remainingFraction, 0.33);
  assert.equal(catalog.MODEL_PLACEHOLDER_M526.displayName, 'Live Hydrogen Medium');
  assert.equal(catalog.MODEL_PLACEHOLDER_M526.maxTokens, 200000);
  assert.equal(catalog.MODEL_PLACEHOLDER_M526.remainingFraction, 0.9);

  const mixedRule = findModelPricingRule('MODEL_GOOGLE_GEMINI_2_5_FLASH', 'Gemini 2.5 Pro');
  assert.equal(mixedRule, MODEL_PRICING_RULES[11]);
  assert.equal(mixedRule.input, 1.25);

  const ids = [
    'MODEL_GOOGLE_GEMINI_2_5_FLASH',
    'MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE',
    'MODEL_GOOGLE_GEMINI_2_5_PRO',
    'MODEL_PLACEHOLDER_M16',
    'MODEL_PLACEHOLDER_M18',
    'MODEL_PLACEHOLDER_M35',
    'MODEL_PLACEHOLDER_M26',
  ];
  const labels = [
    'Gemini 2.5 Pro',
    'Gemini 2.5 Flash',
    'Gemini 2.5 Flash Lite',
    'Gemini 3 Pro',
    'Gemini 3 Flash',
    'Gemini 3.1 Flash Lite',
    'Gemini 3.5 Flash Lite',
    'Gemini 3.5 Flash',
    'Gemini 3.6 Flash',
    'Gemini 3.8 Flash',
    'Gemini 3.1 Flash Image',
    'Opus 4.6',
    'Sonnet 4.6',
    '',
  ];
  for (const id of ids) {
    for (const label of labels) {
      const key = `${label} ${id}`.toLowerCase();
      const expected = MODEL_PRICING_RULES.find((r) => r.match(key)) || null;
      assert.equal(findModelPricingRule(id, label), expected, `${id} | ${label}`);
    }
  }
});

test('buildAgentTree groups swarm workers and subagents under root conversation', () => {
  const conversations = [
    { id: 'root-1', title: 'Main Chat', isUntitled: false, stepCount: 100, status: '', lastModifiedTime: '' },
    { id: 'sw-1', title: '未命名對話', isUntitled: true, stepCount: 70, status: '', lastModifiedTime: '' },
    { id: 'sw-2', title: '未命名對話', isUntitled: true, stepCount: 50, status: '', lastModifiedTime: '' },
    { id: 'sub-1', title: '未命名對話', isUntitled: true, stepCount: 12, status: '', lastModifiedTime: '' },
    { id: 'solo-1', title: 'Solo Chat', isUntitled: false, stepCount: 20, status: '', lastModifiedTime: '' },
  ];
  const hierarchy = {
    parentById: new Map([
      ['sw-1', 'root-1'],
      ['sw-2', 'root-1'],
      ['sub-1', 'root-1'],
    ]),
    childrenByParent: new Map([
      ['root-1', [
        { id: 'sw-2', agentName: 'parser', nestingDepth: 1, title: '', stepCount: 50 },
        { id: 'sw-1', agentName: 'exporter', nestingDepth: 1, title: '', stepCount: 70 },
        { id: 'sub-1', agentName: 'browser', nestingDepth: 1, title: '', stepCount: 12 },
      ]],
    ]),
    swarmIds: new Set(['sw-1', 'sw-2']),
  };

  assert.equal(buildAgentTree(conversations[4], conversations, hierarchy), null);

  const fromRoot = buildAgentTree(conversations[0], conversations, hierarchy);
  assert.equal(fromRoot.rootId, 'root-1');
  assert.equal(fromRoot.activeId, 'root-1');
  assert.equal(fromRoot.activeRole, 'main');
  assert.equal(fromRoot.nodes.length, 4);
  assert.deepEqual(
    fromRoot.nodes.map((n) => [n.id, n.role, n.index, n.agentName]),
    [
      ['root-1', 'main', 0, ''],
      ['sw-1', 'swarm', 1, 'exporter'],
      ['sw-2', 'swarm', 2, 'parser'],
      ['sub-1', 'subagent', 1, 'browser'],
    ]
  );

  const fromChild = buildAgentTree(conversations[2], conversations, hierarchy);
  assert.equal(fromChild.rootId, 'root-1');
  assert.equal(fromChild.activeId, 'sw-2');
  assert.equal(fromChild.activeRole, 'swarm');
  assert.equal(fromChild.activeAgentName, 'parser');
});

test('getSnapshot enriches agentTree nodes with context usage via hierarchyFn', async () => {
  const trajMap = {
    'root-1': {
      trajectory: {
        steps: [{
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            modelUsage: { model: 'MODEL_PLACEHOLDER_M525', inputTokens: '40000', cacheReadTokens: '60000', outputTokens: '500' },
          },
        }],
      },
    },
    'sw-1': {
      trajectory: {
        steps: [{
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          metadata: {
            modelUsage: { model: 'MODEL_PLACEHOLDER_M525', inputTokens: '20000', cacheReadTokens: '30000', outputTokens: '300' },
          },
        }],
      },
    },
  };
  const service = createTelemetryService({
    lsAddr: '127.0.0.1:1234',
    csrfToken: 't',
    hierarchyFn: () => ({
      parentById: new Map([['sw-1', 'root-1']]),
      childrenByParent: new Map([['root-1', [{ id: 'sw-1', agentName: 'worker1', nestingDepth: 1, title: '', stepCount: 10 }]]]),
      swarmIds: new Set(['sw-1']),
    }),
    rpcFn: async (method, body) => {
      if (method === 'RetrieveUserQuotaSummary') return { quotaSummary: { groups: [] } };
      if (method === 'GetAvailableModels') {
        return {
          response: {
            models: {
              'gemini-4-hydrogen-high': {
                model: 'MODEL_PLACEHOLDER_M525',
                displayName: 'Gemini 4 Hydrogen (High)',
                maxTokens: 200000,
              },
            },
          },
        };
      }
      if (method === 'GetUserStatus') return { userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } };
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'root-1': { summary: 'Main Task', stepCount: 50, status: '', lastModifiedTime: '2026-12-26T10:00:00Z' },
            'sw-1': { summary: '', stepCount: 10, status: '', lastModifiedTime: '2026-12-26T09:59:00Z' },
          },
        };
      }
      if (method === 'GetCascadeTrajectory') return trajMap[body.cascadeId] || { trajectory: { steps: [] } };
      throw new Error(`Unexpected RPC: ${method}`);
    },
  });

  const snap = await service.getSnapshot({ cascadeId: 'sw-1', source: 'panel' });
  assert.ok(snap.agentTree);
  assert.equal(snap.agentTree.rootId, 'root-1');
  assert.equal(snap.agentTree.activeId, 'sw-1');
  assert.equal(snap.agentTree.activeRole, 'swarm');
  assert.equal(snap.agentTree.nodes[0].contextPct, 50);
  assert.equal(snap.agentTree.nodes[1].contextPct, 25);
});
