(() => {
  'use strict';

  const GESTURE_HOLD_MS = 1000;
  const GESTURE_GRACE_MS = 180;
  const GESTURE_COOLDOWN_MS = 2000;
  const GESTURE_RELEASE_MS = 250;
  const WAVE_WINDOW_MS = 1500;
  const WAVE_MIN_CHANGES = 3;
  const WAVE_MIN_SWING = 0.16;

  const GESTURE_META = {
    namaste: { label: 'Namaste', effect: 'smoke', effectIndex: 0 },
    snap: { label: 'Snap', effect: 'dust', effectIndex: 1 },
    peace: { label: 'Peace', effect: 'glitch', effectIndex: 2 },
    fist: { label: 'Fist', effect: 'lightning', effectIndex: 3 },
    wave: { label: 'Wave', effect: 'ghost', effectIndex: 4 },
    ok: { label: 'OK', effect: 'portal', effectIndex: 5 },
  };

  function dist2D(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function handSize(h) {
    return Math.max(0.02, dist2D(h[0], h[9]));
  }

  function palmCenter(h) {
    const idx = [0, 5, 9, 13, 17];
    let x = 0;
    let y = 0;
    for (let i = 0; i < idx.length; i += 1) {
      x += h[idx[i]].x;
      y += h[idx[i]].y;
    }
    return { x: x / idx.length, y: y / idx.length };
  }

  function fingerMetrics(h, mcp, pip, tip, sz) {
    const tipToWrist = dist2D(h[0], h[tip]) / sz;
    const pipToWrist = Math.max(0.15, dist2D(h[0], h[pip]) / sz);
    const tipToMcp = dist2D(h[mcp], h[tip]) / sz;
    const ratio = tipToWrist / pipToWrist;
    return { tipToWrist, pipToWrist, tipToMcp, ratio };
  }

  function isExtended(m, minRatio = 1.22, minTipMcp = 0.55) {
    return m.ratio >= minRatio && m.tipToMcp >= minTipMcp;
  }

  function isCurled(m, maxRatio = 1.06, maxTipMcp = 0.68) {
    return m.ratio <= maxRatio && m.tipToMcp <= maxTipMcp;
  }

  // Namaste needs all four fingers up. This rules out peace, fist and snap.
  function fingersUp(h) {
    const sz = handSize(h);
    return [[5, 6, 8], [9, 10, 12], [13, 14, 16], [17, 18, 20]].every(
      ([mcp, pip, tip]) => isExtended(fingerMetrics(h, mcp, pip, tip, sz), 1.12, 0.42)
    );
  }

  function evaluateNamaste(landmarks) {
    if (!landmarks || landmarks.length === 0) {
      return { matched: false, debug: '0 hands' };
    }

    if (landmarks.length >= 2) {
      const h0 = landmarks[0];
      const h1 = landmarks[1];
      const sz0 = handSize(h0);
      const sz1 = handSize(h1);
      const avgSz = (sz0 + sz1) * 0.5;

      const palmDist = dist2D(palmCenter(h0), palmCenter(h1)) / avgSz;
      const tipDist = dist2D(h0[12], h1[12]) / avgSz;
      const wristDist = dist2D(h0[0], h1[0]) / avgSz;
      const up0 = (h0[0].y - h0[12].y) / sz0;
      const up1 = (h1[0].y - h1[12].y) / sz1;
      const minUp = Math.min(up0, up1);

      const matched =
        palmDist < 0.85 &&
        tipDist < 0.95 &&
        wristDist < 1.05 &&
        minUp > 0.65 &&
        fingersUp(h0) &&
        fingersUp(h1);

      const debug = `2H palm=${palmDist.toFixed(2)} tip=${tipDist.toFixed(2)} wr=${wristDist.toFixed(2)} up=${minUp.toFixed(2)} -> ${matched ? 'MATCH' : 'no'}`;
      return { matched, debug };
    }

    // 1-hand fallback: palms pressed together often occlude into one edge-on hand
    const h = landmarks[0];
    const sz = handSize(h);
    const widthRatio = dist2D(h[5], h[17]) / sz;
    const extRatio = dist2D(h[0], h[12]) / sz;
    const upward = (h[0].y - h[12].y) / sz;
    const tipSpread = dist2D(h[8], h[12]) / sz;
    const xTilt = Math.abs(h[12].x - h[0].x) / sz;

    const matched =
      fingersUp(h) &&
      widthRatio < 0.50 &&
      extRatio > 1.35 &&
      upward > 1.05 &&
      tipSpread < 0.48 &&
      xTilt < 0.95;

    const debug = `1H w=${widthRatio.toFixed(2)} ext=${extRatio.toFixed(2)} up=${upward.toFixed(2)} spr=${tipSpread.toFixed(2)} -> ${matched ? 'MATCH' : 'no'}`;
    return { matched, debug };
  }

  function evaluateSingleHandPoses(h) {
    const sz = handSize(h);
    const idx = fingerMetrics(h, 5, 6, 8, sz);
    const mid = fingerMetrics(h, 9, 10, 12, sz);
    const ring = fingerMetrics(h, 13, 14, 16, sz);
    const pinky = fingerMetrics(h, 17, 18, 20, sz);

    const thumbIndexDist = dist2D(h[4], h[8]) / sz;
    const thumbMidDist = dist2D(h[4], h[12]) / sz;
    const thumbIndexMcpDist = dist2D(h[4], h[5]) / sz;
    const thumbMidMcpDist = dist2D(h[4], h[9]) / sz;
    const vSpread = dist2D(h[8], h[12]) / sz;
    const widthRatio = dist2D(h[5], h[17]) / sz;
    const indexUp = (h[0].y - h[8].y) / sz;

    const matches = [];

    // 1. Snap pose: thumb tip touching middle tip, index up, ring & little curled
    const snapMatch =
      thumbMidDist < 0.42 &&
      thumbIndexDist > 0.55 &&
      isExtended(idx, 1.22, 0.60) &&
      indexUp > 0.65 &&
      isCurled(ring) &&
      isCurled(pinky);
    if (snapMatch) matches.push('snap');

    // 2. OK sign: thumb tip touching index tip, middle, ring & little extended
    const okMatch =
      thumbIndexDist < 0.42 &&
      thumbMidDist > 0.55 &&
      isExtended(mid, 1.20, 0.60) &&
      isExtended(ring, 1.15, 0.50) &&
      isExtended(pinky, 1.12, 0.42);
    if (okMatch) matches.push('ok');

    // 3. Peace sign: index & middle extended & separated, ring & little curled
    const peaceMatch =
      isExtended(idx, 1.22, 0.60) &&
      isExtended(mid, 1.22, 0.60) &&
      isCurled(ring) &&
      isCurled(pinky) &&
      vSpread > 0.25 &&
      thumbMidDist > 0.50 &&
      widthRatio >= 0.45;
    if (peaceMatch) matches.push('peace');

    // 4. Fist: all four fingers curled, thumb tucked near palm/fingers
    const fistMatch =
      isCurled(idx) &&
      isCurled(mid) &&
      isCurled(ring) &&
      isCurled(pinky) &&
      thumbMidMcpDist < 0.95 &&
      thumbIndexDist > 0.22;
    if (fistMatch) matches.push('fist');

    // 5. Open palm (candidate for Wave movement)
    const openPalm =
      isExtended(idx, 1.20, 0.58) &&
      isExtended(mid, 1.20, 0.58) &&
      isExtended(ring, 1.16, 0.50) &&
      isExtended(pinky, 1.12, 0.42) &&
      widthRatio >= 0.48 &&
      thumbIndexMcpDist > 0.28;

    const debug =
      `ti=${thumbIndexDist.toFixed(2)} tm=${thumbMidDist.toFixed(2)} ` +
      `ext=[${idx.ratio.toFixed(2)},${mid.ratio.toFixed(2)},${ring.ratio.toFixed(2)},${pinky.ratio.toFixed(2)}] ` +
      `w=${widthRatio.toFixed(2)}`;

    return { matches, openPalm, sz, palmX: palmCenter(h).x, debug };
  }

  function createGestureController() {
    const wave = {
      anchorX: null,
      dir: 0,
      changes: [],
      graceMs: 0,
    };

    const ctrl = {
      holdMs: 0,
      holdGesture: null,
      progress: 0,
      graceMs: 0,
      cooldownUntil: 0,
      requireRelease: false,
      releaseMs: 0,
      lastDetected: null,
      lastDebug: 'Waiting for hands...',
    };

    // One visible hand only counts as namaste if two hands just came together
    // at that spot. A lone peace sign or waving hand never qualifies.
    const PAIR_MEMORY_MS = 800;
    let pair = null;

    function checkPair(landmarks, res, nowMs) {
      if (landmarks.length >= 2) {
        const [a, b] = landmarks.map(palmCenter);
        const sz = (handSize(landmarks[0]) + handSize(landmarks[1])) / 2;
        const gap = dist2D(a, b) / sz;
        // A tiny gap with identical wrists is one hand detected twice.
        const duplicate = dist2D(landmarks[0][0], landmarks[1][0]) / sz < 0.08 && gap < 0.08;
        if (duplicate) return { matched: false, debug: 'same hand seen twice' };
        if (gap < 2.5) pair = { t: nowMs, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return res;
      }
      if (!res.matched) return res;
      const h = landmarks[0];
      const near = pair && nowMs - pair.t <= PAIR_MEMORY_MS
        && dist2D(palmCenter(h), pair) / handSize(h) < 1.2;
      if (!near) return { matched: false, debug: `${res.debug} (needs both hands first)` };
      pair.t = nowMs;
      return res;
    }

    function resetWave() {
      wave.anchorX = null;
      wave.dir = 0;
      wave.changes = [];
      wave.graceMs = 0;
    }

    function updateWave(dtMs, nowMs, openPalmHand) {
      // Prune changes outside the 1.5s window
      while (wave.changes.length > 0 && nowMs - wave.changes[0] > WAVE_WINDOW_MS) {
        wave.changes.shift();
      }

      if (!openPalmHand) {
        wave.graceMs += dtMs;
        if (wave.graceMs >= GESTURE_GRACE_MS) {
          resetWave();
        }
        return { matched: false, changes: wave.changes.length };
      }

      wave.graceMs = 0;
      const x = openPalmHand.palmX;
      const sz = openPalmHand.sz;

      if (wave.anchorX === null) {
        wave.anchorX = x;
        wave.dir = 0;
      } else {
        const delta = (x - wave.anchorX) / sz;
        if (wave.dir === 0) {
          if (delta >= WAVE_MIN_SWING) {
            wave.dir = 1;
            wave.anchorX = x;
          } else if (delta <= -WAVE_MIN_SWING) {
            wave.dir = -1;
            wave.anchorX = x;
          }
        } else if (wave.dir === 1) {
          if (x > wave.anchorX) {
            wave.anchorX = x;
          } else if ((wave.anchorX - x) / sz >= WAVE_MIN_SWING) {
            wave.dir = -1;
            wave.anchorX = x;
            wave.changes.push(nowMs);
          }
        } else if (wave.dir === -1) {
          if (x < wave.anchorX) {
            wave.anchorX = x;
          } else if ((x - wave.anchorX) / sz >= WAVE_MIN_SWING) {
            wave.dir = 1;
            wave.anchorX = x;
            wave.changes.push(nowMs);
          }
        }
      }

      return {
        matched: wave.changes.length >= WAVE_MIN_CHANGES,
        changes: wave.changes.length,
      };
    }

    function classifyFrame(landmarks, dtMs, nowMs) {
      if (!landmarks || landmarks.length === 0) {
        updateWave(dtMs, nowMs, null);
        return { gesture: null, ambiguous: false, debug: '0 hands' };
      }

      const namasteRes = checkPair(landmarks, evaluateNamaste(landmarks), nowMs);
      const handEvals = [];
      for (let i = 0; i < Math.min(2, landmarks.length); i += 1) {
        handEvals.push(evaluateSingleHandPoses(landmarks[i]));
      }

      // Collect all static pose matches across visible hands
      const staticMatches = new Set();
      if (namasteRes.matched) {
        staticMatches.add('namaste');
      }
      for (const ev of handEvals) {
        for (const m of ev.matches) {
          staticMatches.add(m);
        }
      }

      // Open palm hand for wave (only if no static pose already matched on that hand)
      let openPalmHand = null;
      if (!namasteRes.matched) {
        for (const ev of handEvals) {
          if (ev.openPalm && ev.matches.length === 0) {
            openPalmHand = ev;
            break;
          }
        }
      }

      const waveRes = updateWave(dtMs, nowMs, openPalmHand);
      if (waveRes.matched) {
        staticMatches.add('wave');
      }

      const allMatches = Array.from(staticMatches);
      if (allMatches.length > 1) {
        return {
          gesture: null,
          ambiguous: true,
          debug: `Ambiguous (${allMatches.join('+')}) | ${handEvals[0].debug}`,
        };
      }

      if (allMatches.length === 1) {
        const g = allMatches[0];
        const info = g === 'namaste'
          ? namasteRes.debug
          : g === 'wave'
            ? `wave changes=${waveRes.changes}/${WAVE_MIN_CHANGES} | ${handEvals[0].debug}`
            : handEvals[0].debug;
        return {
          gesture: g,
          ambiguous: false,
          waveChanges: waveRes.changes,
          debug: `${GESTURE_META[g].label}: ${info}`,
        };
      }

      const waveInfo = openPalmHand
        ? ` | palm wave=${waveRes.changes}/${WAVE_MIN_CHANGES}`
        : '';
      return {
        gesture: null,
        ambiguous: false,
        waveChanges: waveRes.changes,
        debug: `${handEvals[0].debug}${waveInfo}`,
      };
    }

    function update({ landmarks, dtMs, nowMs, phase, bgCaptured, countdownRemaining }) {
      const frame = classifyFrame(landmarks, dtMs, nowMs);
      ctrl.lastDetected = frame.gesture;
      ctrl.lastDebug = frame.debug;

      if (countdownRemaining > 0) {
        ctrl.holdMs = 0;
        ctrl.holdGesture = null;
        ctrl.progress = 0;
        ctrl.graceMs = 0;
        return {
          triggeredGesture: null,
          detectedGesture: frame.gesture,
          progress: 0,
          inCooldown: nowMs < ctrl.cooldownUntil,
          requireRelease: ctrl.requireRelease,
          debug: frame.debug,
        };
      }

      if (nowMs < ctrl.cooldownUntil) {
        ctrl.holdMs = 0;
        ctrl.holdGesture = null;
        ctrl.progress = 0;
        ctrl.graceMs = 0;
        if (!frame.gesture) {
          ctrl.releaseMs += dtMs;
          if (ctrl.releaseMs >= GESTURE_RELEASE_MS) {
            ctrl.requireRelease = false;
          }
        } else {
          ctrl.releaseMs = 0;
        }
        return {
          triggeredGesture: null,
          detectedGesture: frame.gesture,
          progress: 0,
          inCooldown: true,
          requireRelease: ctrl.requireRelease,
          debug: frame.debug,
        };
      }

      if (ctrl.requireRelease) {
        ctrl.holdMs = 0;
        ctrl.holdGesture = null;
        ctrl.progress = 0;
        if (!frame.gesture) {
          ctrl.releaseMs += dtMs;
          if (ctrl.releaseMs >= GESTURE_RELEASE_MS) {
            ctrl.requireRelease = false;
            ctrl.releaseMs = 0;
          }
        } else {
          ctrl.releaseMs = 0;
        }
        return {
          triggeredGesture: null,
          detectedGesture: frame.gesture,
          progress: 0,
          inCooldown: false,
          requireRelease: ctrl.requireRelease,
          debug: frame.debug,
        };
      }

      // While visible, require captured background before any exit gesture can arm.
      // While vanished, only the gesture that hid the user can bring them back.
      const isTransitioning = phase === 'exiting' || phase === 'returning';
      if (isTransitioning || (phase === 'visible' && !bgCaptured)) {
        ctrl.holdMs = 0;
        ctrl.holdGesture = null;
        ctrl.progress = 0;
        return {
          triggeredGesture: null,
          detectedGesture: frame.gesture,
          progress: 0,
          inCooldown: false,
          requireRelease: false,
          debug: frame.debug,
        };
      }

      let triggeredGesture = null;

      if (frame.gesture) {
        if (ctrl.holdGesture !== frame.gesture) {
          ctrl.holdGesture = frame.gesture;
          ctrl.holdMs = 0;
        }
        ctrl.graceMs = 0;

        if (frame.gesture === 'wave') {
          // Wave already requires >= 3 direction changes across ~1.0-1.5s
          ctrl.holdMs = GESTURE_HOLD_MS;
          ctrl.progress = 1;
        } else {
          ctrl.holdMs += dtMs;
          ctrl.progress = Math.min(1, ctrl.holdMs / GESTURE_HOLD_MS);
        }

        if (ctrl.holdMs >= GESTURE_HOLD_MS) {
          triggeredGesture = frame.gesture;
          ctrl.holdMs = 0;
          ctrl.holdGesture = null;
          ctrl.progress = 0;
          ctrl.cooldownUntil = nowMs + GESTURE_COOLDOWN_MS;
          ctrl.requireRelease = true;
          ctrl.releaseMs = 0;
          resetWave();
        }
      } else {
        ctrl.graceMs += dtMs;
        if (ctrl.graceMs >= GESTURE_GRACE_MS) {
          ctrl.holdMs = 0;
          ctrl.holdGesture = null;
          ctrl.progress = 0;
        }
        // Show partial wave progress while actively waving toward 3 changes
        if (frame.waveChanges > 0 && frame.waveChanges < WAVE_MIN_CHANGES) {
          ctrl.progress = frame.waveChanges / WAVE_MIN_CHANGES;
        }
      }

      return {
        triggeredGesture,
        detectedGesture: frame.gesture,
        progress: ctrl.progress,
        inCooldown: false,
        requireRelease: ctrl.requireRelease,
        debug: frame.debug,
      };
    }

    function reset(cooldownMs = 0, nowMs = 0) {
      ctrl.holdMs = 0;
      ctrl.holdGesture = null;
      ctrl.progress = 0;
      ctrl.graceMs = 0;
      ctrl.releaseMs = 0;
      ctrl.requireRelease = false;
      ctrl.cooldownUntil = cooldownMs > 0 ? nowMs + cooldownMs : 0;
      pair = null;
      resetWave();
    }

    return {
      update,
      reset,
      classifyFrame,
    };
  }

  const api = {
    GESTURE_HOLD_MS,
    GESTURE_GRACE_MS,
    GESTURE_COOLDOWN_MS,
    GESTURE_RELEASE_MS,
    WAVE_WINDOW_MS,
    WAVE_MIN_CHANGES,
    GESTURE_META,
    evaluateNamaste,
    evaluateSingleHandPoses,
    createGestureController,
  };

  if (typeof window !== 'undefined') {
    window.FlexitGestures = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
