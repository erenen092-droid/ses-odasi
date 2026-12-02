let ws = null;
let reconnectTimer = null;
let joinTimeout = null;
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

function buildWsUrl(serverUrl) {
  const clean = normalizeServerUrl(serverUrl);
  const wsBase = clean.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
  return `${wsBase}/signal`;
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

function clearJoinTimeout() {
  if (joinTimeout) {
    clearTimeout(joinTimeout);
    joinTimeout = null;
  }
}

function startKeepAlive() {
  stopKeepAlive();
  pingTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
    }
  }, 20000);
}

function stopKeepAlive() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function broadcastToTabs(payload) {
  chrome.tabs.query({}, tabs => {
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
      }
    }
  });
}

function connectWs() {
  clearTimeout(reconnectTimer);
  clearJoinTimeout();

  if (!currentConfig.active || !currentConfig.serverUrl || !currentConfig.roomId) {
    disconnectWs();
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const wsUrl = buildWsUrl(currentConfig.serverUrl);
  updateBadge('connecting');
  chrome.storage.local.set({ connState: 'connecting', lastError: '' });

  try {
    ws = new WebSocket(wsUrl);
  } catch {
    scheduleReconnect();
    return;
  }

  joinTimeout = setTimeout(() => {
    if (ws && ws.readyState !== WebSocket.OPEN) {
      try { ws.close(); } catch {}
      ws = null;
      if (currentConfig.active) {
        chrome.storage.local.set({ connState: 'reconnecting', lastError: 'Sunucu yanıt vermedi, tekrar deneniyor…' });
        scheduleReconnect();
      }
    }
  }, 7000);

  ws.onopen = () => {
    try {
      ws.send(JSON.stringify({
        type: 'join',
        room: currentConfig.roomId.toLowerCase(),
        name: currentConfig.userName || 'Misafir',
        isExtension: true
      }));
    } catch {
      try { ws.close(); } catch {}
    }

    clearJoinTimeout();
    joinTimeout = setTimeout(() => {
      chrome.storage.local.get(['connState'], d => {
        if (d.connState === 'connecting' || d.connState === 'reconnecting') {
          try { ws?.close(); } catch {}
        }
      });
    }, 6000);
  };

  ws.onmessage = event => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    if (msg.type === 'joined') {
      clearJoinTimeout();
      updateBadge('connected');
      chrome.storage.local.set({ connState: 'connected', lastError: '' });
      startKeepAlive();
      broadcastToTabs({ type: 'room-status', connected: true, roomId: currentConfig.roomId });
    } else if (msg.type === 'error') {
      clearJoinTimeout();
      updateBadge('disconnected');
      chrome.storage.local.set({ connState: 'error', lastError: msg.message || 'Odaya girilemedi' });
    } else if (msg.type === 'video-sync') {
      broadcastToTabs({
        type: 'apply-video-sync',
        data: {
          action: msg.action,
          currentTime: msg.currentTime,
          paused: Boolean(msg.paused),
          silent: Boolean(msg.silent),
          name: msg.name
        }
      });
    } else if (msg.type === 'chat') {
      broadcastToTabs({
        type: 'incoming-chat',
        data: {
          name: msg.name || 'Misafir',
          text: msg.text || '',
          ts: msg.ts || Date.now()
        }
      });
    }
  };

  ws.onclose = () => {
    clearJoinTimeout();
    ws = null;
    stopKeepAlive();
    broadcastToTabs({ type: 'room-status', connected: false });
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
  clearJoinTimeout();
  stopKeepAlive();
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }
  updateBadge('disconnected');
  chrome.storage.local.set({ connState: 'disconnected' });
  broadcastToTabs({ type: 'room-status', connected: false });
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
  } else if (msg.type === 'get-room-status') {
    sendResponse({
      connected: Boolean(ws && ws.readyState === WebSocket.OPEN && currentConfig.active),
      roomId: currentConfig.roomId,
      userName: currentConfig.userName
    });
  } else if (msg.type === 'video-event') {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      if (currentConfig.active) connectWs();
      return;
    }
    if (currentConfig.active) {
      ws.send(JSON.stringify({
        type: 'video-sync',
        action: msg.action,
        currentTime: msg.currentTime,
        paused: Boolean(msg.paused),
        silent: Boolean(msg.silent),
        name: currentConfig.userName || 'Partnerin'
      }));
    }
  } else if (msg.type === 'send-chat') {
    if (!ws || ws.readyState !== WebSocket.OPEN || !currentConfig.active) {
      sendResponse({ ok: false });
      return;
    }
    const text = String(msg.text || '').trim().slice(0, 280);
    if (text) {
      ws.send(JSON.stringify({
        type: 'chat',
        text
      }));
    }
    sendResponse({ ok: true });
  }
});

