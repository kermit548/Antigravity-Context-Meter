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
const defaultCatalogCache = Object.create(null);
const localeNormCache = new Map();
const overlayLabelsCache = new WeakMap();
const DEFAULT_APP_STORAGE_PATH = getDefaultAppStoragePath();
let cachedAppLocale = null;
let cachedAppLocaleAt = 0;

export function normalizeLocale(raw) {
  if (raw === 'en' || raw === 'zh-TW' || raw === 'zh-CN') return raw;
  if (raw === 'zh_TW' || raw === 'zh-Hant' || raw === 'zh-HK') return 'zh-TW';
  if (raw === 'zh_CN' || raw === 'zh-Hans' || raw === 'zh') return 'zh-CN';
  if (raw === 'en-US' || raw === 'en_US') return 'en';
  const key = String(raw || '');
  const hit = localeNormCache.get(key);
  if (hit !== undefined) return hit;
  const tag = key.trim().replace(/_/g, '-').toLowerCase();
  let res = 'en';
  if (
    tag === 'zh-tw' ||
    tag === 'zh-hk' ||
    tag === 'zh-mo' ||
    tag.startsWith('zh-hant')
  ) {
    res = 'zh-TW';
  } else if (
    tag === 'zh-cn' ||
    tag === 'zh-sg' ||
    tag.startsWith('zh-hans') ||
    tag === 'zh'
  ) {
    res = 'zh-CN';
  }
  if (localeNormCache.size < 256) localeNormCache.set(key, res);
  return res;
}

export function normalizeLocalePref(raw) {
  if (raw === 'en' || raw === 'zh-TW' || raw === 'zh-CN' || raw === 'auto') {
    return raw;
  }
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

export function detectAntigravityAppLocale({ appStoragePath = DEFAULT_APP_STORAGE_PATH, fallbackLocale = '' } = {}) {
  const canUseCache = appStoragePath === DEFAULT_APP_STORAGE_PATH && !fallbackLocale;
  const now = canUseCache ? Date.now() : 0;
  if (canUseCache && cachedAppLocale && (now - cachedAppLocaleAt) < 2000) {
    return cachedAppLocale;
  }
  let res;
  try {
    const raw = JSON.parse(readFileSync(appStoragePath, 'utf-8'));
    const stored = typeof raw?.['agy.locale'] === 'string' ? raw['agy.locale'].trim() : '';
    if (stored) {
      res = { locale: normalizeLocale(stored), source: 'app_storage', raw: stored };
    }
  } catch {
  }
  if (!res) {
    const sysRaw = String(fallbackLocale || Intl.DateTimeFormat().resolvedOptions().locale || 'en').trim();
    res = { locale: normalizeLocale(sysRaw), source: 'system', raw: sysRaw };
  }
  if (canUseCache) {
    cachedAppLocale = res;
    cachedAppLocaleAt = now;
  }
  return res;
}

export function resolveEffectiveLocale({ uiLocalePref = 'auto', appLocale = null, clientLocale = '' } = {}) {
  const pref = normalizeLocalePref(uiLocalePref);
  if (pref !== 'auto') return pref;
  if (appLocale?.source === 'app_storage' && appLocale.locale) {
    return normalizeLocale(appLocale.locale);
  }
  if (clientLocale) {
    const client = typeof clientLocale === 'string' ? clientLocale.trim() : String(clientLocale).trim();
    if (client) return normalizeLocale(client);
  }
  if (appLocale?.locale) return normalizeLocale(appLocale.locale);
  return 'en';
}

export function loadLocaleCatalog(locale, i18nDir = DEFAULT_I18N_DIR) {
  const normalized =
    locale === 'en' || locale === 'zh-TW' || locale === 'zh-CN' ? locale : 'en';
  if (i18nDir === DEFAULT_I18N_DIR) {
    const hit = defaultCatalogCache[normalized];
    if (hit) return hit;
  }
  const cacheKey = `${i18nDir}::${normalized}`;
  if (catalogCache.has(cacheKey)) {
    return catalogCache.get(cacheKey);
  }
  try {
    const parsed = Object.freeze(JSON.parse(readFileSync(join(i18nDir, `${normalized}.json`), 'utf-8')));
    catalogCache.set(cacheKey, parsed);
    if (i18nDir === DEFAULT_I18N_DIR) defaultCatalogCache[normalized] = parsed;
    return parsed;
  } catch {
    if (normalized !== 'en') {
      return loadLocaleCatalog('en', i18nDir);
    }
    return {};
  }
}

function isWordKey(name) {
  const len = name.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = name.charCodeAt(i);
    if (
      !(c >= 97 && c <= 122) &&
      !(c >= 65 && c <= 90) &&
      !(c >= 48 && c <= 57) &&
      c !== 95
    ) {
      return false;
    }
  }
  return true;
}

export function formatMessage(catalog, fallbackCatalog, key, vars = null) {
  const raw =
    (catalog && Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : undefined) ??
    (fallbackCatalog && Object.prototype.hasOwnProperty.call(fallbackCatalog, key) ? fallbackCatalog[key] : undefined) ??
    key;
  const s = typeof raw === 'string' ? raw : String(raw);
  if (!vars) return s;
  const first = s.indexOf('{');
  if (first === -1) return s;
  const close = s.indexOf('}', first + 1);
  if (close !== -1 && s.indexOf('{', close + 1) === -1) {
    const name = s.slice(first + 1, close);
    if (isWordKey(name)) {
      const val = Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : undefined;
      return val !== undefined && val !== null ? `${s.slice(0, first)}${val}${s.slice(close + 1)}` : s;
    }
  }
  return s.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match
  );
}

let lastOvCat = null;
let lastOvFb = null;
let lastOvOut = null;

export function buildOverlayLabels(catalog, fallbackCatalog) {
  if (catalog && catalog === lastOvCat && fallbackCatalog === lastOvFb) {
    return lastOvOut;
  }
  if (
    catalog &&
    fallbackCatalog &&
    Object.isFrozen(catalog) &&
    Object.isFrozen(fallbackCatalog)
  ) {
    let byFb = overlayLabelsCache.get(catalog);
    const cached = byFb?.get(fallbackCatalog);
    if (cached) {
      lastOvCat = catalog;
      lastOvFb = fallbackCatalog;
      lastOvOut = cached;
      return cached;
    }
    const out = {};
    for (let i = 0; i < OVERLAY_LABEL_KEYS.length; i++) {
      const [prop, key] = OVERLAY_LABEL_KEYS[i];
      out[prop] = formatMessage(catalog, fallbackCatalog, key);
    }
    const breakdownLabels = {};
    for (let i = 0; i < BREAKDOWN_CAT_KEYS.length; i++) {
      const catKey = BREAKDOWN_CAT_KEYS[i];
      breakdownLabels[catKey] = formatMessage(catalog, fallbackCatalog, `ctx.cat.${catKey}`);
    }
    out.breakdownLabels = Object.freeze(breakdownLabels);
    Object.freeze(out);
    if (!byFb) {
      byFb = new WeakMap();
      overlayLabelsCache.set(catalog, byFb);
    }
    byFb.set(fallbackCatalog, out);
    lastOvCat = catalog;
    lastOvFb = fallbackCatalog;
    lastOvOut = out;
    return out;
  }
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
