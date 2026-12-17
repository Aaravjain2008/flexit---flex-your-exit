(() => {
  'use strict';

  const btn = document.getElementById('openStudioBtn');
  if (btn) {
    btn.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/studio.html') });
    });
  }
})();
