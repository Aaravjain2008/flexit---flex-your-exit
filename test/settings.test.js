'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Settings = require('../src/settings.js');

test('validateSettings returns defaults for null/invalid input', () => {
  const s = Settings.validateSettings(null);
  assert.deepEqual(s, Settings.DEFAULT_SETTINGS);
  assert.equal(s.autoMute, false);
  assert.equal(s.soundEffects, false);
  assert.equal(s.leaveAfterExit, false);
  assert.equal(s.entranceMode, false);
  assert.equal(s.showDebug, false);
});

test('validateSettings clamps transitionMs, validates hex color, and rejects invalid enums', () => {
  const s = Settings.validateSettings({
    enabled: 'yes', // invalid type -> default true
    transitionMs: 99999, // clamped to 3000
    smokeColor: 'javascript:alert(1)', // invalid hex -> default
    autoMute: true,
    soundEffects: 'invalid', // invalid type -> default false
    leaveAfterExit: true,
    entranceMode: true,
    showDebug: 1, // invalid type -> default false
    gestures: {
      namaste: { enabled: false, effect: 'portal' },
      peace: { enabled: true, effect: 'unknown_fx' },
      injected: { enabled: true, effect: 'smoke' },
    },
  });

  assert.equal(s.enabled, true);
  assert.equal(s.transitionMs, 3000);
  assert.equal(s.smokeColor, '#14141a');
  assert.equal(s.autoMute, true);
  assert.equal(s.soundEffects, false);
  assert.equal(s.leaveAfterExit, true);
  assert.equal(s.entranceMode, true);
  assert.equal(s.showDebug, false);
  assert.equal(s.gestures.namaste.enabled, false);
  assert.equal(s.gestures.namaste.effect, 'portal');
  assert.equal(s.gestures.peace.effect, 'glitch'); // fallback to default
  assert.equal('injected' in s.gestures, false);
});

test('hexToRgb01 converts valid hex and falls back safely', () => {
  const [r, g, b] = Settings.hexToRgb01('#ff0080');
  assert.equal(r, 1);
  assert.equal(g, 0);
  assert.ok(Math.abs(b - 128 / 255) < 1e-6);
});
