(() => {
  'use strict';

  const ASSET_URLS = {
    wasm: chrome.runtime.getURL('vendor/mediapipe/wasm/vision_wasm_internal.wasm'),
    handModel: chrome.runtime.getURL('models/hand_landmarker.task'),
    segModel: chrome.runtime.getURL('models/selfie_segmenter.tflite'),
  };

  let assetsPromise = null;
  let assetsSent = false;
  let latestMeetState = { phase: 'visible', isVanished: false };

  async function fetchArrayBuffer(url) {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to load local asset ${url}: ${res.status}`);
    }
    return res.arrayBuffer();
  }

  function loadAllAssets() {
    if (!assetsPromise) {
      assetsPromise = Promise.all([
        fetchArrayBuffer(ASSET_URLS.wasm),
        fetchArrayBuffer(ASSET_URLS.handModel),
        fetchArrayBuffer(ASSET_URLS.segModel),
      ]);
    }
    return assetsPromise;
  }

  function postSettingsToMain(rawSettings) {
    // content_main.js validates these before use.
    window.postMessage(
      {
        source: 'flexit-isolated',
        type: 'FLEXIT_SETTINGS',
        settings: rawSettings,
      },
      window.location.origin
    );
  }

  function loadAndPostSettings() {
    chrome.storage.local.get({ flexitSettings: null }, (res) => {
      postSettingsToMain(res.flexitSettings);
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.flexitSettings) {
      postSettingsToMain(changes.flexitSettings.newValue);
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'FLEXIT_GET_STATE') {
      sendResponse({ ok: true, ...latestMeetState });
      return false;
    }
    if (msg.type === 'FLEXIT_RESTORE_ME') {
      window.postMessage(
        { source: 'flexit-isolated', type: 'FLEXIT_RESTORE_ME' },
        window.location.origin
      );
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // Start preloading immediately at document_start.
  loadAllAssets().catch(() => {});

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'flexit-main') return;

    if (data.type === 'FLEXIT_STATE') {
      if (typeof data.phase === 'string') {
        latestMeetState = {
          phase: data.phase,
          isVanished: Boolean(data.isVanished),
        };
      }
      return;
    }

    if (data.type !== 'FLEXIT_REQUEST_ASSETS') {
      return;
    }
    loadAndPostSettings();

    if (assetsSent) return;

    try {
      const [wasm, handModel, segModel] = await loadAllAssets();
      if (assetsSent) return;
      assetsSent = true;
      window.postMessage(
        {
          source: 'flexit-isolated',
          type: 'FLEXIT_ASSETS',
          wasm,
          handModel,
          segModel,
        },
        window.location.origin,
        [wasm, handModel, segModel]
      );
    } catch (err) {
      window.postMessage(
        {
          source: 'flexit-isolated',
          type: 'FLEXIT_ASSETS_ERROR',
          error: err instanceof Error ? err.message : String(err),
        },
        window.location.origin
      );
    }
  });
})();
