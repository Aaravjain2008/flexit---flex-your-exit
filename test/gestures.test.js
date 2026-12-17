'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Gestures = require('../src/gestures.js');

/**
 * Builds a 21-landmark hand (MediaPipe HandLandmarker layout) centered at (ox, oy)
 * with configurable finger states and scale/mirroring.
 *
 * Landmark indices:
 * 0: wrist
 * 1..4: thumb (4 = tip)
 * 5..8: index (5 = mcp, 6 = pip, 8 = tip)
 * 9..12: middle (9 = mcp, 10 = pip, 12 = tip)
 * 13..16: ring (13 = mcp, 14 = pip, 16 = tip)
 * 17..20: pinky (17 = mcp, 18 = pip, 20 = tip)
 */
function makeHand({
  ox = 0.5,
  oy = 0.75,
  scale = 0.15,
  mirror = false,
  edgeOn = false,
  index = 'extended',
  middle = 'extended',
  ring = 'extended',
  pinky = 'extended',
  thumbTip = null,
  vSpread = 0.38,
} = {}) {
  const s = mirror ? -1 : 1;
  const pt = (dx, dy) => ({ x: ox + dx * scale * s, y: oy + dy * scale });

  const h = new Array(21);
  h[0] = pt(0, 0); // wrist

  // MCP joints
  const xSpread = edgeOn ? 0.12 : 1.0;
  h[5] = pt(-0.36 * xSpread, -0.95); // index MCP
  h[9] = pt(-0.10 * xSpread, -1.00); // middle MCP
  h[13] = pt(0.16 * xSpread, -0.95); // ring MCP
  h[17] = pt(0.40 * xSpread, -0.88); // pinky MCP

  function setFinger(mcpIdx, pipIdx, dipIdx, tipIdx, baseX, state, extraX = 0) {
    const mcp = h[mcpIdx];
    if (state === 'extended') {
      h[pipIdx] = { x: mcp.x + extraX * 0.4 * scale * s, y: mcp.y - 0.50 * scale };
      h[dipIdx] = { x: mcp.x + extraX * 0.7 * scale * s, y: mcp.y - 0.80 * scale };
      h[tipIdx] = { x: mcp.x + extraX * scale * s, y: mcp.y - 1.05 * scale };
    } else {
      // Curled toward palm/wrist
      h[pipIdx] = { x: mcp.x, y: mcp.y - 0.25 * scale };
      h[dipIdx] = { x: mcp.x, y: mcp.y + 0.05 * scale };
      h[tipIdx] = { x: mcp.x, y: mcp.y + 0.22 * scale };
    }
  }

  setFinger(5, 6, 7, 8, -0.36, index, -vSpread * 0.5);
  setFinger(9, 10, 11, 12, -0.10, middle, vSpread * 0.5);
  setFinger(13, 14, 15, 16, 0.16, ring, 0.08);
  setFinger(17, 18, 19, 20, 0.40, pinky, 0.16);

  // Thumb
  h[1] = pt(-0.32 * xSpread, -0.25);
  h[2] = pt(-0.52 * xSpread, -0.55);
  h[3] = pt(-0.66 * xSpread, -0.80);
  if (thumbTip) {
    h[4] = thumbTip(h, scale, s);
  } else {
    h[4] = pt(-0.78 * xSpread, -1.02);
  }

  return h;
}

function makePose(name, opts = {}) {
  switch (name) {
    case 'namaste2': {
      const sc = opts.scale || 0.15;
      const left = makeHand({ ...opts, ox: 0.5 - 0.2 * sc, edgeOn: true, vSpread: 0.05 });
      const right = makeHand({ ...opts, ox: 0.5 + 0.2 * sc, mirror: true, edgeOn: true, vSpread: 0.05 });
      return [left, right];
    }
    case 'namaste1':
      return [makeHand({ ...opts, edgeOn: true, vSpread: 0.05 })];
    case 'snap':
      return [
        makeHand({
          ...opts,
          index: 'extended',
          middle: 'curled',
          ring: 'curled',
          pinky: 'curled',
          thumbTip: (h) => ({ x: h[12].x, y: h[12].y }),
        }),
      ];
    case 'ok':
      return [
        makeHand({
          ...opts,
          index: 'curled',
          middle: 'extended',
          ring: 'extended',
          pinky: 'extended',
          thumbTip: (h) => ({ x: h[8].x, y: h[8].y }),
        }),
      ];
    case 'peace':
      return [
        makeHand({
          ...opts,
          index: 'extended',
          middle: 'extended',
          ring: 'curled',
          pinky: 'curled',
          vSpread: 0.45,
          thumbTip: (h, sc, s) => ({ x: h[13].x, y: h[13].y + 0.1 * sc }),
        }),
      ];
    case 'fist':
      return [
        makeHand({
          ...opts,
          index: 'curled',
          middle: 'curled',
          ring: 'curled',
          pinky: 'curled',
          thumbTip: (h, sc, s) => ({ x: h[10].x, y: h[10].y + 0.15 * sc }),
        }),
      ];
    case 'openPalm':
      return [
        makeHand({
          ...opts,
          index: 'extended',
          middle: 'extended',
          ring: 'extended',
          pinky: 'extended',
        }),
      ];
    default:
      throw new Error(`Unknown pose ${name}`);
  }
}

function runHold(ctrl, landmarks, { startMs = 1000, durationMs = 1050, stepMs = 50, phase = 'visible', bgCaptured = true, countdownRemaining = 0 } = {}) {
  let lastRes = null;
  let triggered = null;
  for (let t = startMs; t <= startMs + durationMs; t += stepMs) {
    lastRes = ctrl.update({
      landmarks,
      dtMs: stepMs,
      nowMs: t,
      phase,
      bgCaptured,
      countdownRemaining,
    });
    if (lastRes.triggeredGesture) {
      triggered = lastRes.triggeredGesture;
    }
  }
  return { triggered, lastRes };
}

test('Static poses classify uniquely for both hands and multiple scales', () => {
  const cases = [
    ['namaste2', 'namaste'],
    ['snap', 'snap'],
    ['ok', 'ok'],
    ['peace', 'peace'],
    ['fist', 'fist'],
  ];

  for (const [poseName, expected] of cases) {
    for (const mirror of [false, true]) {
      for (const scale of [0.08, 0.15, 0.25]) {
        const ctrl = Gestures.createGestureController();
        const lm = makePose(poseName, { mirror, scale });
        const frame = ctrl.classifyFrame(lm, 33, 1000);
        assert.equal(
          frame.gesture,
          expected,
          `Failed ${poseName} (mirror=${mirror}, scale=${scale}): got ${frame.gesture}, debug=${frame.debug}`
        );
        assert.equal(frame.ambiguous, false);
      }
    }
  }
});

test('Each static gesture triggers after 1s hold and respects cooldown + release', () => {
  for (const [poseName, expected] of [
    ['namaste2', 'namaste'],
    ['snap', 'snap'],
    ['peace', 'peace'],
    ['fist', 'fist'],
    ['ok', 'ok'],
  ]) {
    const ctrl = Gestures.createGestureController();
    const lm = makePose(poseName);

    // 500ms is not enough
    const half = runHold(ctrl, lm, { startMs: 1000, durationMs: 500 });
    assert.equal(half.triggered, null);
    assert.ok(half.lastRes.progress > 0.4 && half.lastRes.progress < 0.7);

    // Completing 1000ms triggers
    const full = runHold(ctrl, lm, { startMs: 1550, durationMs: 600 });
    assert.equal(full.triggered, expected);

    // Holding continuously during and after cooldown MUST NOT re-trigger without releasing
    const heldAfter = runHold(ctrl, lm, { startMs: 2200, durationMs: 3500 });
    assert.equal(heldAfter.triggered, null, `${expected} re-triggered without release`);

    // Release for 300ms, then hold again -> re-arms and triggers
    runHold(ctrl, [], { startMs: 5800, durationMs: 350 });
    const second = runHold(ctrl, lm, { startMs: 6200, durationMs: 1100 });
    assert.equal(second.triggered, expected);
  }
});

test('Wave requires >= 3 direction changes within 1.5s and still open palm does NOT trigger', () => {
  // Still open palm for 2 seconds -> must NOT trigger
  {
    const ctrl = Gestures.createGestureController();
    const stillPalm = makePose('openPalm', { ox: 0.5 });
    const res = runHold(ctrl, stillPalm, { startMs: 1000, durationMs: 2000 });
    assert.equal(res.triggered, null);
  }

  // Only 2 direction changes -> must NOT trigger
  {
    const ctrl = Gestures.createGestureController();
    const xs = [0.50, 0.56, 0.44, 0.56]; // right, then left (1), then right (2)
    let triggered = null;
    xs.forEach((ox, i) => {
      const res = ctrl.update({
        landmarks: makePose('openPalm', { ox }),
        dtMs: 200,
        nowMs: 1000 + i * 200,
        phase: 'visible',
        bgCaptured: true,
        countdownRemaining: 0,
      });
      if (res.triggeredGesture) triggered = res.triggeredGesture;
    });
    assert.equal(triggered, null);
  }

  // 3 direction changes spread over > 1.5s -> must NOT trigger
  {
    const ctrl = Gestures.createGestureController();
    const steps = [
      { t: 1000, ox: 0.50 },
      { t: 1200, ox: 0.58 }, // dir +1
      { t: 2000, ox: 0.42 }, // change 1 @ 2000
      { t: 2900, ox: 0.58 }, // change 2 @ 2900
      { t: 3800, ox: 0.42 }, // change 3 @ 3800 (change 1 at 2000 expired > 1500ms ago)
    ];
    let triggered = null;
    for (let i = 0; i < steps.length; i += 1) {
      const dtMs = i === 0 ? 33 : steps[i].t - steps[i - 1].t;
      const res = ctrl.update({
        landmarks: makePose('openPalm', { ox: steps[i].ox }),
        dtMs,
        nowMs: steps[i].t,
        phase: 'visible',
        bgCaptured: true,
        countdownRemaining: 0,
      });
      if (res.triggeredGesture) triggered = res.triggeredGesture;
    }
    assert.equal(triggered, null);
  }

  // 3 direction changes within 1.5s -> MUST trigger wave
  {
    const ctrl = Gestures.createGestureController();
    const steps = [
      { t: 1000, ox: 0.50 },
      { t: 1200, ox: 0.58 }, // dir +1
      { t: 1450, ox: 0.42 }, // change 1
      { t: 1700, ox: 0.58 }, // change 2
      { t: 1950, ox: 0.42 }, // change 3
    ];
    let triggered = null;
    for (let i = 0; i < steps.length; i += 1) {
      const dtMs = i === 0 ? 33 : steps[i].t - steps[i - 1].t;
      const res = ctrl.update({
        landmarks: makePose('openPalm', { ox: steps[i].ox }),
        dtMs,
        nowMs: steps[i].t,
        phase: 'visible',
        bgCaptured: true,
        countdownRemaining: 0,
      });
      if (res.triggeredGesture) triggered = res.triggeredGesture;
    }
    assert.equal(triggered, 'wave');
  }
});

test('Ambiguous poses trigger nothing', () => {
  const ctrl = Gestures.createGestureController();

  // Two different gestures simultaneously (left hand peace, right hand fist)
  const twoDifferent = [
    makePose('peace', { ox: 0.3 })[0],
    makePose('fist', { ox: 0.7, mirror: true })[0],
  ];
  const frame = ctrl.classifyFrame(twoDifferent, 33, 1000);
  assert.equal(frame.gesture, null);
  assert.equal(frame.ambiguous, true);

  const res = runHold(ctrl, twoDifferent, { startMs: 1000, durationMs: 1200 });
  assert.equal(res.triggered, null);
});

test('No gesture triggers during capture countdown or without captured background', () => {
  const ctrl = Gestures.createGestureController();
  const peace = makePose('peace');

  const duringCountdown = runHold(ctrl, peace, {
    startMs: 1000,
    durationMs: 1200,
    countdownRemaining: 2,
    bgCaptured: true,
  });
  assert.equal(duringCountdown.triggered, null);
  assert.equal(duringCountdown.lastRes.progress, 0);

  const withoutBg = runHold(ctrl, peace, {
    startMs: 3000,
    durationMs: 1200,
    countdownRemaining: 0,
    bgCaptured: false,
    phase: 'visible',
  });
  assert.equal(withoutBg.triggered, null);
});

test('One hand is namaste only right after two hands came together', () => {
  const lone = Gestures.createGestureController();
  assert.equal(runHold(lone, makePose('namaste1'), { durationMs: 2000 }).triggered, null);

  const joined = Gestures.createGestureController();
  joined.classifyFrame(makePose('namaste2'), 33, 1000);
  assert.equal(runHold(joined, makePose('namaste1'), { startMs: 1050 }).triggered, 'namaste');

  const late = Gestures.createGestureController();
  late.classifyFrame(makePose('namaste2'), 33, 1000);
  assert.equal(runHold(late, makePose('namaste1'), { startMs: 3000 }).triggered, null);
});

test('Peace and a turned waving hand never read as namaste', () => {
  const narrow = makePose('peace', { edgeOn: true, vSpread: 0.05 });
  for (const lm of [narrow, [narrow[0], narrow[0]], [...makePose('openPalm'), ...makePose('openPalm')]]) {
    const ctrl = Gestures.createGestureController();
    ctrl.classifyFrame(makePose('namaste2'), 33, 900);
    assert.notEqual(ctrl.classifyFrame(lm, 33, 1000).gesture, 'namaste');
  }
});
