(() => {
  'use strict';

  const VisionLib = window.Vision;
  const SettingsLib = window.FlexitSettings;
  const GesturesLib = window.FlexitGestures;
  const EffectsLib = window.FlexitEffects;
  const MediaPipeLib = window.FlexitMediaPipe;

  const TARGET_FPS = 30;
  const FRAME_INTERVAL_MS = Math.round(1000 / TARGET_FPS);
  const CAPTURE_COUNTDOWN_SEC = 3;

  const state = {
    settings: SettingsLib.validateSettings(SettingsLib.DEFAULT_SETTINGS),
    streamStatus: 'Waiting for Meet camera...',
    handStatus: 'Loading...',
    segStatus: 'Loading...',
    handsDetected: 0,
    lastSegMs: null,

    // Phase: 'visible' | 'exiting' | 'vanished' | 'returning'
    phase: 'visible',
    isVanished: false,
    transitionStartMs: 0,
    vanishedByGesture: null,
    activeEffect: 'smoke',

    // Background capture
    bgCaptured: false,
    bgStatus: 'Not captured',
    bgWidth: 0,
    bgHeight: 0,
    bgDeviceId: '',
    bgCanvas: null,
    bgNeedsUpload: false,
    countdownRemaining: 0,
    countdownTimer: null,

    // Gesture state
    gestureController: GesturesLib.createGestureController(),
    detectedGesture: null,
    gestureProgress: 0,
    gestureInCooldown: false,
    gestureRequireRelease: false,
    gestureDebug: 'Waiting for hands...',

    // Part 4B optional features state
    micWasMutedBeforeVanish: null,
    meetNotice: null,

    error: null,
    handLandmarker: null,
    imageSegmenter: null,
    handDelegate: null,
    segDelegate: null,
    activePipeline: null,
  };

  // --- Accessible, Trusted-Types-safe HUD (no innerHTML) ---
  const hudRefs = {
    root: null,
    streamEl: null,
    phaseEl: null,
    bgEl: null,
    handEl: null,
    segEl: null,
    gestureLabelEl: null,
    gestureBarFillEl: null,
    gestureDebugEl: null,
    noticeEl: null,
    errorEl: null,
    captureBtn: null,
    restoreBtn: null,
  };

  // --- Optional Part 4B Helpers (Auto-mute, Leave call, Sound effects) ---
  let audioCtx = null;

  function playTransitionSound(kind) {
    if (!state.settings.soundEffects) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      if (kind === 'exit') {
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(190, now + 0.28);
      } else {
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.exponentialRampToValueAtTime(580, now + 0.28);
      }
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    } catch (_) {}
  }

  function findMeetMicButton() {
    const candidates = document.querySelectorAll(
      'button[data-is-muted], [role="button"][data-is-muted], button[aria-label*="microphone" i], [role="button"][aria-label*="microphone" i]'
    );
    for (const el of candidates) {
      const label = (el.getAttribute('aria-label') || '').toLowerCase();
      if (
        el.hasAttribute('data-is-muted') ||
        label.includes('turn off microphone') ||
        label.includes('turn on microphone')
      ) {
        return el;
      }
    }
    return null;
  }

  function isMeetMicMuted(btn) {
    if (btn.hasAttribute('data-is-muted')) {
      return btn.getAttribute('data-is-muted') === 'true';
    }
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    if (label.includes('turn on microphone')) return true;
    if (label.includes('turn off microphone')) return false;
    return btn.getAttribute('aria-pressed') === 'true';
  }

  function applyAutoMuteOnExit() {
    if (!state.settings.autoMute) return;
    const btn = findMeetMicButton();
    if (!btn) {
      state.meetNotice = 'Meet microphone button not found; mic state unchanged.';
      updateHud();
      return;
    }
    state.meetNotice = null;
    const muted = isMeetMicMuted(btn);
    state.micWasMutedBeforeVanish = muted;
    if (!muted) {
      btn.click();
    }
  }

  function restoreMicOnReturn() {
    const wasMuted = state.micWasMutedBeforeVanish;
    state.micWasMutedBeforeVanish = null;
    if (!state.settings.autoMute || wasMuted !== false) {
      // Never unmute if the user was already muted before vanishing.
      return;
    }
    const btn = findMeetMicButton();
    if (!btn) {
      state.meetNotice = 'Meet microphone button not found; mic stayed muted.';
      updateHud();
      return;
    }
    if (isMeetMicMuted(btn)) {
      btn.click();
    }
  }

  function findMeetLeaveButton() {
    return document.querySelector(
      'button[aria-label*="Leave call" i], [role="button"][aria-label*="Leave call" i]'
    );
  }

  function leaveMeetingAfterExit() {
    if (!state.settings.leaveAfterExit) return;
    const btn = findMeetLeaveButton();
    if (!btn) {
      state.meetNotice = 'Meet "Leave call" button not found; stayed in meeting.';
      updateHud();
      return;
    }
    state.meetNotice = null;
    btn.click();
  }

  function phaseDisplayLabel() {
    const effectName = state.activeEffect;
    switch (state.phase) {
      case 'exiting':
        return `Exiting (${effectName})...`;
      case 'vanished': {
        const gLabel = state.vanishedByGesture
          ? GesturesLib.GESTURE_META[state.vanishedByGesture]?.label || state.vanishedByGesture
          : 'gesture';
        return `Vanished (return with ${gLabel})`;
      }
      case 'returning':
        return `Returning (${effectName})...`;
      default:
        return 'Visible';
    }
  }

  function updateHud() {
    if (!hudRefs.root) return;
    const showDbg = Boolean(state.settings.showDebug);
    hudRefs.streamEl.style.display = showDbg ? 'block' : 'none';
    hudRefs.handEl.style.display = showDbg ? 'block' : 'none';
    hudRefs.segEl.style.display = showDbg ? 'block' : 'none';
    hudRefs.gestureDebugEl.style.display = showDbg ? 'block' : 'none';

    hudRefs.streamEl.textContent = `Stream: ${state.streamStatus}`;
    hudRefs.phaseEl.textContent = `State: ${phaseDisplayLabel()}`;
    hudRefs.phaseEl.style.color =
      state.phase === 'vanished'
        ? '#f87171'
        : state.phase === 'visible'
          ? '#86efac'
          : '#fbbf24';

    const bgText =
      state.countdownRemaining > 0
        ? `Capturing in ${state.countdownRemaining}s... (step out of frame)`
        : state.bgStatus;
    hudRefs.bgEl.textContent = `Background: ${bgText}`;

    const handExtra = state.handLandmarker ? ` | Hands: ${state.handsDetected}` : '';
    hudRefs.handEl.textContent = `HandLandmarker: ${state.handStatus}${handExtra}`;
    const segExtra = state.lastSegMs !== null ? ` (${state.lastSegMs} ms)` : '';
    hudRefs.segEl.textContent = `ImageSegmenter: ${state.segStatus}${segExtra}`;

    // Gesture progress (local HUD only, never in outgoing video)
    const pct = Math.round(state.gestureProgress * 100);
    const detMeta = state.detectedGesture
      ? GesturesLib.GESTURE_META[state.detectedGesture]
      : null;
    const detLabel = detMeta ? `${detMeta.label} -> ${detMeta.effect}` : 'None';

    if (!state.settings.enabled && state.phase === 'visible') {
      hudRefs.gestureLabelEl.textContent = 'Flexit: Paused (disabled in popup)';
    } else if (!state.bgCaptured && state.phase === 'visible') {
      hudRefs.gestureLabelEl.textContent = `Gesture (${detLabel}): Capture background first`;
    } else if (state.countdownRemaining > 0) {
      hudRefs.gestureLabelEl.textContent = 'Gesture: Paused during countdown';
    } else if (state.gestureInCooldown) {
      hudRefs.gestureLabelEl.textContent = `Gesture (${detLabel}): Cooldown...`;
    } else if (state.gestureRequireRelease) {
      hudRefs.gestureLabelEl.textContent = `Gesture (${detLabel}): Release pose to re-arm`;
    } else if (
      state.phase === 'vanished' &&
      state.detectedGesture &&
      state.detectedGesture !== state.vanishedByGesture
    ) {
      const needLabel =
        GesturesLib.GESTURE_META[state.vanishedByGesture]?.label || state.vanishedByGesture;
      hudRefs.gestureLabelEl.textContent = `Gesture (${detLabel}): Need ${needLabel} to return`;
    } else if (pct > 0) {
      hudRefs.gestureLabelEl.textContent = `Gesture (${detLabel}): ${pct}%`;
    } else {
      hudRefs.gestureLabelEl.textContent = `Gesture: ${detLabel}`;
    }
    hudRefs.gestureBarFillEl.style.width = `${pct}%`;
    hudRefs.gestureBarFillEl.style.background =
      pct >= 100 ? '#22c55e' : '#38bdf8';
    hudRefs.gestureDebugEl.textContent = state.gestureDebug;

    if (hudRefs.captureBtn) {
      if (state.countdownRemaining > 0) {
        hudRefs.captureBtn.textContent = `Cancel capture (${state.countdownRemaining}s)`;
        hudRefs.captureBtn.style.background = '#d97706';
      } else {
        hudRefs.captureBtn.textContent = state.bgCaptured
          ? 'Recapture background'
          : 'Capture background';
        hudRefs.captureBtn.style.background = state.bgCaptured ? '#0f766e' : '#2563eb';
      }
      const canCapture = Boolean(state.activePipeline) && state.phase === 'visible';
      hudRefs.captureBtn.disabled = !canCapture;
      hudRefs.captureBtn.style.opacity = canCapture ? '1' : '0.5';
    }

    if (hudRefs.restoreBtn) {
      const canRestore = state.phase !== 'visible';
      hudRefs.restoreBtn.textContent = 'Restore me (Alt+Shift+R)';
      hudRefs.restoreBtn.style.background = canRestore ? '#dc2626' : '#334155';
      hudRefs.restoreBtn.style.opacity = canRestore ? '1' : '0.7';
    }

    if (hudRefs.noticeEl) {
      if (state.meetNotice) {
        hudRefs.noticeEl.textContent = state.meetNotice;
        hudRefs.noticeEl.style.display = 'block';
      } else {
        hudRefs.noticeEl.textContent = '';
        hudRefs.noticeEl.style.display = 'none';
      }
    }

    if (state.error) {
      hudRefs.errorEl.textContent = `Error: ${state.error}`;
      hudRefs.errorEl.style.display = 'block';
    } else {
      hudRefs.errorEl.textContent = '';
      hudRefs.errorEl.style.display = 'none';
    }
  }

  function startOrCancelCapture() {
    if (state.countdownTimer !== null) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
      state.countdownRemaining = 0;
      updateHud();
      return;
    }
    if (!state.activePipeline || state.phase !== 'visible') return;

    state.countdownRemaining = CAPTURE_COUNTDOWN_SEC;
    updateHud();

    state.countdownTimer = setInterval(() => {
      state.countdownRemaining -= 1;
      if (state.countdownRemaining <= 0) {
        clearInterval(state.countdownTimer);
        state.countdownTimer = null;
        state.countdownRemaining = 0;
        if (state.activePipeline) {
          const ok = state.activePipeline.captureBackground();
          if (!ok) {
            state.bgStatus = 'Capture failed (camera not ready)';
          }
        }
      }
      updateHud();
    }, 1000);
  }

  function postMeetState() {
    window.postMessage(
      {
        source: 'flexit-main',
        type: 'FLEXIT_STATE',
        phase: state.phase,
        isVanished: state.isVanished,
      },
      window.location.origin
    );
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
    state.activeEffect = 'smoke';
    state.error = null;
    state.meetNotice = null;
    state.gestureProgress = 0;
    state.gestureController.reset(800, performance.now());
    if (state.activePipeline) {
      state.activePipeline.enableOutgoingVideo();
    }
    restoreMicOnReturn();
    postMeetState();
    updateHud();
  }

  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyR') {
      e.preventDefault();
      restoreMeNow();
    }
  });

  function mountHud() {
    if (hudRefs.root || !document.body) return;

    const root = document.createElement('aside');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Flexit Controls and Diagnostics');
    Object.assign(root.style, {
      position: 'fixed',
      bottom: '16px',
      left: '16px',
      zIndex: '2147483647',
      background: 'rgba(15, 23, 42, 0.94)',
      color: '#f8fafc',
      border: '1px solid rgba(148, 163, 184, 0.35)',
      borderRadius: '10px',
      padding: '8px 10px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '12px',
      lineHeight: '1.45',
      width: 'auto',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
    });

    const header = document.createElement('div');
    Object.assign(header.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      marginBottom: '0px',
      fontWeight: '700',
      fontSize: '13px',
    });

    const title = document.createElement('span');
    title.textContent = 'Flexit';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.textContent = 'Show';
    collapseBtn.setAttribute('aria-expanded', 'false');
    collapseBtn.setAttribute('aria-label', 'Toggle Flexit diagnostics');
    Object.assign(collapseBtn.style, {
      background: 'transparent',
      color: '#cbd5e1',
      border: '1px solid rgba(148, 163, 184, 0.4)',
      borderRadius: '6px',
      padding: '2px 8px',
      fontSize: '11px',
      cursor: 'pointer',
    });

    const body = document.createElement('div');
    body.style.display = 'none';

    collapseBtn.addEventListener('click', () => {
      const hidden = body.style.display === 'none';
      body.style.display = hidden ? 'block' : 'none';
      root.style.width = hidden ? '310px' : 'auto';
      header.style.marginBottom = hidden ? '6px' : '0px';
      collapseBtn.textContent = hidden ? 'Hide' : 'Show';
      collapseBtn.setAttribute('aria-expanded', String(hidden));
    });

    header.appendChild(title);
    header.appendChild(collapseBtn);

    const streamEl = document.createElement('div');
    const phaseEl = document.createElement('div');
    phaseEl.style.fontWeight = '600';
    const bgEl = document.createElement('div');
    const handEl = document.createElement('div');
    const segEl = document.createElement('div');

    // Namaste hold progress bar (local HUD only)
    const namasteWrap = document.createElement('div');
    Object.assign(namasteWrap.style, {
      marginTop: '6px',
      padding: '6px 8px',
      borderRadius: '6px',
      background: 'rgba(30, 41, 59, 0.85)',
      border: '1px solid rgba(148, 163, 184, 0.25)',
    });
    const namasteLabelEl = document.createElement('div');
    namasteLabelEl.style.fontWeight = '600';
    namasteLabelEl.style.marginBottom = '4px';

    const namasteBarBg = document.createElement('div');
    Object.assign(namasteBarBg.style, {
      width: '100%',
      height: '6px',
      borderRadius: '999px',
      background: 'rgba(148, 163, 184, 0.25)',
      overflow: 'hidden',
      marginBottom: '4px',
    });
    const namasteBarFillEl = document.createElement('div');
    Object.assign(namasteBarFillEl.style, {
      width: '0%',
      height: '100%',
      background: '#38bdf8',
      transition: 'width 60ms linear',
    });
    namasteBarBg.appendChild(namasteBarFillEl);

    const namasteDebugEl = document.createElement('div');
    Object.assign(namasteDebugEl.style, {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '10.5px',
      color: '#cbd5e1',
      wordBreak: 'break-word',
    });

    namasteWrap.appendChild(namasteLabelEl);
    namasteWrap.appendChild(namasteBarBg);
    namasteWrap.appendChild(namasteDebugEl);

    function makeButton(onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      Object.assign(btn.style, {
        marginTop: '6px',
        width: '100%',
        padding: '6px 10px',
        borderRadius: '6px',
        border: 'none',
        color: '#ffffff',
        fontWeight: '600',
        fontSize: '12px',
        cursor: 'pointer',
      });
      btn.addEventListener('click', onClick);
      return btn;
    }

    const captureBtn = makeButton(startOrCancelCapture);
    const restoreBtn = makeButton(restoreMeNow);

    const noticeEl = document.createElement('div');
    noticeEl.setAttribute('role', 'status');
    Object.assign(noticeEl.style, {
      display: 'none',
      marginTop: '6px',
      padding: '6px 8px',
      borderRadius: '6px',
      background: 'rgba(217, 119, 6, 0.22)',
      border: '1px solid #fbbf24',
      color: '#fde68a',
      wordBreak: 'break-word',
    });

    const errorEl = document.createElement('div');
    errorEl.setAttribute('role', 'alert');
    Object.assign(errorEl.style, {
      display: 'none',
      marginTop: '6px',
      padding: '6px 8px',
      borderRadius: '6px',
      background: 'rgba(220, 38, 38, 0.25)',
      border: '1px solid #f87171',
      color: '#fecaca',
      wordBreak: 'break-word',
    });

    body.appendChild(streamEl);
    body.appendChild(phaseEl);
    body.appendChild(bgEl);
    body.appendChild(handEl);
    body.appendChild(segEl);
    body.appendChild(namasteWrap);
    body.appendChild(captureBtn);
    body.appendChild(restoreBtn);
    body.appendChild(noticeEl);
    body.appendChild(errorEl);

    root.appendChild(header);
    root.appendChild(body);
    document.body.appendChild(root);

    hudRefs.root = root;
    hudRefs.streamEl = streamEl;
    hudRefs.phaseEl = phaseEl;
    hudRefs.bgEl = bgEl;
    hudRefs.handEl = handEl;
    hudRefs.segEl = segEl;
    hudRefs.gestureLabelEl = namasteLabelEl;
    hudRefs.gestureBarFillEl = namasteBarFillEl;
    hudRefs.gestureDebugEl = namasteDebugEl;
    hudRefs.captureBtn = captureBtn;
    hudRefs.restoreBtn = restoreBtn;
    hudRefs.noticeEl = noticeEl;
    hudRefs.errorEl = errorEl;
    updateHud();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountHud, { once: true });
  } else {
    mountHud();
  }

  function handleFatalError(err, context) {
    const msg = err instanceof Error ? err.message : String(err);
    state.error = `${context}: ${msg}`;
    console.error(`[Flexit] ${state.error}`, err);

    const hiddenOrTransitioning = state.isVanished || state.phase !== 'visible';
    if (hiddenOrTransitioning && state.activePipeline) {
      // Never reveal the user if vanished when an error occurs: disable video.
      state.activePipeline.disableOutgoingVideo();
      state.error = `${state.error} (Camera disabled to keep you hidden)`;
    }
    updateHud();
  }

  // Gesture detection, WebGL effects, settings, and MediaPipe loader are loaded
  // from src/settings.js, src/gestures.js, src/effects.js, and src/mediapipe_loader.js.

  async function initMediaPipe(wasm, handModel, segModel) {
    try {
      state.handStatus = 'Initializing...';
      updateHud();
      const handRes = await MediaPipeLib.createTaskWithFallback(
        VisionLib.HandLandmarker.createFromOptions.bind(VisionLib.HandLandmarker),
        wasm,
        { modelAssetBuffer: new Uint8Array(handModel) },
        { runningMode: 'VIDEO', numHands: 2 }
      );
      state.handLandmarker = handRes.instance;
      state.handDelegate = handRes.delegate;
      state.handStatus = `Ready (${handRes.delegate})`;
      updateHud();
    } catch (err) {
      state.handStatus = 'Failed';
      handleFatalError(err, 'HandLandmarker init');
    }

    try {
      state.segStatus = 'Initializing...';
      updateHud();
      const segRes = await MediaPipeLib.createTaskWithFallback(
        VisionLib.ImageSegmenter.createFromOptions.bind(VisionLib.ImageSegmenter),
        wasm,
        { modelAssetBuffer: new Uint8Array(segModel) },
        {
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        }
      );
      state.imageSegmenter = segRes.instance;
      state.segDelegate = segRes.delegate;
      state.segStatus = `Ready (${segRes.delegate})`;
      updateHud();
    } catch (err) {
      state.segStatus = 'Failed';
      handleFatalError(err, 'ImageSegmenter init');
    }
  }

  function requestAssetsFromIsolated() {
    let received = false;
    let attempts = 0;

    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'flexit-isolated') return;

      if (data.type === 'FLEXIT_ASSETS') {
        received = true;
        initMediaPipe(data.wasm, data.handModel, data.segModel);
      } else if (data.type === 'FLEXIT_ASSETS_ERROR') {
        received = true;
        state.handStatus = 'Asset error';
        state.segStatus = 'Asset error';
        handleFatalError(new Error(data.error), 'Asset load');
      } else if (data.type === 'FLEXIT_SETTINGS') {
        state.settings = SettingsLib.validateSettings(data.settings);
        updateHud();
      } else if (data.type === 'FLEXIT_RESTORE_ME') {
        restoreMeNow();
      }
    });

    const ping = () => {
      if (received || attempts >= 40) return;
      attempts += 1;
      window.postMessage(
        { source: 'flexit-main', type: 'FLEXIT_REQUEST_ASSETS' },
        window.location.origin
      );
      setTimeout(ping, 150);
    };
    ping();
  }

  requestAssetsFromIsolated();

  // --- Camera Stream Pipeline ---
  async function createProcessedStream(rawStream) {
    const rawVideoTrack = rawStream.getVideoTracks()[0];
    if (!rawVideoTrack) {
      return rawStream;
    }

    const audioTracks = rawStream.getAudioTracks();
    const settings = rawVideoTrack.getSettings ? rawVideoTrack.getSettings() : {};
    const initWidth = settings.width || 1280;
    const initHeight = settings.height || 720;
    const deviceId = settings.deviceId || rawVideoTrack.label || '';

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = new MediaStream([rawVideoTrack]);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(), 3000);
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = (e) => {
        clearTimeout(timer);
        reject(e);
      };
    });

    await video.play().catch(() => {});

    let width = video.videoWidth || initWidth;
    let height = video.videoHeight || initHeight;

    // Require background recapture if camera resolution or device changed
    if (
      state.bgCaptured &&
      (state.bgWidth !== width ||
        state.bgHeight !== height ||
        state.bgDeviceId !== deviceId)
    ) {
      state.bgCaptured = false;
      state.bgStatus = 'Recapture required (camera changed)';
      if (state.isVanished || state.phase !== 'visible') {
        state.error = 'Camera changed while vanished (Camera disabled to keep you hidden)';
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      handleFatalError(new Error('WebGL context lost'), 'WebGL');
    });

    let renderer;
    let rendererKind = 'WebGL';
    try {
      renderer = EffectsLib.createWebGLRenderer(canvas);
      if (state.bgCaptured && state.bgCanvas) {
        renderer.uploadBackground(state.bgCanvas);
      }
    } catch (webglErr) {
      // Fallback to 2D canvas if WebGL fails
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) throw webglErr;
      rendererKind = '2D Fallback';
      state.error = `WebGL unavailable (${webglErr.message}); using 2D fallback`;
      renderer = {
        uploadBackground() {},
        uploadMask() {},
        render({ video: vid, phaseInt, progress }) {
          if (canvas.width !== vid.videoWidth || canvas.height !== vid.videoHeight) {
            if (vid.videoWidth > 0 && vid.videoHeight > 0) {
              canvas.width = vid.videoWidth;
              canvas.height = vid.videoHeight;
            }
          }
          if ((phaseInt === 2 || (phaseInt === 1 && progress > 0.5)) && state.bgCanvas) {
            ctx2d.drawImage(state.bgCanvas, 0, 0, canvas.width, canvas.height);
          } else {
            ctx2d.drawImage(vid, 0, 0, canvas.width, canvas.height);
          }
        },
        destroy() {},
      };
    }

    const processedStream = canvas.captureStream(TARGET_FPS);
    for (const audioTrack of audioTracks) {
      processedStream.addTrack(audioTrack);
    }

    const processedVideoTrack = processedStream.getVideoTracks()[0];
    let running = true;
    let loopTimer = null;
    let lastTimestampMs = -1;
    let lastTickMs = performance.now();
    let frameCount = 0;

    function stopPipeline() {
      if (!running) return;
      running = false;
      if (loopTimer !== null) {
        clearTimeout(loopTimer);
        loopTimer = null;
      }
      try {
        rawVideoTrack.stop();
      } catch (_) {}
      try {
        renderer.destroy();
      } catch (_) {}
      video.srcObject = null;
      if (state.activePipeline === pipelineApi) {
        state.activePipeline = null;
        state.streamStatus = 'Stopped';
        updateHud();
      }
    }

    const origStop = processedVideoTrack.stop.bind(processedVideoTrack);
    processedVideoTrack.stop = () => {
      stopPipeline();
      origStop();
    };

    rawVideoTrack.addEventListener('ended', () => {
      stopPipeline();
    });

    const pipelineApi = {
      disableOutgoingVideo() {
        processedVideoTrack.enabled = false;
        rawVideoTrack.enabled = false;
      },
      enableOutgoingVideo() {
        processedVideoTrack.enabled = true;
        rawVideoTrack.enabled = true;
      },
      captureBackground() {
        if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
          return false;
        }
        const bgCanvas = state.bgCanvas || document.createElement('canvas');
        bgCanvas.width = video.videoWidth;
        bgCanvas.height = video.videoHeight;
        const ctx = bgCanvas.getContext('2d');
        if (!ctx) return false;
        ctx.drawImage(video, 0, 0, bgCanvas.width, bgCanvas.height);

        state.bgCanvas = bgCanvas;
        state.bgWidth = bgCanvas.width;
        state.bgHeight = bgCanvas.height;
        state.bgDeviceId = deviceId;
        state.bgCaptured = true;
        state.bgNeedsUpload = true;
        state.bgStatus = `Captured (${bgCanvas.width}x${bgCanvas.height})`;
        return true;
      },
    };
    state.activePipeline = pipelineApi;
    if (state.settings.entranceMode && state.phase === 'visible') {
      state.phase = 'vanished';
      state.isVanished = true;
      if (state.bgCaptured && state.bgCanvas) {
        const firstEnabled =
          SettingsLib.VALID_GESTURES.find((g) => state.settings.gestures[g]?.enabled) ||
          'namaste';
        state.vanishedByGesture = firstEnabled;
        state.activeEffect = state.settings.gestures[firstEnabled]?.effect || 'smoke';
        applyAutoMuteOnExit();
      } else {
        pipelineApi.disableOutgoingVideo();
        state.error =
          'Entrance mode: no valid background yet (Camera kept off to keep you hidden)';
      }
      postMeetState();
    } else if (state.isVanished && !state.bgCaptured) {
      pipelineApi.disableOutgoingVideo();
    }
    state.streamStatus = `Active (${rendererKind} ${width}x${height} @ ${TARGET_FPS}fps)`;
    updateHud();

    function handleGestureUpdate(dtMs, nowMs, handResult) {
      if (!state.settings.enabled && state.phase === 'visible') {
        state.gestureController.reset();
        state.detectedGesture = null;
        state.gestureProgress = 0;
        state.gestureInCooldown = false;
        state.gestureRequireRelease = false;
        state.gestureDebug = 'Paused (disabled in popup)';
        return;
      }

      const res = state.gestureController.update({
        landmarks: handResult?.landmarks,
        dtMs,
        nowMs,
        phase: state.phase,
        bgCaptured: state.bgCaptured,
        countdownRemaining: state.countdownRemaining,
      });

      const detEnabled =
        res.detectedGesture && state.settings.gestures[res.detectedGesture]?.enabled;

      state.detectedGesture = res.detectedGesture;
      state.gestureProgress = detEnabled || state.phase === 'vanished' ? res.progress : 0;
      state.gestureInCooldown = res.inCooldown;
      state.gestureRequireRelease = res.requireRelease;
      state.gestureDebug = res.debug;

      if (!res.triggeredGesture) return;

      const gestureCfg = state.settings.gestures[res.triggeredGesture];
      if (state.phase === 'visible' && state.bgCaptured) {
        if (!gestureCfg || !gestureCfg.enabled) return;
        state.vanishedByGesture = res.triggeredGesture;
        state.activeEffect = gestureCfg.effect || 'smoke';
        state.phase = 'exiting';
        state.isVanished = true;
        state.transitionStartMs = nowMs;
        playTransitionSound('exit');
        applyAutoMuteOnExit();
        postMeetState();
        updateHud();
      } else if (
        state.phase === 'vanished' &&
        res.triggeredGesture === state.vanishedByGesture
      ) {
        state.phase = 'returning';
        state.isVanished = true;
        state.transitionStartMs = nowMs;
        playTransitionSound('return');
        postMeetState();
        updateHud();
      }
    }

    function processTick() {
      if (!running) return;
      const startMs = performance.now();
      const dtMs = Math.min(100, Math.max(0, startMs - lastTickMs));
      lastTickMs = startMs;

      try {
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          // Detect mid-stream resolution change
          if (video.videoWidth !== width || video.videoHeight !== height) {
            width = video.videoWidth;
            height = video.videoHeight;
            canvas.width = width;
            canvas.height = height;
            state.streamStatus = `Active (${rendererKind} ${width}x${height} @ ${TARGET_FPS}fps)`;
            if (state.bgCaptured && (state.bgWidth !== width || state.bgHeight !== height)) {
              state.bgCaptured = false;
              state.bgStatus = 'Recapture required (resolution changed)';
              if (state.isVanished || state.phase !== 'visible') {
                handleFatalError(
                  new Error('Camera resolution changed while vanished'),
                  'Safety check'
                );
                return;
              }
            }
          }

          if (state.bgNeedsUpload && state.bgCanvas) {
            renderer.uploadBackground(state.bgCanvas);
            state.bgNeedsUpload = false;
          }

          // Advance transition phase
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
              postMeetState();
              updateHud();
              leaveMeetingAfterExit();
            }
          } else if (state.phase === 'returning') {
            progress = Math.min(1, (startMs - state.transitionStartMs) / transitionMs);
            if (progress >= 1) {
              state.phase = 'visible';
              state.isVanished = false;
              state.vanishedByGesture = null;
              state.activeEffect = 'smoke';
              progress = 0;
              restoreMicOnReturn();
              postMeetState();
              updateHud();
            }
          }

          const nowMs = Math.floor(startMs);
          const canInfer = nowMs > lastTimestampMs;
          if (canInfer) {
            lastTimestampMs = nowMs;

            // Always read the raw camera for gestures so return works while vanished
            if (state.handLandmarker) {
              const handResult = state.handLandmarker.detectForVideo(video, nowMs);
              state.handsDetected = handResult?.landmarks?.length || 0;
              handleGestureUpdate(dtMs, startMs, handResult);
            }

            // Run segmentation every frame during transitions so mask follows the user
            const inTransition =
              state.phase === 'exiting' || state.phase === 'returning';
            if (state.imageSegmenter && inTransition) {
              const segStart = performance.now();
              const segResult = state.imageSegmenter.segmentForVideo(video, nowMs);
              if (segResult) {
                const masks = segResult.confidenceMasks;
                if (masks && masks.length > 0) {
                  const personMask = masks.length >= 2 ? masks[1] : masks[0];
                  const floatData = personMask.getAsFloat32Array();
                  renderer.uploadMask(floatData, personMask.width, personMask.height);
                }
                if (typeof segResult.close === 'function') {
                  segResult.close();
                }
              }
              state.lastSegMs = Math.round(performance.now() - segStart);
            }
          }

          // Safety: if vanished/transitioning without a captured background, never show live frame
          if (state.phase !== 'visible' && !state.bgCaptured) {
            handleFatalError(
              new Error('Missing background while vanished'),
              'Safety check'
            );
            return;
          }

          const phaseInt =
            state.phase === 'visible'
              ? 0
              : state.phase === 'exiting'
                ? 1
                : state.phase === 'vanished'
                  ? 2
                  : 3;

          renderer.render({
            video,
            uploadVideo: state.phase !== 'vanished',
            phaseInt,
            progress,
            timeSec: startMs * 0.001,
            effectId: EffectsLib.EFFECT_IDS[state.activeEffect] ?? 0,
            smokeColorRgb: SettingsLib.hexToRgb01(state.settings.smokeColor),
          });
          frameCount += 1;

          if (frameCount % 6 === 0) {
            updateHud();
          }
        }
      } catch (err) {
        handleFatalError(err, 'Frame processing');
      } finally {
        scheduleNext(startMs);
      }
    }

    function scheduleNext(startMs) {
      if (running) {
        const elapsed = performance.now() - startMs;
        const delay = Math.max(4, FRAME_INTERVAL_MS - elapsed);
        loopTimer = setTimeout(processTick, delay);
      }
    }

    // Use setTimeout instead of requestAnimationFrame so processing continues when unfocused.
    loopTimer = setTimeout(processTick, 0);
    return processedStream;
  }

  // --- Wrap navigator.mediaDevices.getUserMedia ---
  if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

    navigator.mediaDevices.getUserMedia = async function wrappedGetUserMedia(constraints) {
      if (!constraints || !constraints.video) {
        return origGetUserMedia(constraints);
      }

      const rawStream = await origGetUserMedia(constraints);
      try {
        return await createProcessedStream(rawStream);
      } catch (err) {
        handleFatalError(err, 'Stream wrapper fallback');
        if (state.phase !== 'visible') {
          rawStream.getTracks().forEach((t) => t.stop());
          throw err;
        }
        return rawStream;
      }
    };
  } else {
    state.streamStatus = 'navigator.mediaDevices unavailable';
    updateHud();
  }
})();
