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
  '.svg': 'image/svg+xml'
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
      'Permissions-Policy': 'microphone=(self), display-capture=(self)'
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

function cleanChat(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 280);
}

function removeFromRoom(ws) {
  if (!ws.room) return;
  const members = rooms.get(ws.room);
  if (members) {
    members.delete(ws);
    if (!ws.isExtension) {
      for (const peer of members) {
        if (!peer.isExtension) send(peer, { type: 'peer-left', id: ws.id });
      }
    }
    if (!members.size) rooms.delete(ws.room);
  }
  ws.room = null;
}

wss.on('connection', ws => {
  ws.id = Math.random().toString(36).slice(2, 10);
  ws.isAlive = true;
  ws.muted = true;
  ws.screenSharing = false;
  ws.isExtension = false;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === 'ping' || msg.type === 'keepalive') {
      return;
    }

    if (msg.type === 'join') {
      const room = String(msg.room || '').toLowerCase();
      if (!/^[a-z0-9-]{4,32}$/.test(room)) {
        return send(ws, { type: 'error', message: 'Oda kodu geçersiz.' });
      }
      removeFromRoom(ws);
      const members = rooms.get(room) || new Set();
      const voiceMembers = [...members].filter(m => !m.isExtension);

      ws.isExtension = Boolean(msg.isExtension);
      if (!ws.isExtension && voiceMembers.length >= 8) {
        return send(ws, { type: 'error', message: 'Bu oda dolu (en fazla 8 kişi).' });
      }

      ws.name = cleanName(msg.name);
      ws.muted = Boolean(msg.muted ?? true);
      ws.screenSharing = Boolean(msg.screenSharing ?? false);

      const peers = voiceMembers.map(peer => ({
        id: peer.id,
        name: peer.name,
        muted: Boolean(peer.muted),
        screenSharing: Boolean(peer.screenSharing)
      }));

      members.add(ws);
      rooms.set(room, members);
      ws.room = room;
      send(ws, { type: 'joined', id: ws.id, peers });

      if (!ws.isExtension) {
        for (const peer of members) {
          if (peer !== ws && !peer.isExtension) {
            send(peer, {
              type: 'peer-joined',
              id: ws.id,
              name: ws.name,
              muted: ws.muted,
              screenSharing: ws.screenSharing
            });
          }
        }
      }
      return;
    }

    if (!ws.room) return;

    if (msg.type === 'set-name') {
      ws.name = cleanName(msg.name);
      for (const peer of rooms.get(ws.room) || []) {
        if (peer !== ws && !peer.isExtension) {
          send(peer, { type: 'peer-name', id: ws.id, name: ws.name });
        }
      }
    } else if (msg.type === 'mute-state') {
      ws.muted = Boolean(msg.muted);
      for (const peer of rooms.get(ws.room) || []) {
        if (peer !== ws && !peer.isExtension) {
          send(peer, { type: 'peer-mute', id: ws.id, muted: ws.muted });
        }
      }
    } else if (msg.type === 'screen-share-state') {
      ws.screenSharing = Boolean(msg.sharing);
      for (const peer of rooms.get(ws.room) || []) {
        if (peer !== ws && !peer.isExtension) {
          send(peer, {
            type: 'screen-share-state',
            id: ws.id,
            name: ws.name,
            sharing: ws.screenSharing
          });
        }
      }
    } else if (msg.type === 'chat') {
      const text = cleanChat(msg.text);
      if (!text) return;
      const payload = {
        type: 'chat',
        id: ws.id,
        name: ws.name,
        text,
        ts: Date.now()
      };
      for (const peer of rooms.get(ws.room) || []) {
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
      for (const peer of rooms.get(ws.room) || []) {
        if (peer !== ws) send(peer, payload);
      }
    } else if (
      ['offer', 'answer', 'ice', 'screen-offer', 'screen-answer', 'screen-ice'].includes(msg.type) &&
      typeof msg.to === 'string'
    ) {
      const peer = [...(rooms.get(ws.room) || [])].find(
        candidate => candidate.id === msg.to && !candidate.isExtension
      );
      if (peer) send(peer, { type: msg.type, from: ws.id, data: msg.data });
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
