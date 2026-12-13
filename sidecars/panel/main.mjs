import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import { createTelemetryService } from './metrics.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SETTINGS_PATH = join(__dirname, 'settings.json');
const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

function readAsset(filename) {
  return readFileSync(join(__dirname, filename), 'utf-8');
}

const DEFAULT_OVERLAY_POSITION = { mode: 'auto', rightMargin: 244, topOffset: 4 };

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
    };
  } catch {
    return {
      trackedBucketId: '',
      overlayPosition: { ...DEFAULT_OVERLAY_POSITION },
    };
  }
}

let currentSettings = loadSettings();

function saveSettings(patch) {
  currentSettings = {
    trackedBucketId: patch?.trackedBucketId !== undefined
      ? String(patch.trackedBucketId || '').trim()
      : currentSettings.trackedBucketId,
    overlayPosition: patch?.overlayPosition !== undefined
      ? normalizeOverlayPosition(patch.overlayPosition)
      : currentSettings.overlayPosition,
  };
  try {
    writeFileSync(SETTINGS_PATH, JSON.stringify(currentSettings, null, 2), 'utf-8');
  } catch {
    // Ignore write failures in read-only environments; in-memory state still works
  }
}

const app = new SidecarApp();
const telemetryService = createTelemetryService({
  initialTrackedBucketId: currentSettings.trackedBucketId,
});
let listenPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);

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
  process.on(sig, () => overlayManager.stop());
}

app.page('/', () => new Response(readAsset('index.html'), {
  contentType: 'text/html; charset=utf-8',
  headers: NO_STORE,
}));

app.page('/styles.css', () => new Response(readAsset('styles.css'), {
  contentType: 'text/css; charset=utf-8',
  headers: NO_STORE,
}));

app.page('/app.js', () => new Response(readAsset('app.js'), {
  contentType: 'application/javascript; charset=utf-8',
  headers: NO_STORE,
}));

app.api('/api/snapshot', async (data) => {
  return telemetryService.getSnapshot({
    cascadeId: data?.cascadeId || '',
    windowTitle: data?.windowTitle || '',
    source: data?.source || '',
    forceQuota: false,
  });
});

app.api('/api/refresh-quota', async (data) => {
  return telemetryService.getSnapshot({
    cascadeId: data?.cascadeId || '',
    windowTitle: data?.windowTitle || '',
    source: data?.source || '',
    forceQuota: true,
  });
});

app.api('/api/usage-distribution', async (data) => {
  return telemetryService.getUsageDistribution({
    window: data?.window || '24h',
    force: Boolean(data?.force),
  });
});

app.api('/api/tracked-quota', async (data) => {
  const trackedBucketId = telemetryService.setTrackedBucketId(data?.bucketId || '');
  saveSettings({ trackedBucketId });
  return { trackedBucketId };
});

app.api('/api/overlay-position', async (data) => {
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
});

app.api('/api/overlay', async (data) => {
  const action = String(data?.action || 'status');
  if (action === 'start') return overlayManager.start();
  if (action === 'stop') return overlayManager.stop();
  if (action === 'toggle') {
    return overlayManager.status().running ? overlayManager.stop() : overlayManager.start();
  }
  return overlayManager.status();
});

const server = await app.run();
listenPort = server?.address?.()?.port || listenPort;
overlayManager.start();
