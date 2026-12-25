import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  SUPPORTED_LOCALES,
  buildOverlayLabels,
  detectAntigravityAppLocale,
  loadLocaleCatalog,
  normalizeLocale,
  normalizeLocalePref,
  resolveEffectiveLocale,
} from './i18n.mjs';
import { createStandaloneTicketStore, createTelemetryService } from './metrics.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SETTINGS_PATH = join(__dirname, 'settings.json');
const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };
const assetCache = new Map();

function readAsset(filename) {
  let hit = assetCache.get(filename);
  if (hit !== undefined) return hit;
  hit = readFileSync(join(__dirname, filename), 'utf-8');
  assetCache.set(filename, hit);
  return hit;
}

const DEFAULT_OVERLAY_POSITION = { mode: 'auto', rightMargin: 244, topOffset: 4 };
const DEFAULT_UI_THEME = { overlay: 'auto', panel: 'auto' };
const DEFAULT_OVERLAY_OPTIONS = { showContextBreakdown: true };

function normalizeThemeMode(val) {
  return val === 'light' || val === 'dark' || val === 'auto' ? val : 'auto';
}

function normalizeUiTheme(raw) {
  return {
    overlay: normalizeThemeMode(raw?.overlay),
    panel: normalizeThemeMode(raw?.panel),
  };
}

function normalizeOverlayOptions(raw) {
  return {
    showContextBreakdown: raw?.showContextBreakdown !== false,
  };
}

function normalizeDetectedAppTheme(val) {
  return val === 'light' || val === 'dark' ? val : '';
}

function normalizeDetectedClientLocale(val) {
  const s = String(val || '').trim();
  return s ? normalizeLocale(s) : '';
}

function normalizeOverlayPosition(raw) {
  const mode = raw?.mode === 'manual' ? 'manual' : 'auto';
  const rm = Number(raw?.rightMargin);
  const to = Number(raw?.topOffset);
  return {
    mode,
    rightMargin: Number.isFinite(rm) ? Math.min(3200, Math.max(8, Math.round(rm * 10) / 10)) : DEFAULT_OVERLAY_POSITION.rightMargin,
    topOffset: Number.isFinite(to) ? Math.min(600, Math.max(0, Math.round(to * 10) / 10)) : DEFAULT_OVERLAY_POSITION.topOffset,
  };
}

function loadSettings() {
  try {
    const raw = readFileSync(SETTINGS_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      trackedBucketId: String(parsed?.trackedBucketId || '').trim(),
      overlayPosition: normalizeOverlayPosition(parsed?.overlayPosition),
      uiTheme: normalizeUiTheme(parsed?.uiTheme),
      overlayOptions: normalizeOverlayOptions(parsed?.overlayOptions),
      detectedAppTheme: normalizeDetectedAppTheme(parsed?.detectedAppTheme),
      uiLocale: normalizeLocalePref(parsed?.uiLocale),
      detectedClientLocale: normalizeDetectedClientLocale(parsed?.detectedClientLocale),
    };
  } catch {
    return {
      trackedBucketId: '',
      overlayPosition: { ...DEFAULT_OVERLAY_POSITION },
      uiTheme: { ...DEFAULT_UI_THEME },
      overlayOptions: { ...DEFAULT_OVERLAY_OPTIONS },
      detectedAppTheme: '',
      uiLocale: 'auto',
      detectedClientLocale: '',
    };
  }
}

let currentSettings = loadSettings();
let i18nMetaCacheKey = '';
let i18nMetaCacheVal = null;

function resolveI18nMeta(clientLocaleOverride = '') {
  const detectedAppLocale = detectAntigravityAppLocale();
  const cLoc = clientLocaleOverride || currentSettings.detectedClientLocale;
  const cacheKey = `${currentSettings.uiLocale}|${detectedAppLocale.locale}|${detectedAppLocale.source}|${cLoc}`;
  if (i18nMetaCacheVal && i18nMetaCacheKey === cacheKey) {
    return i18nMetaCacheVal;
  }
  const effectiveLocale = resolveEffectiveLocale({
    uiLocalePref: currentSettings.uiLocale,
    appLocale: detectedAppLocale,
    clientLocale: cLoc,
  });
  const catalog = loadLocaleCatalog(effectiveLocale);
  const fallbackCatalog = loadLocaleCatalog('en');
  i18nMetaCacheKey = cacheKey;
  i18nMetaCacheVal = {
    uiLocale: currentSettings.uiLocale,
    detectedAppLocale,
    effectiveLocale,
    overlayLabels: buildOverlayLabels(catalog, fallbackCatalog),
  };
  return i18nMetaCacheVal;
}

function saveSettings(patch) {
  currentSettings = {
    trackedBucketId: patch?.trackedBucketId !== undefined
      ? String(patch.trackedBucketId || '').trim()
      : currentSettings.trackedBucketId,
    overlayPosition: patch?.overlayPosition !== undefined
      ? normalizeOverlayPosition(patch.overlayPosition)
      : currentSettings.overlayPosition,
    uiTheme: patch?.uiTheme !== undefined
      ? normalizeUiTheme({ ...currentSettings.uiTheme, ...patch.uiTheme })
      : currentSettings.uiTheme,
    overlayOptions: patch?.overlayOptions !== undefined
      ? normalizeOverlayOptions({ ...currentSettings.overlayOptions, ...patch.overlayOptions })
      : currentSettings.overlayOptions,
    detectedAppTheme: patch?.detectedAppTheme !== undefined
      ? normalizeDetectedAppTheme(patch.detectedAppTheme)
      : currentSettings.detectedAppTheme,
    uiLocale: patch?.uiLocale !== undefined
      ? normalizeLocalePref(patch.uiLocale)
      : currentSettings.uiLocale,
    detectedClientLocale: patch?.detectedClientLocale !== undefined
      ? normalizeDetectedClientLocale(patch.detectedClientLocale)
      : currentSettings.detectedClientLocale,
  };
  try {
    writeFileSync(SETTINGS_PATH, JSON.stringify(currentSettings, null, 2), 'utf-8');
  } catch {
  }
}

const app = new SidecarApp();
const cachedHtmlAsset = readAsset('index.html');
const cachedCssAsset = readAsset('styles.css');
const cachedJsAsset = readAsset('app.js');
const telemetryService = createTelemetryService({
  initialTrackedBucketId: currentSettings.trackedBucketId,
});
const standaloneTickets = createStandaloneTicketStore({
  ttlMs: 30_000,
  tokenFn: () => randomBytes(24).toString('base64url'),
});
let listenPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
let standaloneServer = null;
let standalonePort = 0;

function isLoopbackRemote(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 65536) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf-8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body ?? {});
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...NO_STORE,
  });
  res.end(payload);
}

let i18nApiCacheKey = '';
let i18nApiCacheVal = null;

const apiHandlers = {
  '/api/snapshot': async (data) => {
    const snap = await telemetryService.getSnapshot({
      cascadeId: data?.cascadeId || '',
      windowTitle: data?.windowTitle || '',
      source: data?.source || '',
      forceQuota: false,
    });
    return {
      ...snap,
      uiTheme: currentSettings.uiTheme,
      overlayOptions: currentSettings.overlayOptions,
      detectedAppTheme: currentSettings.detectedAppTheme,
      ...resolveI18nMeta(),
    };
  },
  '/api/refresh-quota': async (data) => {
    const snap = await telemetryService.getSnapshot({
      cascadeId: data?.cascadeId || '',
      windowTitle: data?.windowTitle || '',
      source: data?.source || '',
      forceQuota: true,
    });
    return {
      ...snap,
      uiTheme: currentSettings.uiTheme,
      overlayOptions: currentSettings.overlayOptions,
      detectedAppTheme: currentSettings.detectedAppTheme,
      ...resolveI18nMeta(),
    };
  },
  '/api/i18n': async (data) => {
    const clientLocale = String(data?.clientLocale || '').trim();
    const detectedAppLocale = detectAntigravityAppLocale();
    const requested = String(data?.locale || '').trim();
    const locale = SUPPORTED_LOCALES.includes(requested)
      ? requested
      : resolveEffectiveLocale({
          uiLocalePref: currentSettings.uiLocale,
          appLocale: detectedAppLocale,
          clientLocale: clientLocale || currentSettings.detectedClientLocale,
        });
    const cacheKey = `${locale}|${currentSettings.uiLocale}|${detectedAppLocale.locale}|${detectedAppLocale.source}`;
    if (i18nApiCacheVal && i18nApiCacheKey === cacheKey) {
      return i18nApiCacheVal;
    }
    const messages = loadLocaleCatalog(locale);
    const fallbackMessages = loadLocaleCatalog('en');
    i18nApiCacheKey = cacheKey;
    i18nApiCacheVal = {
      locale,
      uiLocale: currentSettings.uiLocale,
      detectedAppLocale,
      supportedLocales: SUPPORTED_LOCALES,
      messages,
      fallbackMessages,
    };
    return i18nApiCacheVal;
  },
  '/api/usage-distribution': async (data) =>
    telemetryService.getUsageDistribution({
      window: data?.window || '24h',
      force: Boolean(data?.force),
    }),
  '/api/speed-analysis': async (data) =>
    telemetryService.getSpeedAnalysis({
      window: data?.window || '24h',
      lengthBucket: data?.lengthBucket || 'all',
      dateModelId: data?.dateModelId || '',
      force: Boolean(data?.force),
    }),
  '/api/ui-settings': async (data) => {
    const action = String(data?.action || 'get');
    if (action === 'set') {
      const patch = {};
      if (data?.uiTheme && typeof data.uiTheme === 'object') {
        const nextTheme = {};
        if (data.uiTheme.overlay !== undefined) nextTheme.overlay = normalizeThemeMode(data.uiTheme.overlay);
        if (data.uiTheme.panel !== undefined) nextTheme.panel = normalizeThemeMode(data.uiTheme.panel);
        patch.uiTheme = nextTheme;
      }
      if (data?.overlayOptions && typeof data.overlayOptions === 'object') {
        const nextOpts = {};
        if (data.overlayOptions.showContextBreakdown !== undefined) {
          nextOpts.showContextBreakdown = Boolean(data.overlayOptions.showContextBreakdown);
        }
        patch.overlayOptions = nextOpts;
      }
      if (data?.detectedAppTheme !== undefined) {
        patch.detectedAppTheme = normalizeDetectedAppTheme(data.detectedAppTheme);
      }
      if (data?.uiLocale !== undefined) {
        patch.uiLocale = normalizeLocalePref(data.uiLocale);
      }
      if (data?.detectedClientLocale !== undefined) {
        patch.detectedClientLocale = normalizeDetectedClientLocale(data.detectedClientLocale);
      }
      saveSettings(patch);
    }
    return {
      uiTheme: currentSettings.uiTheme,
      overlayOptions: currentSettings.overlayOptions,
      detectedAppTheme: currentSettings.detectedAppTheme,
      ...resolveI18nMeta(),
    };
  },
  '/api/tracked-quota': async (data) => {
    const trackedBucketId = telemetryService.setTrackedBucketId(data?.bucketId || '');
    saveSettings({ trackedBucketId });
    return { trackedBucketId };
  },
  '/api/overlay-position': async (data) => {
    const action = String(data?.action || 'get');
    if (action === 'reset') {
      saveSettings({ overlayPosition: { ...DEFAULT_OVERLAY_POSITION } });
      return currentSettings.overlayPosition;
    }
    if (action === 'set') {
      saveSettings({
        overlayPosition: {
          mode: data?.mode === 'manual' ? 'manual' : 'auto',
          rightMargin: data?.rightMargin ?? currentSettings.overlayPosition.rightMargin,
          topOffset: data?.topOffset ?? currentSettings.overlayPosition.topOffset,
        },
      });
      return currentSettings.overlayPosition;
    }
    return currentSettings.overlayPosition;
  },
  '/api/overlay': async (data) => {
    const action = String(data?.action || 'status');
    if (action === 'start') return overlayManager.start();
    if (action === 'stop') return overlayManager.stop();
    if (action === 'toggle') {
      return overlayManager.status().running ? overlayManager.stop() : overlayManager.start();
    }
    return overlayManager.status();
  },
};

function ensureStandaloneServer() {
  if (standaloneServer && standalonePort) {
    return Promise.resolve(standalonePort);
  }
  return new Promise((resolve, reject) => {
    const srv = createServer(async (req, res) => {
      if (!isLoopbackRemote(req.socket.remoteAddress || '')) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET') {
        if (pathname === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...NO_STORE });
          res.end(readAsset('index.html'));
          return;
        }
        if (pathname === '/styles.css') {
          res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', ...NO_STORE });
          res.end(readAsset('styles.css'));
          return;
        }
        if (pathname === '/app.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', ...NO_STORE });
          res.end(readAsset('app.js'));
          return;
        }
        if (pathname === '/preload.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', ...NO_STORE });
          res.end('');
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      if (req.method === 'POST' && pathname === '/api/standalone-exchange') {
        try {
          const data = await readJsonBody(req);
          const sessionToken = standaloneTickets.exchangeTicket(data?.ticket);
          if (!sessionToken) {
            sendJson(res, 401, { error: 'Invalid or expired ticket' });
            return;
          }
          sendJson(res, 200, { sessionToken });
        } catch (err) {
          sendJson(res, 400, { error: String(err?.message || err) });
        }
        return;
      }

      if (req.method === 'POST' && Object.prototype.hasOwnProperty.call(apiHandlers, pathname)) {
        const token = req.headers['x-standalone-token'];
        if (!standaloneTickets.isValidSession(Array.isArray(token) ? token[0] : token)) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        try {
          const data = await readJsonBody(req);
          const result = await apiHandlers[pathname](data);
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 500, { error: String(err?.message || err) });
        }
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      standaloneServer = srv;
      standalonePort = addr && typeof addr === 'object' ? addr.port : 0;
      resolve(standalonePort);
    });
  });
}

function createOverlayManager() {
  const supported = process.platform === 'win32';
  let child = null;

  const isRunning = () => Boolean(child && !child.killed && child.exitCode === null);

  function start() {
    if (!supported || process.env.CM_DISABLE_OVERLAY === '1' || isRunning() || !listenPort) {
      return status();
    }
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-STA', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, 'overlay.ps1')],
      {
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          CM_SIDECAR_URL: `http://127.0.0.1:${listenPort}`,
          CM_SIDECAR_TOKEN: process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
          CM_PARENT_PID: String(process.pid),
        },
      }
    );
    child.once('exit', () => {
      child = null;
    });
    return status();
  }

  function stop() {
    if (isRunning()) {
      try {
        child.kill();
      } catch {
        // Ignore already-exited overlay process
      }
    }
    child = null;
    return status();
  }

  function status() {
    return { supported, running: isRunning() };
  }

  return { start, stop, status };
}

const overlayManager = createOverlayManager();
for (const sig of ['exit', 'SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    overlayManager.stop();
    if (standaloneServer) {
      try {
        standaloneServer.close();
      } catch {
        // ignore close failure
      }
      standaloneServer = null;
      standalonePort = 0;
    }
  });
}

app.page('/', () => new Response(cachedHtmlAsset, {
  contentType: 'text/html; charset=utf-8',
  headers: NO_STORE,
}));

app.page('/styles.css', () => new Response(cachedCssAsset, {
  contentType: 'text/css; charset=utf-8',
  headers: NO_STORE,
}));

app.page('/app.js', () => new Response(cachedJsAsset, {
  contentType: 'application/javascript; charset=utf-8',
  headers: NO_STORE,
}));

app.api('/api/standalone-ticket', async () => {
  const port = await ensureStandaloneServer();
  const { ticket, expiresInMs } = standaloneTickets.issueTicket();
  return {
    url: `http://127.0.0.1:${port}/?ticket=${encodeURIComponent(ticket)}`,
    port,
    expiresInMs,
  };
});

for (const [route, handler] of Object.entries(apiHandlers)) {
  app.api(route, handler);
}

const server = await app.run();
listenPort = server?.address?.()?.port || listenPort;
overlayManager.start();
