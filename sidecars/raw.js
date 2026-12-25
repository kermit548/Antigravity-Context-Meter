// Forced display name overrides that take precedence over live RPC labels (e.g. distinguishing backend-tiered or aliased models).
export const MODEL_DISPLAY_OVERRIDES = Object.freeze({
  MODEL_PLACEHOLDER_M530: 'Gemini 4 Hydrogen (High - Tiered)',
  MODEL_PLACEHOLDER_M531: 'Gemini 4 Hydrogen (XHigh - Tiered)',
  MODEL_PLACEHOLDER_M561: 'Gemini Helium (High - Tiered)',
  MODEL_PLACEHOLDER_M562: 'Gemini Helium (XHigh - Tiered)',
  MODEL_GOOGLE_GEMINI_2_5_FLASH: 'Gemini 3.5 Flash Lite (2.5 Flash)',
  MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE: 'Gemini 3.5 Flash Lite (2.5 Lite)',
  MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING: 'Gemini 3.5 Flash Lite (2.5 Thinking)',
});

// Fallback display names for Antigravity model IDs removed from live GetAvailableModels/GetUserStatus.
export const MODEL_FALLBACK_NAMES = Object.freeze({
  // Gemini Helium
  MODEL_PLACEHOLDER_M556: 'Gemini Helium (High)',
  MODEL_PLACEHOLDER_M557: 'Gemini Helium (Medium)',
  MODEL_PLACEHOLDER_M558: 'Gemini Helium (Low)',
  MODEL_PLACEHOLDER_M559: 'Gemini Helium (XHigh)',
  MODEL_PLACEHOLDER_M561: 'Gemini Helium (High - Tiered)',
  MODEL_PLACEHOLDER_M562: 'Gemini Helium (XHigh - Tiered)',

  // Gemini 4
  MODEL_PLACEHOLDER_M417: 'Gemini 4 Argon (High)',
  MODEL_PLACEHOLDER_M418: 'Gemini 4 Argon (Medium)',
  MODEL_PLACEHOLDER_M419: 'Gemini 4 Argon (Low)',
  MODEL_PLACEHOLDER_M427: 'Gemini 4 Carbon (High)',
  MODEL_PLACEHOLDER_M437: 'Gemini 4 Carbon (Medium)',
  MODEL_PLACEHOLDER_M438: 'Gemini 4 Carbon (Low)',
  MODEL_PLACEHOLDER_M670: 'Gemini 4 Carbon (Default)',
  MODEL_PLACEHOLDER_M525: 'Gemini 4 Hydrogen (High)',
  MODEL_PLACEHOLDER_M526: 'Gemini 4 Hydrogen (Medium)',
  MODEL_PLACEHOLDER_M527: 'Gemini 4 Hydrogen (Low)',
  MODEL_PLACEHOLDER_M528: 'Gemini 4 Hydrogen (XHigh)',
  MODEL_PLACEHOLDER_M530: 'Gemini 4 Hydrogen (High - Tiered)',
  MODEL_PLACEHOLDER_M531: 'Gemini 4 Hydrogen (XHigh - Tiered)',
  MODEL_PLACEHOLDER_M578: 'gemini-4-hydrogen-sonar',
  MODEL_PLACEHOLDER_M532: 'Gemini 4 Neon (High)',
  MODEL_PLACEHOLDER_M533: 'Gemini 4 Neon (Medium)',
  MODEL_PLACEHOLDER_M534: 'Gemini 4 Neon (Low)',
  MODEL_PLACEHOLDER_M535: 'Gemini 4 Neon (XHigh)',

  // Gemini 4 (API Key)
  MODEL_PLACEHOLDER_M461: 'Gemini 4 Hydrogen (High - API)',
  MODEL_PLACEHOLDER_M462: 'Gemini 4 Hydrogen (Medium - API)',
  MODEL_PLACEHOLDER_M463: 'Gemini 4 Hydrogen (Low - API)',
  MODEL_PLACEHOLDER_M464: 'Gemini 4 Hydrogen (XHigh - API)',
  MODEL_PLACEHOLDER_M465: 'Gemini 4 Neon (Low - API)',
  MODEL_PLACEHOLDER_M466: 'Gemini 4 Neon (Medium - API)',
  MODEL_PLACEHOLDER_M467: 'Gemini 4 Neon (High - API)',
  MODEL_PLACEHOLDER_M468: 'Gemini 4 Neon (XHigh - API)',

  // Orchestrators & Workers
  MODEL_PLACEHOLDER_M537: 'Orchestrator (Neon)',
  MODEL_PLACEHOLDER_M667: 'Orchestrator (Carbon)',
  MODEL_PLACEHOLDER_M668: 'Orchestrator (Argon)',
  MODEL_PLACEHOLDER_M669: 'Gemini Helium (Orchestrator)',
  MODEL_PLACEHOLDER_M681: 'Orchestrator (Argon)',

  // Gemini 3.x & 2.5
  MODEL_PLACEHOLDER_M318: 'Gemini 3.8 Flash (High)',
  MODEL_PLACEHOLDER_M319: 'Gemini 3.8 Flash (Medium)',
  MODEL_PLACEHOLDER_M320: 'Gemini 3.8 Flash (Low)',
  MODEL_PLACEHOLDER_M322: 'gemini-3.8-flash-tiered',
  MODEL_PLACEHOLDER_M298: 'Gemini 3.7 Flash (High)',
  MODEL_PLACEHOLDER_M299: 'Gemini 3.7 Flash (Medium)',
  MODEL_PLACEHOLDER_M300: 'Gemini 3.7 Flash (Low)',
  MODEL_PLACEHOLDER_M71: 'Gemini 3.6 Flash (High)',
  MODEL_PLACEHOLDER_M72: 'Gemini 3.6 Flash (Medium)',
  MODEL_PLACEHOLDER_M73: 'Gemini 3.6 Flash (Low)',
  MODEL_PLACEHOLDER_M84: 'Gemini 3.5 Flash (High)',
  MODEL_PLACEHOLDER_M20: 'Gemini 3.5 Flash (Medium)',
  MODEL_PLACEHOLDER_M187: 'Gemini 3.5 Flash (Low)',
  MODEL_PLACEHOLDER_M198: 'Gemini 3.5 Flash Lite',
  MODEL_GOOGLE_GEMINI_2_5_FLASH: 'Gemini 3.5 Flash Lite (2.5 Flash)',
  MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE: 'Gemini 3.5 Flash Lite (2.5 Lite)',
  MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING: 'Gemini 3.5 Flash Lite (2.5 Thinking)',
  MODEL_PLACEHOLDER_M16: 'Gemini 3.1 Pro (High)',
  MODEL_PLACEHOLDER_M37: 'Gemini 3.1 Pro (High - API)',
  MODEL_PLACEHOLDER_M36: 'Gemini 3.1 Pro (Low)',
  MODEL_PLACEHOLDER_M21: 'Gemini 3.1 Flash Image',
  MODEL_PLACEHOLDER_M50: 'Gemini 3.1 Flash Lite',
  MODEL_PLACEHOLDER_M18: 'Gemini 3 Flash',

  // Claude
  MODEL_PLACEHOLDER_M400: 'Claude Opus 5.5 (Low)',
  MODEL_PLACEHOLDER_M401: 'Claude Opus 5.5 (Medium)',
  MODEL_PLACEHOLDER_M402: 'Claude Opus 5.5 (High)',
  MODEL_PLACEHOLDER_M403: 'Claude Sonnet 5.5 (Low)',
  MODEL_PLACEHOLDER_M404: 'Claude Sonnet 5.5 (Medium)',
  MODEL_PLACEHOLDER_M405: 'Claude Sonnet 5.5 (High)',
  MODEL_PLACEHOLDER_M26: 'Opus 4.6',
  MODEL_PLACEHOLDER_M35: 'Sonnet 4.6',

  // OpenAI & Other / Internal
  MODEL_OPENAI_GPT_OSS_120B_MEDIUM: 'GPT-OSS 120B',
  MODEL_PLACEHOLDER_M470: 'Nano Banana 3',
  MODEL_PLACEHOLDER_M19: 'tab_flash_lite_preview',
  MODEL_PLACEHOLDER_M28: 'tab_jump_flash_lite_preview',
});

// Official API-equivalent per-1M token pricing (USD). Order matters: specific rules precede broader ones.
// Source: https://aistudio.google.com/docs/pricing (Gemini 3.8/3.7 Flash reflect introductory pricing through 2026-12-31).
export const MODEL_PRICING_RULES = Object.freeze([
  // Gemini Helium
  { match: (s) => s.includes('gemini') && s.includes('helium'), input: 1.5, cache: 0.075, output: 7.5 },

  // Gemini 4
  { match: (s) => s.includes('gemini') && (s.includes('carbon') || s.includes('argon')), input: 4.0, cache: 0.4, output: 20.0 },
  { match: (s) => s.includes('gemini') && s.includes('neon'), input: 3.0, cache: 0.15, output: 15.0 },
  { match: (s) => s.includes('gemini') && s.includes('hydrogen'), input: 1.5, cache: 0.075, output: 7.5 },

  // Gemini 3.x Flash-Lite (must precede generic Flash rules)
  { match: (s) => s.includes('gemini') && s.includes('3.5') && s.includes('flash') && s.includes('lite'), input: 0.3, cache: 0.03, output: 2.5 },
  { match: (s) => s.includes('gemini') && s.includes('3.1') && s.includes('flash') && s.includes('lite'), input: 0.25, cache: 0.025, output: 1.5 },

  // Gemini 3.x Flash & Pro
  { match: (s) => s.includes('gemini') && (s.includes('3.8') || s.includes('3.7')) && s.includes('flash'), input: 0.75, cache: 0.075, output: 3.75 },
  { match: (s) => s.includes('gemini') && s.includes('3.6') && s.includes('flash'), input: 1.5, cache: 0.15, output: 7.5 },
  { match: (s) => s.includes('gemini') && s.includes('3.5') && s.includes('flash'), input: 1.5, cache: 0.15, output: 9.0 },
  { match: (s) => s.includes('gemini') && s.includes('3') && s.includes('flash') && !s.includes('image'), input: 0.5, cache: 0.05, output: 3.0 },
  { match: (s) => s.includes('gemini') && s.includes('3') && s.includes('pro'), input: 2.0, cache: 0.2, output: 12.0 },

  // Gemini 2.5
  { match: (s) => s.includes('gemini') && s.includes('2.5') && s.includes('pro'), input: 1.25, cache: 0.3125, output: 5.0 },
  { match: (s) => s.includes('gemini') && s.includes('2.5') && s.includes('flash') && s.includes('lite'), input: 0.1, cache: 0.01, output: 0.4 },
  { match: (s) => s.includes('gemini') && s.includes('2.5') && s.includes('flash'), input: 0.3, cache: 0.03, output: 2.5 },

  // Claude
  { match: (s) => s.includes('opus'), input: 4.0, cache: 0.2, output: 20.0 },
  { match: (s) => s.includes('sonnet'), input: 2.0, cache: 0.1, output: 10.0 },
]);

export function findModelPricingRule(modelId = '', modelLabel = '') {
  const key = `${modelLabel} ${modelId}`.toLowerCase();
  if (key.indexOf('gemini') !== -1) {
    if (key.indexOf('helium') !== -1) return MODEL_PRICING_RULES[0];
    if (key.indexOf('carbon') !== -1 || key.indexOf('argon') !== -1) return MODEL_PRICING_RULES[1];
    if (key.indexOf('neon') !== -1) return MODEL_PRICING_RULES[2];
    if (key.indexOf('hydrogen') !== -1) return MODEL_PRICING_RULES[3];
    const hasFlash = key.indexOf('flash') !== -1;
    const hasLite = hasFlash && key.indexOf('lite') !== -1;
    if (hasFlash) {
      if (hasLite) {
        if (key.indexOf('3.5') !== -1) return MODEL_PRICING_RULES[4];
        if (key.indexOf('3.1') !== -1) return MODEL_PRICING_RULES[5];
      }
      if (key.indexOf('3.8') !== -1 || key.indexOf('3.7') !== -1) return MODEL_PRICING_RULES[6];
      if (key.indexOf('3.6') !== -1) return MODEL_PRICING_RULES[7];
      if (key.indexOf('3.5') !== -1) return MODEL_PRICING_RULES[8];
      if (key.indexOf('3') !== -1 && key.indexOf('image') === -1) return MODEL_PRICING_RULES[9];
    }
    const hasPro = key.indexOf('pro') !== -1;
    if (hasPro && key.indexOf('3') !== -1) return MODEL_PRICING_RULES[10];
    const has25 = key.indexOf('2.5') !== -1;
    if (has25 && hasPro) return MODEL_PRICING_RULES[11];
    if (has25 && hasFlash) {
      return hasLite ? MODEL_PRICING_RULES[12] : MODEL_PRICING_RULES[13];
    }
  }
  if (key.indexOf('opus') !== -1) return MODEL_PRICING_RULES[14];
  if (key.indexOf('sonnet') !== -1) return MODEL_PRICING_RULES[15];
  return null;
}

export const DEFAULT_PRICING_BY_MODEL_ID = new Map();
for (const id of new Set([...Object.keys(MODEL_FALLBACK_NAMES), ...Object.keys(MODEL_DISPLAY_OVERRIDES)])) {
  const label = MODEL_DISPLAY_OVERRIDES[id] || MODEL_FALLBACK_NAMES[id] || id;
  DEFAULT_PRICING_BY_MODEL_ID.set(id, { label, rule: findModelPricingRule(id, label) });
}
