(() => {
  const attachedVideos = new WeakSet();
  let ignoreEventsUntil = 0;
  let toastEl = null;
  let toastTimer = null;

  function showToast(text) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      Object.assign(toastEl.style, {
        position: 'fixed',
        top: '22px',
        right: '22px',
        zIndex: '2147483647',
        background: 'rgba(17, 18, 24, 0.92)',
        color: '#b7ef75',
        border: '1px solid rgba(183, 239, 117, 0.45)',
        borderRadius: '10px',
        padding: '10px 14px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        fontWeight: '600',
        boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
        pointerEvents: 'none',
        transition: 'opacity 0.25s ease'
      });
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.opacity = '0';
    }, 2600);
  }

  function findPrimaryVideo() {
    const videos = [...document.querySelectorAll('video')].filter(v => v.readyState > 0 || v.src || v.currentSrc);
    if (!videos.length) return null;
    videos.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
    return videos[0];
  }

  function emitLocalEvent(action, video) {
    if (Date.now() < ignoreEventsUntil) return;
    chrome.runtime.sendMessage({
      type: 'local-video-event',
      action,
      currentTime: video.currentTime,
      paused: video.paused
    }).catch(() => {});
  }

  function attachVideo(video) {
    if (attachedVideos.has(video)) return;
    attachedVideos.add(video);

    video.addEventListener('play', () => emitLocalEvent('play', video));
    video.addEventListener('pause', () => emitLocalEvent('pause', video));
    video.addEventListener('seeked', () => emitLocalEvent('seek', video));
  }

  function scanVideos() {
    document.querySelectorAll('video').forEach(attachVideo);
  }

  const observer = new MutationObserver(scanVideos);
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  scanVideos();

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type !== 'apply-video-sync' || !msg.data) return;

    const video = findPrimaryVideo();
    if (!video) return;

    const { action, currentTime, name } = msg.data;
    ignoreEventsUntil = Date.now() + 900;

    if (Math.abs(video.currentTime - currentTime) > 0.6) {
      try { video.currentTime = currentTime; } catch {}
    }

    if (action === 'play') {
      video.play().catch(() => {});
      showToast(`▶ ${name || 'Partnerin'} oynattı`);
    } else if (action === 'pause') {
      video.pause();
      showToast(`⏸ ${name || 'Partnerin'} duraklattı`);
    } else if (action === 'seek') {
      const m = Math.floor(currentTime / 60);
      const s = Math.floor(currentTime % 60);
      showToast(`⏩ ${name || 'Partnerin'} sardı (${m}:${String(s).padStart(2, '0')})`);
    }
  });
})();
