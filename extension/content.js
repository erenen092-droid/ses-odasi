(() => {
  if (window.__sesOdasiSyncLoaded) return;
  window.__sesOdasiSyncLoaded = true;

  let ignoreEventsUntil = 0;
  let lastSentAt = 0;
  let lastSentKey = '';

  function showToast(text) {
    if (window.top !== window.self) return;
    const container = document.fullscreenElement || document.body;
    if (!container) return;

    let toast = document.getElementById('ses-odasi-sync-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'ses-odasi-sync-toast';
      Object.assign(toast.style, {
        position: 'fixed',
        top: '20px',
        right: '20px',
        zIndex: '2147483647',
        background: 'rgba(15, 23, 42, 0.92)',
        color: '#f8fafc',
        padding: '10px 16px',
        borderRadius: '10px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        fontWeight: '600',
        boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
        border: '1px solid rgba(163, 230, 53, 0.45)',
        transition: 'opacity 0.25s ease',
        pointerEvents: 'none'
      });
    }
    if (toast.parentElement !== container) {
      container.appendChild(toast);
    }
    toast.textContent = text;
    toast.style.opacity = '1';
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
      toast.style.opacity = '0';
    }, 2600);
  }

  function findPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll('video')).filter(v => v.readyState > 0 || v.src || v.currentSrc);
    if (!videos.length) return null;
    videos.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
    return videos[0];
  }

  function sendVideoEvent(action, video) {
    if (Date.now() < ignoreEventsUntil) return;
    if (!video || !Number.isFinite(video.currentTime)) return;
    const now = Date.now();
    const key = `${action}:${Math.round(video.currentTime)}`;
    if (now - lastSentAt < 450 && lastSentKey === key) return;
    if (action === 'seek' && now - lastSentAt < 450) return;
    lastSentAt = now;
    lastSentKey = key;

    chrome.runtime.sendMessage({
      type: 'video-event',
      action,
      currentTime: video.currentTime,
      paused: Boolean(video.paused)
    }).catch(() => {});
  }

  function bindAllVideos() {
    const videos = document.querySelectorAll('video');
    videos.forEach(video => {
      if (video.__sesOdasiBound) return;
      video.__sesOdasiBound = true;
      video.addEventListener('play', () => sendVideoEvent('play', video));
      video.addEventListener('pause', () => sendVideoEvent('pause', video));
      video.addEventListener('seeked', () => sendVideoEvent('seek', video));
    });
  }

  bindAllVideos();
  setInterval(bindAllVideos, 1000);

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type !== 'apply-video-sync' || !msg.data) return;

    const { action, currentTime, paused, name } = msg.data;
    const isNetflix = location.hostname.includes('netflix.com');
    ignoreEventsUntil = Date.now() + (isNetflix ? 3200 : 2000);

    if (isNetflix) {
      window.postMessage({ source: 'SES_ODASI_EXT', action, currentTime, paused }, '*');
    } else {
      const video = findPrimaryVideo();
      if (!video) return;
      if (Math.abs(video.currentTime - currentTime) > 0.6) {
        try { video.currentTime = currentTime; } catch {}
      }
      if (action === 'play') {
        video.play().catch(() => {});
      } else if (action === 'pause') {
        video.pause();
      } else if (action === 'seek') {
        if (paused) video.pause();
        else video.play().catch(() => {});
      }
    }

    if (action === 'play') {
      showToast(`▶ ${name || 'Partnerin'} oynattı`);
    } else if (action === 'pause') {
      showToast(`⏸ ${name || 'Partnerin'} duraklattı`);
    } else if (action === 'seek') {
      const m = Math.floor(currentTime / 60);
      const s = Math.floor(currentTime % 60);
      showToast(`⏩ ${name || 'Partnerin'} sardı (${m}:${String(s).padStart(2, '0')})`);
    }
  });
})();
