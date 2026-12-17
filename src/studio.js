(() => {
  'use strict';

  const VisionLib = globalThis.Vision;
  const SettingsLib = globalThis.FlexitSettings;
  const GesturesLib = globalThis.FlexitGestures;
  const EffectsLib = globalThis.FlexitEffects;
  const MediaPipeLib = globalThis.FlexitMediaPipe;

  const TARGET_FPS = 30;
  const FRAME_INTERVAL_MS = Math.round(1000 / TARGET_FPS);
  const CAPTURE_COUNTDOWN_SEC = 3;

  const previewCanvas = document.getElementById('previewCanvas');
  const rawVideo = document.getElementById('rawVideo');
  const statusCam = document.getElementById('statusCam');
  const statusPhase = document.getElementById('statusPhase');
  const statusBg = document.getElementById('statusBg');
  const statusHand = document.getElementById('statusHand');
  const statusSeg = document.getElementById('statusSeg');
  const gestureLabel = document.getElementById('gestureLabel');
  const gestureBar = document.getElementById('gestureBar');
  const gestureDebug = document.getElementById('gestureDebug');
  const camBtn = document.getElementById('camBtn');
  const captureBtn = document.getElementById('captureBtn');
  const restoreBtn = document.getElementById('restoreBtn');
  const previewEffectSel = document.getElementById('previewEffectSel');
  const triggerEffectBtn = document.getElementById('triggerEffectBtn');
  const openGuideBtn = document.getElementById('openGuideBtn');
  const errorBox = document.getElementById('errorBox');

  const state = {
    settings: SettingsLib.validateSettings(SettingsLib.DEFAULT_SETTINGS),
    running: false,
    stream: null,
    renderer: null,
    loopTimer: null,
    lastTickMs: 0,
    lastTimestampMs: -1,

    phase: 'visible',
    isVanished: false,
    transitionStartMs: 0,
    vanishedByGesture: null,
    activeEffect: 'smoke',

    bgCaptured: false,
    bgCanvas: null,
    bgNeedsUpload: false,
    bgStatus: 'Not captured',
    countdownRemaining: 0,
    countdownTimer: null,

    gestureController: GesturesLib.createGestureController(),
    detectedGesture: null,
    gestureProgress: 0,
    gestureInCooldown: false,
    gestureRequireRelease: false,
    gestureDebugText: 'Waiting for camera...',

    handLandmarker: null,
    imageSegmenter: null,
    error: null,
  };

  function showError(msg) {
    state.error = msg;
    errorBox.textContent = msg ? `Error: ${msg}` : '';
    errorBox.style.display = msg ? 'block' : 'none';
  }

  function updateUi() {
    statusCam.textContent = state.running ? 'Camera: Active' : 'Camera: Stopped';
    camBtn.textContent = state.running ? 'Stop Camera' : 'Start Camera';

    if (state.phase === 'exiting') {
      statusPhase.textContent = `State: Exiting (${state.activeEffect})...`;
      statusPhase.style.color = '#fbbf24';
    } else if (state.phase === 'vanished') {
      statusPhase.textContent = `State: Vanished (${state.activeEffect})`;
      statusPhase.style.color = '#f87171';
    } else if (state.phase === 'returning') {
      statusPhase.textContent = `State: Returning (${state.activeEffect})...`;
      statusPhase.style.color = '#fbbf24';
    } else {
      statusPhase.textContent = 'State: Visible';
      statusPhase.style.color = '#86efac';
    }

    statusBg.textContent =
      state.countdownRemaining > 0
        ? `Background: Capturing in ${state.countdownRemaining}s... (step out of frame)`
        : `Background: ${state.bgStatus}`;

    const pct = Math.round(state.gestureProgress * 100);
    const meta = state.detectedGesture
      ? GesturesLib.GESTURE_META[state.detectedGesture]
      : null;
    const label = meta ? `${meta.label} -> ${meta.effect}` : 'None';
    gestureLabel.textContent =
      state.countdownRemaining > 0
        ? 'Gesture: Paused during countdown'
        : pct > 0
          ? `Gesture (${label}): ${pct}%`
          : `Gesture: ${label}`;
    gestureBar.style.width = `${pct}%`;
    gestureDebug.textContent = state.gestureDebugText;

    captureBtn.disabled = !state.running || state.phase !== 'visible';
    captureBtn.textContent =
      state.countdownRemaining > 0
        ? `Cancel capture (${state.countdownRemaining}s)`
        : state.bgCaptured
          ? 'Recapture background'
          : 'Capture background';

    restoreBtn.style.background = state.phase !== 'visible' ? '#dc2626' : '#334155';
    triggerEffectBtn.disabled = !state.running || !state.bgCaptured || (state.phase !== 'visible' && state.phase !== 'vanished');
    triggerEffectBtn.textContent = state.phase === 'vanished' ? 'Return' : 'Exit';
  }

  async function loadMediaPipe() {
    try {
      const [wasm, handModel, segModel] = await Promise.all([
        fetch(chrome.runtime.getURL('vendor/mediapipe/wasm/vision_wasm_internal.wasm')).then((r) => r.arrayBuffer()),
        fetch(chrome.runtime.getURL('models/hand_landmarker.task')).then((r) => r.arrayBuffer()),
        fetch(chrome.runtime.getURL('models/selfie_segmenter.tflite')).then((r) => r.arrayBuffer()),
      ]);

      statusHand.textContent = 'HandLandmarker: Initializing...';
      const handRes = await MediaPipeLib.createTaskWithFallback(
        VisionLib.HandLandmarker.createFromOptions.bind(VisionLib.HandLandmarker),
        wasm,
        { modelAssetBuffer: new Uint8Array(handModel) },
        { runningMode: 'VIDEO', numHands: 2 }
      );
      state.handLandmarker = handRes.instance;
      statusHand.textContent = `HandLandmarker: Ready (${handRes.delegate})`;

      statusSeg.textContent = 'ImageSegmenter: Initializing...';
      const segRes = await MediaPipeLib.createTaskWithFallback(
        VisionLib.ImageSegmenter.createFromOptions.bind(VisionLib.ImageSegmenter),
        wasm,
        { modelAssetBuffer: new Uint8Array(segModel) },
        { runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true }
      );
      state.imageSegmenter = segRes.instance;
      statusSeg.textContent = `ImageSegmenter: Ready (${segRes.delegate})`;
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  function captureBackground() {
    if (rawVideo.readyState < 2 || rawVideo.videoWidth <= 0) return false;
    const c = state.bgCanvas || document.createElement('canvas');
    c.width = rawVideo.videoWidth;
    c.height = rawVideo.videoHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(rawVideo, 0, 0, c.width, c.height);
    state.bgCanvas = c;
    state.bgCaptured = true;
    state.bgNeedsUpload = true;
    state.bgStatus = `Captured (${c.width}x${c.height})`;
    return true;
  }

  function startOrCancelCapture() {
    if (state.countdownTimer !== null) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
      state.countdownRemaining = 0;
      updateUi();
      return;
    }
    if (!state.running || state.phase !== 'visible') return;
    state.countdownRemaining = CAPTURE_COUNTDOWN_SEC;
    updateUi();
    state.countdownTimer = setInterval(() => {
      state.countdownRemaining -= 1;
      if (state.countdownRemaining <= 0) {
        clearInterval(state.countdownTimer);
        state.countdownTimer = null;
        state.countdownRemaining = 0;
        if (!captureBackground()) {
          state.bgStatus = 'Capture failed (camera not ready)';
        }
      }
      updateUi();
    }, 1000);
  }

  function restoreMeNow() {
    if (state.countdownTimer !== null) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
      state.countdownRemaining = 0;
    }
    state.phase = 'visible';
    state.isVanished = false;
    state.vanishedByGesture = null;
    state.gestureProgress = 0;
    state.gestureController.reset(800, performance.now());
    showError(null);
    updateUi();
  }

  function scheduleNext(startMs) {
    if (!state.running) return;
    const delay = Math.max(4, FRAME_INTERVAL_MS - (performance.now() - startMs));
    state.loopTimer = setTimeout(processTick, delay);
  }

  function processTick() {
    if (!state.running) return;
    const startMs = performance.now();
    const dtMs = Math.min(100, Math.max(0, startMs - state.lastTickMs));
    state.lastTickMs = startMs;

    try {
      if (rawVideo.readyState >= 2 && rawVideo.videoWidth > 0 && rawVideo.videoHeight > 0) {
        if (state.bgNeedsUpload && state.bgCanvas && state.renderer) {
          state.renderer.uploadBackground(state.bgCanvas);
          state.bgNeedsUpload = false;
        }

        // The detailed effects need longer to read.
        const transitionMs =
          (state.settings.transitionMs || 1100) * (['dust', 'portal', 'glitch', 'ghost'].includes(state.activeEffect) ? 2.6 : state.activeEffect === 'smoke' ? 2.2 : 1);
        let progress = 0;
        if (state.phase === 'exiting') {
          progress = Math.min(1, (startMs - state.transitionStartMs) / transitionMs);
          if (progress >= 1) {
            state.phase = 'vanished';
            state.isVanished = true;
            progress = 1;
            updateUi();
          }
        } else if (state.phase === 'returning') {
          progress = Math.min(1, (startMs - state.transitionStartMs) / transitionMs);
          if (progress >= 1) {
            state.phase = 'visible';
            state.isVanished = false;
            state.vanishedByGesture = null;
            progress = 0;
            updateUi();
          }
        }

        const nowMs = Math.floor(startMs);
        if (nowMs > state.lastTimestampMs) {
          state.lastTimestampMs = nowMs;

          if (state.handLandmarker) {
            const handRes = state.handLandmarker.detectForVideo(rawVideo, nowMs);
            const gRes = state.gestureController.update({
              landmarks: handRes?.landmarks,
              dtMs,
              nowMs: startMs,
              phase: state.phase,
              bgCaptured: state.bgCaptured,
              countdownRemaining: state.countdownRemaining,
            });
            state.detectedGesture = gRes.detectedGesture;
            state.gestureProgress = gRes.progress;
            state.gestureDebugText = gRes.debug;

            if (gRes.triggeredGesture) {
              const cfg = state.settings.gestures[gRes.triggeredGesture];
              if (state.phase === 'visible' && state.bgCaptured && cfg?.enabled) {
                state.vanishedByGesture = gRes.triggeredGesture;
                state.activeEffect = cfg.effect || 'smoke';
                state.phase = 'exiting';
                state.isVanished = true;
                state.transitionStartMs = startMs;
              } else if (
                state.phase === 'vanished' &&
                gRes.triggeredGesture === state.vanishedByGesture
              ) {
                state.phase = 'returning';
                state.isVanished = true;
                state.transitionStartMs = startMs;
              }
            }
          }

          const inTransition = state.phase === 'exiting' || state.phase === 'returning';
          if (state.imageSegmenter && inTransition && state.renderer) {
            const segRes = state.imageSegmenter.segmentForVideo(rawVideo, nowMs);
            if (segRes) {
              const masks = segRes.confidenceMasks;
              if (masks && masks.length > 0) {
                const m = masks.length >= 2 ? masks[1] : masks[0];
                state.renderer.uploadMask(m.getAsFloat32Array(), m.width, m.height);
              }
              if (typeof segRes.close === 'function') segRes.close();
            }
          }
        }

        const phaseInt =
          state.phase === 'visible'
            ? 0
            : state.phase === 'exiting'
              ? 1
              : state.phase === 'vanished'
                ? 2
                : 3;

        if (state.renderer) {
          state.renderer.render({
            video: rawVideo,
            uploadVideo: state.phase !== 'vanished',
            phaseInt,
            progress,
            timeSec: startMs * 0.001,
            effectId: EffectsLib.EFFECT_IDS[state.activeEffect] ?? 0,
            smokeColorRgb: SettingsLib.hexToRgb01(state.settings.smokeColor),
          });
        }
        updateUi();
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      scheduleNext(startMs);
    }
  }

  async function startCamera() {
    try {
      showError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      state.stream = stream;
      rawVideo.srcObject = stream;
      await rawVideo.play();
      if (!state.renderer) {
        state.renderer = EffectsLib.createWebGLRenderer(previewCanvas);
      }
      state.running = true;
      state.lastTickMs = performance.now();
      updateUi();
      processTick();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  function stopCamera() {
    state.running = false;
    if (state.loopTimer !== null) {
      clearTimeout(state.loopTimer);
      state.loopTimer = null;
    }
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    rawVideo.srcObject = null;
    restoreMeNow();
    updateUi();
  }

  camBtn.addEventListener('click', () => {
    if (state.running) stopCamera();
    else startCamera();
  });
  captureBtn.addEventListener('click', startOrCancelCapture);
  restoreBtn.addEventListener('click', restoreMeNow);

  triggerEffectBtn.addEventListener('click', () => {
    if (!state.running || !state.bgCaptured) return;
    if (state.phase === 'visible') {
      state.activeEffect = previewEffectSel.value;
      state.vanishedByGesture = 'manual';
      state.phase = 'exiting';
      state.isVanished = true;
      state.transitionStartMs = performance.now();
    } else if (state.phase === 'vanished') {
      state.phase = 'returning';
      state.isVanished = true;
      state.transitionStartMs = performance.now();
    }
    updateUi();
  });

  openGuideBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/guide.html') });
  });

  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyR') {
      e.preventDefault();
      restoreMeNow();
    }
  });

  chrome.storage.local.get({ flexitSettings: SettingsLib.DEFAULT_SETTINGS }, (res) => {
    state.settings = SettingsLib.validateSettings(res.flexitSettings);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.flexitSettings) {
      state.settings = SettingsLib.validateSettings(changes.flexitSettings.newValue);
    }
  });

  updateUi();
  loadMediaPipe();
})();
