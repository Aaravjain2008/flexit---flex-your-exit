(() => {
  'use strict';

  const VALID_GESTURES = ['namaste', 'snap', 'peace', 'fist', 'wave', 'ok'];
  const VALID_EFFECTS = ['smoke', 'dust', 'glitch', 'lightning', 'ghost', 'portal'];

  const DEFAULT_EFFECT_BY_GESTURE = {
    namaste: 'smoke',
    snap: 'dust',
    peace: 'glitch',
    fist: 'lightning',
    wave: 'ghost',
    ok: 'portal',
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    transitionMs: 1100,
    smokeColor: '#14141a',
    autoMute: false,
    soundEffects: false,
    leaveAfterExit: false,
    entranceMode: false,
    showDebug: false,
    gestures: {
      namaste: { enabled: true, effect: 'smoke' },
      snap: { enabled: true, effect: 'dust' },
      peace: { enabled: true, effect: 'glitch' },
      fist: { enabled: true, effect: 'lightning' },
      wave: { enabled: true, effect: 'ghost' },
      ok: { enabled: true, effect: 'portal' },
    },
  };

  function clampInt(val, min, max, fallback) {
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function validateHexColor(val, fallback) {
    if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val)) {
      return val.toLowerCase();
    }
    return fallback;
  }

  function validateSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const gesturesSrc = src.gestures && typeof src.gestures === 'object' ? src.gestures : {};
    const gestures = {};

    for (const g of VALID_GESTURES) {
      const def = DEFAULT_SETTINGS.gestures[g];
      const item = gesturesSrc[g] && typeof gesturesSrc[g] === 'object' ? gesturesSrc[g] : {};
      gestures[g] = {
        enabled: typeof item.enabled === 'boolean' ? item.enabled : def.enabled,
        effect: VALID_EFFECTS.includes(item.effect) ? item.effect : def.effect,
      };
    }

    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_SETTINGS.enabled,
      transitionMs: clampInt(src.transitionMs, 400, 3000, DEFAULT_SETTINGS.transitionMs),
      smokeColor: validateHexColor(src.smokeColor, DEFAULT_SETTINGS.smokeColor),
      autoMute: typeof src.autoMute === 'boolean' ? src.autoMute : DEFAULT_SETTINGS.autoMute,
      soundEffects: typeof src.soundEffects === 'boolean' ? src.soundEffects : DEFAULT_SETTINGS.soundEffects,
      leaveAfterExit: typeof src.leaveAfterExit === 'boolean' ? src.leaveAfterExit : DEFAULT_SETTINGS.leaveAfterExit,
      entranceMode: typeof src.entranceMode === 'boolean' ? src.entranceMode : DEFAULT_SETTINGS.entranceMode,
      showDebug: typeof src.showDebug === 'boolean' ? src.showDebug : DEFAULT_SETTINGS.showDebug,
      gestures,
    };
  }

  function hexToRgb01(hex) {
    const clean = validateHexColor(hex, DEFAULT_SETTINGS.smokeColor);
    const r = parseInt(clean.slice(1, 3), 16) / 255;
    const g = parseInt(clean.slice(3, 5), 16) / 255;
    const b = parseInt(clean.slice(5, 7), 16) / 255;
    return [r, g, b];
  }

  const api = {
    VALID_GESTURES,
    VALID_EFFECTS,
    DEFAULT_EFFECT_BY_GESTURE,
    DEFAULT_SETTINGS,
    validateSettings,
    hexToRgb01,
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.FlexitSettings = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
