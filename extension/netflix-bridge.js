(() => {
  function getNetflixPlayer() {
    try {
      const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.();
      const videoPlayer = api?.videoPlayer;
      if (!videoPlayer) return null;
      const sessionIds = videoPlayer.getAllPlayerSessionIds();
      if (!sessionIds || !sessionIds.length) return null;
      for (let i = sessionIds.length - 1; i >= 0; i--) {
        const p = videoPlayer.getVideoPlayerBySessionId(sessionIds[i]);
        if (p && typeof p.getCurrentTime === 'function' && p.getDuration() > 0) {
          return p;
        }
      }
      return videoPlayer.getVideoPlayerBySessionId(sessionIds[0]);
    } catch {
      return null;
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.data?.source !== 'SES_ODASI_EXT') return;
    const { action, currentTime, paused, silent } = event.data;
    const player = getNetflixPlayer();
    if (!player) return;

    try {
      const targetMs = Math.round(Number(currentTime) * 1000);
      const currentMs = player.getCurrentTime();
      const thresholdMs = silent ? 1800 : 900;
      const needsSeek = Number.isFinite(targetMs) && Math.abs(currentMs - targetMs) > thresholdMs;

      if (silent) {
        if (needsSeek) {
          player.seek(targetMs);
          setTimeout(() => {
            try {
              if (paused) player.pause();
              else player.play();
            } catch {}
          }, 150);
        }
        return;
      }

      if (action === 'pause') {
        if (needsSeek) player.seek(targetMs);
        player.pause();
      } else if (action === 'play') {
        if (needsSeek) player.seek(targetMs);
        setTimeout(() => {
          try { player.play(); } catch {}
        }, needsSeek ? 150 : 0);
      } else if (action === 'seek') {
        if (needsSeek) player.seek(targetMs);
        setTimeout(() => {
          try {
            if (paused) player.pause();
            else player.play();
          } catch {}
        }, 150);
      }
    } catch {}
  });
})();
