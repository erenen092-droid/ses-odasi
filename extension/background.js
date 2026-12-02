let socket = null;
let reconnectTimer = null;
let config = {
  connected: false,
  serverUrl: 'http://localhost:3000',
  roomCode: '',
  displayName: 'Misafir'
};

let statusState = {
  state: 'disconnected', // disconnected | connecting | connected | error
  text: 'Bağlı değil'
};

function toWsUrl(httpUrl) {
  const clean = String(httpUrl || 'http://localhost:3000').trim().replace(/\/$/, '');
  if (clean.startsWith('https://')) return clean.replace(/^https:\/\//, 'wss://') + '/signal';
  if (clean.startsWith('http://')) return clean.replace(/^http:\/\//, 'ws://') + '/signal';
  if (clean.startsWith('wss://') || clean.startsWith('ws://')) return clean + '/signal';
  return 'wss://' + clean + '/signal';
}

function broadcastStatus() {
  chrome.runtime.sendMessage({ type: 'sync-status', ...statusState, config }).catch(() => {});
}

async function broadcastToTabs(payload) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id) {
      chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
    }
  }
}

function disconnectSocket() {
  clearTimeout(reconnectTimer);
  config.connected = false;
  if (socket) {
    try { socket.close(); } catch {}
    socket = null;
  }
  statusState = { state: 'disconnected', text: 'Bağlantı kesildi' };
  chrome.storage.local.set({ watchSyncConfig: config });
  broadcastStatus();
}

function connectSocket() {
  clearTimeout(reconnectTimer);
  if (!config.connected || !config.roomCode) return;

  if (socket) {
    try { socket.close(); } catch {}
    socket = null;
  }

  statusState = { state: 'connecting', text: 'Odaya bağlanılıyor…' };
  broadcastStatus();

  try {
    socket = new WebSocket(toWsUrl(config.serverUrl));
  } catch {
    statusState = { state: 'error', text: 'Sunucu adresi geçersiz' };
    broadcastStatus();
    return;
  }

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({
      type: 'join',
      room: config.roomCode.toLowerCase(),
      name: config.displayName || 'Misafir',
      isExtension: true
    }));
  });

  socket.addEventListener('message', async event => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    if (msg.type === 'joined') {
      statusState = { state: 'connected', text: `Oda aktif: ${config.roomCode.toUpperCase()}` };
      broadcastStatus();
    } else if (msg.type === 'error') {
      statusState = { state: 'error', text: msg.message || 'Bağlantı hatası' };
      broadcastStatus();
    } else if (msg.type === 'video-sync') {
      await broadcastToTabs({ type: 'apply-video-sync', data: msg });
    }
  });

  socket.addEventListener('close', () => {
    socket = null;
    if (!config.connected) return;
    statusState = { state: 'connecting', text: 'Bağlantı koptu, yeniden bağlanılıyor…' };
    broadcastStatus();
    reconnectTimer = setTimeout(connectSocket, 2500);
  });

  socket.addEventListener('error', () => {
    statusState = { state: 'error', text: 'Sunucuya ulaşılamadı' };
    broadcastStatus();
  });
}

chrome.storage.local.get(['watchSyncConfig'], res => {
  if (res.watchSyncConfig) {
    config = { ...config, ...res.watchSyncConfig };
    if (config.connected && config.roomCode) {
      connectSocket();
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'get-state') {
    sendResponse({ config, status: statusState });
    return true;
  }

  if (msg.type === 'connect-room') {
    config = {
      connected: true,
      serverUrl: String(msg.serverUrl || 'http://localhost:3000').trim(),
      roomCode: String(msg.roomCode || '').trim().toLowerCase(),
      displayName: String(msg.displayName || 'Misafir').trim() || 'Misafir'
    };
    chrome.storage.local.set({ watchSyncConfig: config });
    connectSocket();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'disconnect-room') {
    disconnectSocket();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'local-video-event') {
    if (socket && socket.readyState === WebSocket.OPEN && config.connected) {
      socket.send(JSON.stringify({
        type: 'video-sync',
        name: config.displayName,
        action: msg.action,
        currentTime: msg.currentTime,
        paused: msg.paused
      }));
    }
    return false;
  }
});
