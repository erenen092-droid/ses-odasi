(() => {
  function getNetflixPlayer() {
    try {
      const videoPlayer = window.netflix?.appContext?.state?.playerApp?.getAPI()?.videoPlayer;
      if (!videoPlayer) return null;
      const sessionIds = videoPlayer.getAllPlayerSessionIds();
      if (!sessionIds || !sessionIds.length) return null;
      const watchId = sessionIds.find(id => id.includes('watch')) || sessionIds[0];
      return videoPlayer.getVideoPlayerBySessionId(watchId);
    } catch {
      return null;
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.data?.source !== 'SES_ODASI_EXT') return;
    const { action, currentTime } = event.data;
    const player = getNetflixPlayer();
    if (!player) return;

    try {
      const targetMs = Math.round(Number(currentTime) * 1000);
      const currentMs = player.getCurrentTime();
      if (Number.isFinite(targetMs) && Math.abs(currentMs - targetMs) > 750) {
        player.seek(targetMs);
      }
      if (action === 'play') {
        if (player.isPaused()) player.play();
      } else if (action === 'pause') {
        if (!player.isPaused()) player.pause();
      }
    } catch {}
  });
})();
