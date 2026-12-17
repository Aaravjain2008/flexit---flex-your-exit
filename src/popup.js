(() => {
  'use strict';

  const {
    VALID_GESTURES,
    VALID_EFFECTS,
    DEFAULT_SETTINGS,
    validateSettings,
  } = globalThis.FlexitSettings;

  const GESTURE_LABELS = {
    namaste: 'Namaste (palms together)',
    snap: 'Snap pose',
    peace: 'Peace sign',
    fist: 'Fist',
    wave: 'Wave (side to side)',
    ok: 'OK sign',
  };

  const EFFECT_LABELS = {
    smoke: 'Smoke',
    dust: 'Dust',
    glitch: 'Glitch',
    lightning: 'Lightning',
    ghost: 'Ghost',
    portal: 'Portal',
  };

  const enabledToggle = document.getElementById('enabledToggle');
  const transitionMsInput = document.getElementById('transitionMs');
  const transitionMsVal = document.getElementById('transitionMsVal');
  const smokeColorInput = document.getElementById('smokeColor');
  const gestureList = document.getElementById('gestureList');
  const restoreBtn = document.getElementById('restoreBtn');
  const confirmOffBox = document.getElementById('confirmOffBox');
  const cancelOffBtn = document.getElementById('cancelOffBtn');
  const confirmOffBtn = document.getElementById('confirmOffBtn');
  const openStudioBtn = document.getElementById('openStudioBtn');
  const openGuideBtn = document.getElementById('openGuideBtn');
  const statusMsg = document.getElementById('statusMsg');
  const autoMuteToggle = document.getElementById('autoMuteToggle');
  const soundEffectsToggle = document.getElementById('soundEffectsToggle');
  const leaveAfterExitToggle = document.getElementById('leaveAfterExitToggle');
  const entranceModeToggle = document.getElementById('entranceModeToggle');
  const showDebugToggle = document.getElementById('showDebugToggle');

  let currentSettings = validateSettings(DEFAULT_SETTINGS);

  function setStatus(text) {
    statusMsg.textContent = text;
  }

  function saveSettings(next) {
    currentSettings = validateSettings(next);
    chrome.storage.local.set({ flexitSettings: currentSettings }, () => {
      if (chrome.runtime.lastError) {
        setStatus(`Save error: ${chrome.runtime.lastError.message}`);
      } else {
        setStatus('Saved and applied.');
      }
    });
  }

  function buildGestureRows() {
    gestureList.textContent = '';
    for (const g of VALID_GESTURES) {
      const row = document.createElement('div');
      row.className = 'gesture-row';

      const label = document.createElement('label');
      label.className = 'gesture-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = `gesture-en-${g}`;
      cb.checked = currentSettings.gestures[g].enabled;
      cb.addEventListener('change', () => {
        const next = validateSettings(currentSettings);
        next.gestures[g].enabled = cb.checked;
        saveSettings(next);
      });
      const text = document.createElement('span');
      text.textContent = GESTURE_LABELS[g];
      label.appendChild(cb);
      label.appendChild(text);

      const sel = document.createElement('select');
      sel.id = `gesture-fx-${g}`;
      sel.setAttribute('aria-label', `${GESTURE_LABELS[g]} effect`);
      for (const fx of VALID_EFFECTS) {
        const opt = document.createElement('option');
        opt.value = fx;
        opt.textContent = EFFECT_LABELS[fx];
        sel.appendChild(opt);
      }
      sel.value = currentSettings.gestures[g].effect;
      sel.addEventListener('change', () => {
        const next = validateSettings(currentSettings);
        next.gestures[g].effect = sel.value;
        saveSettings(next);
      });

      row.appendChild(label);
      row.appendChild(sel);
      gestureList.appendChild(row);
    }
  }

  function renderSettings(settings) {
    currentSettings = validateSettings(settings);
    enabledToggle.checked = currentSettings.enabled;
    transitionMsInput.value = String(currentSettings.transitionMs);
    transitionMsVal.textContent = String(currentSettings.transitionMs);
    smokeColorInput.value = currentSettings.smokeColor;
    autoMuteToggle.checked = currentSettings.autoMute;
    soundEffectsToggle.checked = currentSettings.soundEffects;
    leaveAfterExitToggle.checked = currentSettings.leaveAfterExit;
    entranceModeToggle.checked = currentSettings.entranceMode;
    showDebugToggle.checked = currentSettings.showDebug;
    buildGestureRows();
  }

  async function queryOpenMeetVanished() {
    return new Promise((resolve) => {
      chrome.tabs.query({}, (tabs) => {
        if (chrome.runtime.lastError || !tabs || tabs.length === 0) {
          resolve(false);
          return;
        }
        let pending = tabs.length;
        let anyVanished = false;
        for (const tab of tabs) {
          if (typeof tab.id !== 'number') {
            pending -= 1;
            if (pending === 0) resolve(anyVanished);
            continue;
          }
          chrome.tabs.sendMessage(tab.id, { type: 'FLEXIT_GET_STATE' }, (resp) => {
            void chrome.runtime.lastError;
            if (resp && resp.ok && (resp.isVanished || resp.phase !== 'visible')) {
              anyVanished = true;
            }
            pending -= 1;
            if (pending === 0) resolve(anyVanished);
          });
        }
      });
    });
  }

  function sendRestoreToAllTabs() {
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError || !tabs) return;
      for (const tab of tabs) {
        if (typeof tab.id !== 'number') continue;
        chrome.tabs.sendMessage(tab.id, { type: 'FLEXIT_RESTORE_ME' }, () => {
          void chrome.runtime.lastError;
        });
      }
    });
  }

  enabledToggle.addEventListener('change', async () => {
    if (enabledToggle.checked) {
      confirmOffBox.style.display = 'none';
      saveSettings({ ...currentSettings, enabled: true });
      return;
    }

    const vanished = await queryOpenMeetVanished();
    if (vanished) {
      // Keep enabled until user explicitly confirms
      enabledToggle.checked = true;
      confirmOffBox.style.display = 'block';
      cancelOffBtn.focus();
      setStatus('Confirm before turning off while vanished.');
    } else {
      saveSettings({ ...currentSettings, enabled: false });
    }
  });

  cancelOffBtn.addEventListener('click', () => {
    confirmOffBox.style.display = 'none';
    enabledToggle.checked = true;
    enabledToggle.focus();
    setStatus('Kept active and hidden.');
  });

  confirmOffBtn.addEventListener('click', () => {
    confirmOffBox.style.display = 'none';
    enabledToggle.checked = false;
    saveSettings({ ...currentSettings, enabled: false });
    sendRestoreToAllTabs();
    setStatus('Flexit turned off and camera restored.');
  });

  restoreBtn.addEventListener('click', () => {
    sendRestoreToAllTabs();
    setStatus('Restore signal sent.');
  });

  transitionMsInput.addEventListener('input', () => {
    transitionMsVal.textContent = transitionMsInput.value;
  });
  transitionMsInput.addEventListener('change', () => {
    saveSettings({
      ...currentSettings,
      transitionMs: Number(transitionMsInput.value),
    });
  });

  smokeColorInput.addEventListener('change', () => {
    saveSettings({
      ...currentSettings,
      smokeColor: smokeColorInput.value,
    });
  });

  for (const [el, key] of [
    [autoMuteToggle, 'autoMute'],
    [soundEffectsToggle, 'soundEffects'],
    [leaveAfterExitToggle, 'leaveAfterExit'],
    [entranceModeToggle, 'entranceMode'],
    [showDebugToggle, 'showDebug'],
  ]) {
    el.addEventListener('change', () => {
      saveSettings({
        ...currentSettings,
        [key]: el.checked,
      });
    });
  }

  openStudioBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/studio.html') });
  });

  openGuideBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/guide.html') });
  });

  chrome.storage.local.get({ flexitSettings: DEFAULT_SETTINGS }, (res) => {
    renderSettings(res.flexitSettings);
  });
})();
