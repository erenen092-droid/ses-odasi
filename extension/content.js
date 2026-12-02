(() => {
  if (window.__sesOdasiSyncLoaded) return;
  window.__sesOdasiSyncLoaded = true;

  let ignoreEventsUntil = 0;
  let lastSentAt = 0;
  let roomConnected = false;
  let chatOpen = false;
  let unreadCount = 0;
  let myUserName = 'Ben';

  function getOverlayRoot() {
    return document.fullscreenElement || document.body;
  }

  function showToast(text) {
    if (window.top !== window.self) return;
    const container = getOverlayRoot();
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

  function ensureChatOverlay() {
    if (window.top !== window.self) return null;
    if (!document.querySelector('video')) return null;
    const container = getOverlayRoot();
    if (!container) return null;

    let wrapper = document.getElementById('ses-odasi-chat-wrapper');
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.id = 'ses-odasi-chat-wrapper';
      Object.assign(wrapper.style, {
        position: 'fixed',
        bottom: '76px',
        right: '20px',
        zIndex: '2147483647',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        display: roomConnected ? 'flex' : 'none',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '8px'
      });

      const panel = document.createElement('div');
      panel.id = 'ses-odasi-chat-panel';
      Object.assign(panel.style, {
        width: '290px',
        height: '280px',
        background: 'rgba(15, 23, 42, 0.88)',
        backdropFilter: 'blur(10px)',
        border: '1px solid rgba(148, 163, 184, 0.25)',
        borderRadius: '14px',
        boxShadow: '0 12px 32px rgba(0,0,0,0.55)',
        display: 'none',
        flexDirection: 'column',
        overflow: 'hidden',
        color: '#f8fafc'
      });

      const header = document.createElement('div');
      Object.assign(header.style, {
        padding: '9px 12px',
        background: 'rgba(30, 41, 59, 0.9)',
        borderBottom: '1px solid rgba(148, 163, 184, 0.15)',
        fontSize: '12px',
        fontWeight: '700',
        color: '#a3e635',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      });
      header.innerHTML = '<span>💬 Oda Sohbeti</span><span id="ses-odasi-chat-close" style="cursor:pointer;color:#94a3b8;font-size:15px;padding:0 4px;">✕</span>';

      const messagesDiv = document.createElement('div');
      messagesDiv.id = 'ses-odasi-chat-messages';
      Object.assign(messagesDiv.style, {
        flex: '1',
        padding: '10px',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        fontSize: '12.5px',
        lineHeight: '1.35'
      });

      const form = document.createElement('form');
      Object.assign(form.style, {
        display: 'flex',
        borderTop: '1px solid rgba(148, 163, 184, 0.15)',
        background: 'rgba(15, 23, 42, 0.95)',
        padding: '6px'
      });

      const input = document.createElement('input');
      input.id = 'ses-odasi-chat-input';
      input.type = 'text';
      input.placeholder = 'Mesaj yaz... (Enter)';
      input.autocomplete = 'off';
      Object.assign(input.style, {
        flex: '1',
        background: 'rgba(30, 41, 59, 0.9)',
        border: '1px solid rgba(148, 163, 184, 0.25)',
        borderRadius: '8px',
        padding: '6px 9px',
        color: '#f8fafc',
        fontSize: '12.5px',
        outline: 'none'
      });

      ['keydown', 'keyup', 'keypress'].forEach(evtName => {
        input.addEventListener(evtName, e => e.stopPropagation());
      });

      const sendBtn = document.createElement('button');
      sendBtn.type = 'submit';
      sendBtn.textContent = '➤';
      Object.assign(sendBtn.style, {
        marginLeft: '6px',
        background: '#a3e635',
        color: '#0f172a',
        border: 'none',
        borderRadius: '8px',
        padding: '0 10px',
        fontWeight: '700',
        cursor: 'pointer'
      });

      form.appendChild(input);
      form.appendChild(sendBtn);
      panel.appendChild(header);
      panel.appendChild(messagesDiv);
      panel.appendChild(form);

      const toggleBtn = document.createElement('button');
      toggleBtn.id = 'ses-odasi-chat-toggle';
      Object.assign(toggleBtn.style, {
        background: 'rgba(15, 23, 42, 0.85)',
        backdropFilter: 'blur(8px)',
        color: '#f8fafc',
        border: '1px solid rgba(163, 230, 53, 0.5)',
        borderRadius: '999px',
        padding: '8px 14px',
        fontSize: '12.5px',
        fontWeight: '600',
        cursor: 'pointer',
        boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
        display: 'flex',
        alignItems: 'center',
        gap: '6px'
      });
      toggleBtn.innerHTML = '💬 <span id="ses-odasi-chat-badge">Sohbet</span>';

      function setChatOpen(open) {
        chatOpen = open;
        panel.style.display = chatOpen ? 'flex' : 'none';
        if (chatOpen) {
          unreadCount = 0;
          updateChatBadge();
          messagesDiv.scrollTop = messagesDiv.scrollHeight;
          setTimeout(() => input.focus(), 50);
        }
      }

      toggleBtn.addEventListener('click', e => {
        e.stopPropagation();
        setChatOpen(!chatOpen);
      });

      header.querySelector('#ses-odasi-chat-close').addEventListener('click', e => {
        e.stopPropagation();
        setChatOpen(false);
      });

      form.addEventListener('submit', e => {
        e.preventDefault();
        e.stopPropagation();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        chrome.runtime.sendMessage({ type: 'send-chat', text }).catch(() => {});
      });

      wrapper.appendChild(panel);
      wrapper.appendChild(toggleBtn);
    }

    if (wrapper.parentElement !== container) {
      container.appendChild(wrapper);
    }
    wrapper.style.display = roomConnected ? 'flex' : 'none';
    return wrapper;
  }

  function updateChatBadge() {
    const badge = document.getElementById('ses-odasi-chat-badge');
    if (!badge) return;
    if (unreadCount > 0 && !chatOpen) {
      badge.textContent = `Sohbet (${unreadCount})`;
      badge.style.color = '#a3e635';
    } else {
      badge.textContent = 'Sohbet';
      badge.style.color = '#f8fafc';
    }
  }

  function appendChatMessage(name, text) {
    ensureChatOverlay();
    const messagesDiv = document.getElementById('ses-odasi-chat-messages');
    if (!messagesDiv) return;

    const item = document.createElement('div');
    Object.assign(item.style, {
      background: 'rgba(30, 41, 59, 0.75)',
      padding: '6px 9px',
      borderRadius: '8px',
      wordBreak: 'break-word'
    });

    const senderSpan = document.createElement('strong');
    senderSpan.style.color = '#a3e635';
    senderSpan.textContent = `${name}: `;

    const textSpan = document.createElement('span');
    textSpan.textContent = text;

    item.appendChild(senderSpan);
    item.appendChild(textSpan);
    messagesDiv.appendChild(item);
    messagesDiv.scrollTop = messagesDiv.scrollHeight;

    if (!chatOpen) {
      unreadCount += 1;
      updateChatBadge();
      showToast(`💬 ${name}: ${text}`);
    }
  }

  document.addEventListener('fullscreenchange', () => {
    ensureChatOverlay();
  });

  function findPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll('video')).filter(v => v.readyState > 0 || v.src || v.currentSrc);
    if (!videos.length) return null;
    videos.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
    return videos[0];
  }

  function sendVideoEvent(action, video, silent = false) {
    if (Date.now() < ignoreEventsUntil) return;
    if (!video || !Number.isFinite(video.currentTime)) return;
    const now = Date.now();
    if (!silent && action === 'seek' && now - lastSentAt < 400) return;
    if (!silent) lastSentAt = now;

    chrome.runtime.sendMessage({
      type: 'video-event',
      action,
      currentTime: video.currentTime,
      paused: Boolean(video.paused),
      silent
    }).catch(() => {});
  }

  function bindAllVideos() {
    const videos = document.querySelectorAll('video');
    videos.forEach(video => {
      if (video.__sesOdasiBound) return;
      video.__sesOdasiBound = true;
      video.addEventListener('play', () => sendVideoEvent('play', video, false));
      video.addEventListener('pause', () => sendVideoEvent('pause', video, false));
      video.addEventListener('seeked', () => sendVideoEvent('seek', video, false));
    });
    if (videos.length > 0) {
      ensureChatOverlay();
    }
  }

  bindAllVideos();
  setInterval(bindAllVideos, 1200);

  setInterval(() => {
    if (!roomConnected) return;
    if (Date.now() < ignoreEventsUntil) return;
    const video = findPrimaryVideo();
    if (!video || video.paused || video.readyState < 2) return;
    sendVideoEvent('seek', video, true);
  }, 12000);

  chrome.runtime.sendMessage({ type: 'get-room-status' }, res => {
    if (res && res.connected) {
      roomConnected = true;
      myUserName = res.userName || 'Ben';
      ensureChatOverlay();
    }
  });

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'room-status') {
      const wasConnected = roomConnected;
      roomConnected = Boolean(msg.connected);
      if (!roomConnected && wasConnected) {
        unreadCount = 0;
        const messagesDiv = document.getElementById('ses-odasi-chat-messages');
        if (messagesDiv) messagesDiv.innerHTML = '';
        updateChatBadge();
      }
      ensureChatOverlay();
      return;
    }

    if (msg.type === 'incoming-chat' && msg.data) {
      appendChatMessage(msg.data.name, msg.data.text);
      return;
    }

    if (msg.type !== 'apply-video-sync' || !msg.data) return;

    const { action, currentTime, paused, silent, name } = msg.data;
    const isNetflix = location.hostname.includes('netflix.com');
    ignoreEventsUntil = Date.now() + (isNetflix ? 3000 : 1600);

    if (isNetflix) {
      window.postMessage({ source: 'SES_ODASI_EXT', action, currentTime, paused, silent }, '*');
    } else {
      const video = findPrimaryVideo();
      if (!video) return;
      const threshold = silent ? 1.8 : 0.6;
      if (Math.abs(video.currentTime - currentTime) > threshold) {
        try { video.currentTime = currentTime; } catch {}
      }
      if (!silent) {
        if (action === 'play') {
          video.play().catch(() => {});
        } else if (action === 'pause') {
          video.pause();
        } else if (action === 'seek') {
          if (paused) video.pause();
          else video.play().catch(() => {});
        }
      }
    }

    if (silent) return;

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
