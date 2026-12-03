const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function getIceServers() {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(',').map(u => u.trim()),
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || ''
    });
  }
  return iceServers;
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;

  if (pathname === '/api/ice') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({ iceServers: getIceServers() }));
    return;
  }

  const requested = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = path.resolve(PUBLIC_DIR, requested);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'microphone=(self), camera=(self), display-capture=(self)'
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname !== '/signal') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function cleanName(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) || 'Misafir';
}

function cleanTitle(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
}

function cleanStatus(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 36);
}

function cleanChat(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 280);
}

function cleanChannel(value) {
  const ch = String(value || 'genel').toLowerCase().trim();
  return ['genel', 'dizi-sinema', 'linkler'].includes(ch) ? ch : 'genel';
}

function getRoomState(roomName) {
  return rooms.get(roomName) || null;
}

function broadcastVoicePeers(roomState, payload, excludeWs = null) {
  if (!roomState) return;
  for (const peer of roomState.members) {
    if (peer !== excludeWs && !peer.isExtension) {
      send(peer, payload);
    }
  }
}

function removeFromRoom(ws) {
  if (!ws.room) return;
  const roomState = getRoomState(ws.room);
  const roomName = ws.room;
  ws.room = null;
  if (!roomState) return;

  roomState.members.delete(ws);

  if (!ws.isExtension) {
    for (const peer of roomState.members) {
      if (!peer.isExtension) send(peer, { type: 'peer-left', id: ws.id });
    }
    if (roomState.hostId === ws.id) {
      const nextHost = [...roomState.members].find(m => !m.isExtension);
      roomState.hostId = nextHost ? nextHost.id : null;
      if (roomState.hostId) {
        broadcastVoicePeers(roomState, { type: 'host-changed', hostId: roomState.hostId });
      }
    }
  }

  const remainingVoice = [...roomState.members].filter(m => !m.isExtension);
  if (!remainingVoice.length) {
    rooms.delete(roomName);
  }
}

wss.on('connection', ws => {
  ws.id = Math.random().toString(36).slice(2, 10);
  ws.isAlive = true;
  ws.muted = true;
  ws.deafened = false;
  ws.camOn = false;
  ws.screenOn = false;
  ws.isExtension = false;
  ws.statusText = '';
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === 'join') {
      const room = String(msg.room || '').toLowerCase();
      if (!/^[a-z0-9-]{4,32}$/.test(room)) {
        return send(ws, { type: 'error', message: 'Alan kodu geçersiz.' });
      }
      removeFromRoom(ws);

      let roomState = rooms.get(room);
      if (!roomState) {
        roomState = {
          hostId: null,
          serverName: `Alan · ${room.toUpperCase()}`,
          topic: 'Sesli sohbet, ekran paylaşımı ve birlikte izleme alanı',
          members: new Set(),
          history: []
        };
        rooms.set(room, roomState);
      }

      const voiceMembers = [...roomState.members].filter(m => !m.isExtension);
      ws.isExtension = Boolean(msg.isExtension);

      if (!ws.isExtension && voiceMembers.length >= 8) {
        return send(ws, { type: 'error', message: 'Bu ses kanalı dolu (en fazla 8 kişi).' });
      }

      if (!ws.isExtension && !roomState.hostId) {
        roomState.hostId = ws.id;
      }

      ws.name = cleanName(msg.name);
      ws.statusText = cleanStatus(msg.statusText || '');
      ws.muted = Boolean(msg.muted ?? true);
      ws.deafened = Boolean(msg.deafened ?? false);
      ws.camOn = Boolean(msg.camOn ?? false);
      ws.screenOn = Boolean(msg.screenOn ?? false);

      const peers = voiceMembers.map(peer => ({
        id: peer.id,
        name: peer.name,
        statusText: peer.statusText || '',
        muted: Boolean(peer.muted),
        deafened: Boolean(peer.deafened),
        camOn: Boolean(peer.camOn),
        screenOn: Boolean(peer.screenOn),
        isHost: peer.id === roomState.hostId
      }));

      roomState.members.add(ws);
      ws.room = room;

      send(ws, {
        type: 'joined',
        id: ws.id,
        hostId: roomState.hostId,
        serverName: roomState.serverName,
        topic: roomState.topic,
        peers,
        history: roomState.history.slice(-40)
      });

      if (!ws.isExtension) {
        for (const peer of roomState.members) {
          if (peer !== ws && !peer.isExtension) {
            send(peer, {
              type: 'peer-joined',
              id: ws.id,
              name: ws.name,
              statusText: ws.statusText,
              muted: ws.muted,
              deafened: ws.deafened,
              camOn: ws.camOn,
              screenOn: ws.screenOn,
              isHost: roomState.hostId === ws.id
            });
          }
        }
      }
      return;
    }

    if (!ws.room) return;
    const roomState = getRoomState(ws.room);
    if (!roomState) return;

    if (msg.type === 'set-name') {
      ws.name = cleanName(msg.name);
      broadcastVoicePeers(roomState, { type: 'peer-name', id: ws.id, name: ws.name }, ws);
    } else if (msg.type === 'set-status') {
      ws.statusText = cleanStatus(msg.statusText);
      broadcastVoicePeers(roomState, { type: 'peer-status', id: ws.id, statusText: ws.statusText }, ws);
    } else if (msg.type === 'set-server-meta') {
      if (roomState.hostId !== ws.id) return;
      const nextName = cleanTitle(msg.serverName);
      if (nextName) roomState.serverName = nextName;
      broadcastVoicePeers(roomState, {
        type: 'server-meta',
        serverName: roomState.serverName
      });
    } else if (msg.type === 'mute-state') {
      ws.muted = Boolean(msg.muted);
      ws.deafened = Boolean(msg.deafened ?? ws.deafened);
      broadcastVoicePeers(roomState, {
        type: 'peer-mute',
        id: ws.id,
        muted: ws.muted,
        deafened: ws.deafened
      }, ws);
    } else if (msg.type === 'cam-state') {
      ws.camOn = Boolean(msg.camOn);
      broadcastVoicePeers(roomState, { type: 'peer-cam', id: ws.id, camOn: ws.camOn }, ws);
    } else if (msg.type === 'screen-state') {
      ws.screenOn = Boolean(msg.screenOn);
      broadcastVoicePeers(roomState, { type: 'peer-screen', id: ws.id, screenOn: ws.screenOn }, ws);
    } else if (msg.type === 'reaction') {
      const emoji = String(msg.emoji || '').trim().slice(0, 8);
      if (!emoji) return;
      broadcastVoicePeers(roomState, {
        type: 'reaction',
        id: ws.id,
        name: ws.name,
        emoji
      });
    } else if (msg.type === 'host-mute-peer' && typeof msg.targetId === 'string') {
      if (roomState.hostId !== ws.id) return;
      const target = [...roomState.members].find(m => m.id === msg.targetId && !m.isExtension);
      if (target) {
        target.muted = true;
        send(target, { type: 'force-muted', by: ws.id });
        broadcastVoicePeers(roomState, { type: 'peer-mute', id: target.id, muted: true, deafened: target.deafened });
      }
    } else if (msg.type === 'host-kick-peer' && typeof msg.targetId === 'string') {
      if (roomState.hostId !== ws.id || msg.targetId === ws.id) return;
      const target = [...roomState.members].find(m => m.id === msg.targetId && !m.isExtension);
      if (target) {
        send(target, { type: 'kicked', reason: 'Alan kurucusu tarafından ses kanalından çıkarıldın.' });
        removeFromRoom(target);
        try { target.close(4001, 'Kicked by host'); } catch {}
      }
    } else if (msg.type === 'chat') {
      const text = cleanChat(msg.text);
      if (!text) return;
      const channel = cleanChannel(msg.channel);
      const payload = {
        type: 'chat',
        channel,
        id: ws.id,
        name: ws.name,
        text,
        ts: Date.now()
      };
      roomState.history.push(payload);
      if (roomState.history.length > 60) roomState.history.shift();
      for (const peer of roomState.members) {
        send(peer, payload);
      }
    } else if (msg.type === 'video-sync') {
      const action = ['play', 'pause', 'seek'].includes(msg.action) ? msg.action : null;
      const currentTime = Number(msg.currentTime);
      if (!action || !Number.isFinite(currentTime) || currentTime < 0) return;

      const payload = {
        type: 'video-sync',
        from: ws.id,
        name: cleanName(msg.name || ws.name),
        action,
        currentTime,
        paused: Boolean(msg.paused),
        silent: Boolean(msg.silent),
        ts: Date.now()
      };
      for (const peer of roomState.members) {
        if (peer !== ws) send(peer, payload);
      }
    } else if (['offer', 'answer', 'ice', 'request-video'].includes(msg.type) && typeof msg.to === 'string') {
      const peer = [...roomState.members].find(candidate => candidate.id === msg.to && !candidate.isExtension);
      if (peer) send(peer, { type: msg.type, from: ws.id, data: msg.data ?? null });
    } else if (msg.type === 'ping' || msg.type === 'keepalive') {
      ws.isAlive = true;
    } else if (msg.type === 'leave') {
      removeFromRoom(ws);
    }
  });

  ws.on('close', () => removeFromRoom(ws));
  ws.on('error', () => removeFromRoom(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on('close', () => clearInterval(heartbeat));
server.listen(PORT, '0.0.0.0', () => console.log(`Ses Odası hazır: http://localhost:${PORT}`));
