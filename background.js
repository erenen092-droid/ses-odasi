let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let currentConfig = { serverUrl: '', roomId: '', userName: '', active: false };

function normalizeServerUrl(rawUrl) {
  let clean = (rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean.startsWith('http') || clean.startsWith('ws') ? clean : 'https://' + clean);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return clean.replace(/\/+$/, '');
  }
}

function buildWsUrl(serverUrl, roomId, userName) {
  const clean = normalizeServerUrl(serverUrl);
  const wsBase = clean.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
  const params = new URLSearchParams({
    room: (roomId || '').trim().toLowerCase(),
    name: (userName || 'Misafir').trim(),
    client: 'extension'
  });
  return `${wsBase}/signal?${params.toString()}`;
}

function updateBadge(status) {
  if (status === 'connected') {
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
  } else if (status === 'connecting') {
    chrome.action.setBadgeText({ text: '...' });
    chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

function startKeepAlive() {
  stopKeepAlive();
  pingTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'ping' }));
      } catch {}
    }
  }, 20000);
}

function stopKeepAlive() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function connectWs() {
  clearTimeout(reconnectTimer);
  if (!currentConfig.active || !currentConfig.serverUrl || !currentConfig.roomId) {
    disconnectWs();
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const wsUrl = buildWsUrl(currentConfig.serverUrl, currentConfig.roomId, currentConfig.userName);
  updateBadge('connecting');
  chrome.storage.local.set({ connState: 'connecting' });

  try {
    ws = new WebSocket(wsUrl);
  } catch {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    updateBadge('connected');
    chrome.storage.local.set({ connState: 'connected' });
    startKeepAlive();
    ws.send(JSON.stringify({
      type: 'join',
      roomId: currentConfig.roomId.toLowerCase(),
      name: currentConfig.userName || 'Misafir',
      clientType: 'extension'
    }));
  };

  ws.onmessage = event => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    if (msg.type === 'video-sync' && msg.data) {
      chrome.tabs.query({}, tabs => {
        for (const tab of tabs) {
          if (tab.id) {
            chrome.tabs.sendMessage(tab.id, {
              type: 'apply-video-sync',
              data: msg.data
            }).catch(() => {});
          }
        }
      });
    }
  };

  ws.onclose = () => {
    ws = null;
    stopKeepAlive();
    if (currentConfig.active) {
      updateBadge('connecting');
      chrome.storage.local.set({ connState: 'reconnecting' });
      scheduleReconnect();
    } else {
      updateBadge('disconnected');
      chrome.storage.local.set({ connState: 'disconnected' });
    }
  };

  ws.onerror = () => {};
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  if (!currentConfig.active) return;
  reconnectTimer = setTimeout(connectWs, 3000);
}

function disconnectWs() {
  clearTimeout(reconnectTimer);
  stopKeepAlive();
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }
  updateBadge('disconnected');
  chrome.storage.local.set({ connState: 'disconnected' });
}

chrome.alarms.create('keepAliveAlarm', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'keepAliveAlarm' && currentConfig.active) {
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      connectWs();
    }
  }
});

chrome.storage.local.get(['serverUrl', 'roomId', 'userName', 'active'], data => {
  currentConfig = {
    serverUrl: normalizeServerUrl(data.serverUrl || ''),
    roomId: data.roomId || '',
    userName: data.userName || '',
    active: Boolean(data.active)
  };
  if (currentConfig.active) connectWs();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'connect-room') {
    currentConfig = {
      serverUrl: normalizeServerUrl(msg.serverUrl),
      roomId: (msg.roomId || '').trim().toLowerCase(),
      userName: (msg.userName || 'Misafir').trim(),
      active: true
    };
    chrome.storage.local.set(currentConfig);
    disconnectWs();
    connectWs();
    sendResponse({ ok: true });
  } else if (msg.type === 'disconnect-room') {
    currentConfig.active = false;
    chrome.storage.local.set({ active: false });
    disconnectWs();
    sendResponse({ ok: true });
  } else if (msg.type === 'video-event') {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      if (currentConfig.active) connectWs();
      return;
    }
    if (currentConfig.active) {
      ws.send(JSON.stringify({
        type: 'video-sync',
        roomId: currentConfig.roomId,
        data: {
          action: msg.action,
          currentTime: msg.currentTime,
          playbackRate: msg.playbackRate || 1,
          name: currentConfig.userName || 'Partnerin',
          url: sender.tab ? sender.tab.url : ''
        }
      }));
    }
  }
});
