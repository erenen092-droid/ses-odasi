(() => {
  function getNetflixPlayer() {
    try {
      const videoPlayer = window.netflix?.appContext?.state?.playerApp?.getAPI()?.videoPlayer;
      if (!videoPlayer) return null;
      const sessionIds = videoPlayer.getAllPlayerSessionIds();
      if (!sessionIds || !sessionIds.length) return null;
      return videoPlayer.getVideoPlayerBySessionId(sessionIds[0]);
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
      if (Number.isFinite(targetMs) && Math.abs(currentMs - targetMs) > 600) {
        player.seek(targetMs);
      }
      if (action === 'play') {
        player.play();
      } else if (action === 'pause') {
        player.pause();
      }
    } catch {}
  });
})();
