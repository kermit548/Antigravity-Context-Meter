import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_I18N_DIR = join(__dirname, '..', '..', 'i18n');

export const SUPPORTED_LOCALES = Object.freeze(['en', 'zh-TW', 'zh-CN']);

const OVERLAY_LABEL_KEYS = Object.freeze([
  ['quota', 'overlay.quota'],
  ['ctx', 'overlay.ctx'],
  ['breakdownTitle', 'overlay.breakdownTitle'],
  ['baseLabel', 'overlay.baseLabel'],
  ['dynLabel', 'overlay.dynLabel'],
  ['speed', 'overlay.speed'],
  ['tokens', 'overlay.tokens'],
  ['cache', 'overlay.cache'],
  ['moreInfo', 'overlay.moreInfo'],
  ['refresh', 'overlay.refresh'],
  ['hideBar', 'overlay.hideBar'],
  ['openPluginPage', 'overlay.openPluginPage'],
  ['autoFollow', 'overlay.autoFollow'],
  ['autoQuota', 'overlay.autoQuota'],
  ['capsuleTooltip', 'overlay.capsuleTooltip'],
  ['alignAuto', 'overlay.alignAuto'],
  ['alignManual', 'overlay.alignManual'],
  ['rounds', 'overlay.rounds'],
  ['stepsUnit', 'overlay.stepsUnit'],
  ['loading', 'overlay.loading'],
  ['noModelResponse', 'overlay.noModelResponse'],
  ['untitledConv', 'overlay.untitledConv'],
  ['currentConv', 'overlay.currentConv'],
]);

const BREAKDOWN_CAT_KEYS = Object.freeze([
  'systemPrompt',
  'toolDefs',
  'userRules',
  'skills',
  'compactionSummary',
  'userMessages',
  'assistantReplies',
  'thinking',
  'toolResults',
  'subagentAndNotices',
]);

const catalogCache = new Map();

export function normalizeLocale(raw) {
  const tag = String(raw || '').trim().replace(/_/g, '-').toLowerCase();
  if (!tag) return 'en';
  if (
    tag === 'zh-tw' ||
    tag === 'zh-hk' ||
    tag === 'zh-mo' ||
    tag.startsWith('zh-hant')
  ) {
    return 'zh-TW';
  }
  if (
    tag === 'zh-cn' ||
    tag === 'zh-sg' ||
    tag.startsWith('zh-hans') ||
    tag === 'zh'
  ) {
    return 'zh-CN';
  }
  return 'en';
}

export function normalizeLocalePref(raw) {
  const val = String(raw || '').trim();
  if (val === 'en' || val === 'zh-TW' || val === 'zh-CN' || val === 'auto') {
    return val;
  }
  return 'auto';
}

export function getDefaultAppStoragePath() {
  if (process.platform === 'win32') {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Antigravity', 'app_storage.json');
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Antigravity', 'app_storage.json');
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity', 'app_storage.json');
}

export function detectAntigravityAppLocale({ appStoragePath = getDefaultAppStoragePath(), fallbackLocale = '' } = {}) {
  try {
    const raw = JSON.parse(readFileSync(appStoragePath, 'utf-8'));
    const stored = typeof raw?.['agy.locale'] === 'string' ? raw['agy.locale'].trim() : '';
    if (stored) {
      return { locale: normalizeLocale(stored), source: 'app_storage', raw: stored };
    }
  } catch {
  }
  const sysRaw = String(fallbackLocale || Intl.DateTimeFormat().resolvedOptions().locale || 'en').trim();
  return { locale: normalizeLocale(sysRaw), source: 'system', raw: sysRaw };
}

export function resolveEffectiveLocale({ uiLocalePref = 'auto', appLocale = null, clientLocale = '' } = {}) {
  const pref = normalizeLocalePref(uiLocalePref);
  if (pref !== 'auto') return pref;
  if (appLocale?.source === 'app_storage' && appLocale.locale) {
    return normalizeLocale(appLocale.locale);
  }
  const client = String(clientLocale || '').trim();
  if (client) return normalizeLocale(client);
  if (appLocale?.locale) return normalizeLocale(appLocale.locale);
  return 'en';
}

export function loadLocaleCatalog(locale, i18nDir = DEFAULT_I18N_DIR) {
  const normalized = SUPPORTED_LOCALES.includes(locale) ? locale : 'en';
  const cacheKey = `${i18nDir}::${normalized}`;
  if (catalogCache.has(cacheKey)) {
    return catalogCache.get(cacheKey);
  }
  try {
    const parsed = JSON.parse(readFileSync(join(i18nDir, `${normalized}.json`), 'utf-8'));
    catalogCache.set(cacheKey, parsed);
    return parsed;
  } catch {
    if (normalized !== 'en') {
      return loadLocaleCatalog('en', i18nDir);
    }
    return {};
  }
}

export function formatMessage(catalog, fallbackCatalog, key, vars = {}) {
  const raw =
    (catalog && Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : undefined) ??
    (fallbackCatalog && Object.prototype.hasOwnProperty.call(fallbackCatalog, key) ? fallbackCatalog[key] : undefined) ??
    key;
  return String(raw).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match
  );
}

export function buildOverlayLabels(catalog, fallbackCatalog) {
  const out = {};
  for (const [prop, key] of OVERLAY_LABEL_KEYS) {
    out[prop] = formatMessage(catalog, fallbackCatalog, key);
  }
  const breakdownLabels = {};
  for (const catKey of BREAKDOWN_CAT_KEYS) {
    breakdownLabels[catKey] = formatMessage(catalog, fallbackCatalog, `ctx.cat.${catKey}`);
  }
  out.breakdownLabels = breakdownLabels;
  return out;
}
