const home = document.querySelector('#home');
const roomView = document.querySelector('#room');
const homeError = document.querySelector('#home-error');
const roomError = document.querySelector('#room-error');
const codeInput = document.querySelector('#room-code');
const people = document.querySelector('#people');
const micButton = document.querySelector('#mic-toggle');
const statusText = document.querySelector('#connection-status');
const roomLabel = document.querySelector('#room-label');
const peopleCount = document.querySelector('#people-count');
const nameInput = document.querySelector('#display-name');
const volumeSlider = document.querySelector('#volume-slider');
const volumeValue = document.querySelector('#volume-value');
const retryMicButton = document.querySelector('#retry-mic');

let roomCode = '';
let roomJoinFailed = false;
let myId = '';
let socket;
let localStream = null;
let micRequestPromise = null;
let muted = true;
let iceConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

let currentDisplayName = safeStorageGet('sesOdasiName') || 'Misafir';
const storedVolume = Number(safeStorageGet('sesOdasiVolume') ?? 1);
let masterVolume = Number.isFinite(storedVolume) ? Math.max(0, Math.min(1, storedVolume)) : 1;

const peers = new Map();
const peerNames = new Map();
const pendingCandidates = new Map();
const remoteAudio = new Map();

function safeStorageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeStorageSet(key, value) { try { localStorage.setItem(key, value); } catch {} }
function cleanDisplayName(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) || 'Misafir';
}
function makeCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map(byte => alphabet[byte % alphabet.length]).join('');
}

async function loadIceConfig() {
  try {
    const res = await fetch('/api/ice');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.iceServers) && data.iceServers.length) {
        iceConfig = { iceServers: data.iceServers };
      }
    }
  } catch {}
}

function showRoom(code, fromUserGesture = false) {
  roomCode = code.toLowerCase();
  roomJoinFailed = false;
  history.pushState({}, '', `/?room=${encodeURIComponent(roomCode)}`);
  home.classList.add('hidden');
  roomView.classList.remove('hidden');
  roomLabel.textContent = `ODA · ${roomCode.toUpperCase()}`;
  roomError.textContent = '';
  nameInput.value = currentDisplayName;

  if (fromUserGesture) {
    requestMicrophone();
  }
  connect();
}

function setStatus(text) { statusText.textContent = text; }
function send(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }

async function connect() {
  setStatus('Odaya bağlanıyor…');
  await loadIceConfig();
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${location.host}/signal`);

  socket.addEventListener('open', () => {
    send({ type: 'join', room: roomCode, name: currentDisplayName });
    if (!localStream && !micRequestPromise) {
      requestMicrophone();
    }
  });

  socket.addEventListener('message', event => handleMessage(JSON.parse(event.data)));
  socket.addEventListener('close', () => {
    if (!roomView.classList.contains('hidden')) {
      setStatus('Bağlantı kesildi · sayfayı yenileyip tekrar dene');
    }
  });
  socket.addEventListener('error', () => {
    roomError.textContent = 'Sunucuya bağlanılamadı. Bağlantıyı yenileyip tekrar deneyin.';
  });
}

async function requestMicrophone() {
  if (localStream) return localStream;
  if (micRequestPromise) return micRequestPromise;

  if (!navigator.mediaDevices?.getUserMedia) {
    roomError.textContent = 'Mikrofon erişimi için HTTPS bağlantısı gerekli.';
    document.querySelector('.self-card .person-state').textContent = 'HTTPS gerekli';
    retryMicButton.classList.remove('hidden');
    return null;
  }

  document.querySelector('.self-card .person-state').textContent = 'Mikrofon izni bekleniyor…';

  micRequestPromise = navigator.mediaDevices.getUserMedia({ audio: true, video: false })
    .then(async stream => {
      localStream = stream;
      micButton.disabled = false;
      retryMicButton.classList.add('hidden');
      if (!roomJoinFailed) roomError.textContent = '';
      setMuted(true);

      const audioTrack = localStream.getAudioTracks()[0];
      if (audioTrack) {
        for (const [peerId, pc] of peers.entries()) {
          const sender = pc.getSenders().find(s => s.track?.kind === 'audio' || !s.track);
          if (sender) {
            await sender.replaceTrack(audioTrack);
          } else {
            pc.addTrack(audioTrack, localStream);
          }
          if (myId && myId < peerId) {
            await createAndSendOffer(peerId, pc);
          }
        }
      }
      return stream;
    })
    .catch(error => {
      document.querySelector('.self-card .person-state').textContent = 'Sadece dinleme modu';
      if (!roomJoinFailed) {
        roomError.textContent = error.name === 'NotAllowedError'
          ? 'Mikrofon izni reddedildi (arkadaşlarını duyabilirsin). Konuşmak için izin verip tekrar dene.'
          : 'Mikrofon açılamadı. Cihaz ayarlarını kontrol edip tekrar dene.';
      }
      retryMicButton.classList.remove('hidden');
      return null;
    })
    .finally(() => {
      micRequestPromise = null;
    });

  return micRequestPromise;
}

setInterval(() => {
  if (socket?.readyState === WebSocket.OPEN) send({ type: 'keepalive' });
}, 120000);

function nameFor(id, providedName) {
  if (providedName) peerNames.set(id, cleanDisplayName(providedName));
  if (!peerNames.has(id)) {
    peerNames.set(id, ['Mavi', 'Yeşil', 'Mor', 'Turuncu', 'Pembe', 'Gri', 'Sarı'][peerNames.size % 7]);
  }
  return peerNames.get(id);
}

function addPerson(id, providedName) {
  const existing = document.querySelector(`[data-peer="${id}"]`);
  const name = nameFor(id, providedName);
  if (existing) {
    existing.querySelector('.person-name').textContent = name;
    existing.querySelector('.avatar').textContent = name[0].toLocaleUpperCase('tr-TR');
    return;
  }
  const card = document.createElement('div');
  card.className = 'person-card';
  card.dataset.peer = id;

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = name[0].toLocaleUpperCase('tr-TR');

  const label = document.createElement('span');
  label.className = 'person-name';
  label.textContent = name;

  const state = document.createElement('span');
  state.className = 'person-state';
  state.textContent = 'Bağlanıyor…';

  card.append(avatar, label, state);
  people.append(card);
  updateCount();
}

function updateCount() {
  const n = people.querySelectorAll('.person-card').length;
  peopleCount.textContent = `${n} kişi`;
}

function makePeer(id, name) {
  if (peers.has(id)) {
    addPerson(id, name);
    return peers.get(id);
  }

  const pc = new RTCPeerConnection(iceConfig);

  if (localStream && localStream.getAudioTracks().length > 0) {
    for (const track of localStream.getAudioTracks()) {
      pc.addTrack(track, localStream);
    }
  } else {
    pc.addTransceiver('audio', { direction: 'sendrecv' });
  }

  pc.onicecandidate = event => {
    if (event.candidate) {
      send({ type: 'ice', to: id, data: event.candidate });
    }
  };

  pc.ontrack = event => {
    const stream = event.streams[0] || new MediaStream([event.track]);
    attachRemoteAudio(id, stream);
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (card) card.querySelector('.person-state').textContent = 'Sohbette';
  };

  pc.onconnectionstatechange = () => {
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (pc.connectionState === 'connected') {
      if (card) card.querySelector('.person-state').textContent = 'Sohbette';
      setStatus('Oda açık · arkadaşlarınla konuşabilirsin');
    } else if (pc.connectionState === 'failed') {
      if (card) card.querySelector('.person-state').textContent = 'Ağ engeli (TURN gerekli)';
      roomError.textContent = 'Farklı ağlar arasında doğrudan bağlantı kurulamadı. Sunucuya TURN ayarları eklenmeli.';
    } else if (pc.connectionState === 'disconnected') {
      if (card) card.querySelector('.person-state').textContent = 'Bağlantı zayıf…';
    }
  };

  peers.set(id, pc);
  addPerson(id, name);
  return pc;
}

async function createAndSendOffer(id, pc) {
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'offer', to: id, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Ses bağlantısı başlatılamadı.';
  }
}

async function attachRemoteAudio(id, stream) {
  const previous = remoteAudio.get(id);
  if (previous) {
    previous.pause();
    previous.srcObject = null;
    previous.remove();
  }
  const audio = document.createElement('audio');
  audio.id = `audio-${id}`;
  audio.autoplay = true;
  audio.playsInline = true;
  audio.srcObject = stream;
  audio.volume = masterVolume;
  document.body.append(audio);
  remoteAudio.set(id, audio);

  try {
    await audio.play();
  } catch {
    roomError.textContent = 'Sesi duymak için ekrana herhangi bir yere dokun.';
    const unlock = () => {
      for (const el of remoteAudio.values()) el.play().catch(() => {});
      if (!roomJoinFailed) roomError.textContent = '';
      document.removeEventListener('pointerdown', unlock);
    };
    document.addEventListener('pointerdown', unlock, { once: true });
  }
}

function setMasterVolume(value) {
  masterVolume = Math.max(0, Math.min(1, Number(value) / 100));
  volumeValue.textContent = `${Math.round(masterVolume * 100)}%`;
  safeStorageSet('sesOdasiVolume', String(masterVolume));
  for (const audio of remoteAudio.values()) audio.volume = masterVolume;
}

async function handleMessage(msg) {
  if (msg.type === 'error') {
    roomJoinFailed = true;
    roomError.textContent = msg.message;
    setStatus('Odaya katılınamadı');
    return;
  }

  if (msg.type === 'joined') {
    roomJoinFailed = false;
    myId = msg.id;
    setStatus(msg.peers.length ? 'Arkadaşların bağlanıyor…' : 'Oda hazır · bağlantıyı arkadaşlarına gönder');

    for (const entry of msg.peers) {
      const peer = typeof entry === 'string' ? { id: entry, name: '' } : entry;
      if (!peer?.id) continue;
      const pc = makePeer(peer.id, peer.name);
      if (myId < peer.id) {
        await createAndSendOffer(peer.id, pc);
      }
    }
  } else if (msg.type === 'peer-joined') {
    const pc = makePeer(msg.id, msg.name);
    setStatus('Bir arkadaşın odaya katıldı…');
    if (myId && myId < msg.id) {
      await createAndSendOffer(msg.id, pc);
    }
  } else if (msg.type === 'offer') {
    const pc = makePeer(msg.from, peerNames.get(msg.from));
    try {
      await pc.setRemoteDescription(msg.data);
      await applyPendingCandidates(msg.from, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ type: 'answer', to: msg.from, data: pc.localDescription });
    } catch {
      roomError.textContent = 'Ses bağlantısı kurulamadı.';
    }
  } else if (msg.type === 'answer') {
    const pc = peers.get(msg.from);
    if (pc) {
      try {
        await pc.setRemoteDescription(msg.data);
        await applyPendingCandidates(msg.from, pc);
      } catch {}
    }
  } else if (msg.type === 'ice') {
    const pc = peers.get(msg.from);
    if (pc?.remoteDescription) {
      try { await pc.addIceCandidate(msg.data); } catch {}
    } else {
      const queue = pendingCandidates.get(msg.from) || [];
      queue.push(msg.data);
      pendingCandidates.set(msg.from, queue);
    }
  } else if (msg.type === 'peer-left') {
    peers.get(msg.id)?.close();
    peers.delete(msg.id);
    peerNames.delete(msg.id);
    pendingCandidates.delete(msg.id);

    const audioItem = remoteAudio.get(msg.id);
    audioItem?.pause();
    if (audioItem) audioItem.srcObject = null;
    audioItem?.remove();
    remoteAudio.delete(msg.id);

    document.querySelector(`[data-peer="${msg.id}"]`)?.remove();
    document.querySelector(`#audio-${msg.id}`)?.remove();
    updateCount();
    setStatus('Bir arkadaşın odadan çıktı');
  } else if (msg.type === 'peer-name') {
    addPerson(msg.id, msg.name);
  }
}

async function applyPendingCandidates(id, pc) {
  for (const candidate of pendingCandidates.get(id) || []) {
    try { await pc.addIceCandidate(candidate); } catch {}
  }
  pendingCandidates.delete(id);
}

function setMuted(value) {
  muted = value;
  if (localStream) {
    localStream.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }
  micButton.classList.toggle('muted', muted);
  micButton.innerHTML = muted
    ? '<span class="mic-symbol">♩</span><span>Mikrofonu aç</span>'
    : '<span class="mic-symbol">♩</span><span>Mikrofon açık</span>';

  const state = document.querySelector('.self-card .person-state');
  if (state && localStream) {
    state.textContent = muted ? 'Mikrofon kapalı' : 'Sohbette';
  }
}

function leaveRoom() {
  send({ type: 'leave' });
  socket?.close();
  for (const pc of peers.values()) pc.close();
  peers.clear();
  peerNames.clear();
  pendingCandidates.clear();

  for (const audio of remoteAudio.values()) {
    audio.pause();
    audio.srcObject = null;
    audio.remove();
  }
  remoteAudio.clear();
  document.querySelectorAll('audio[id^="audio-"]').forEach(audio => audio.remove());

  localStream?.getTracks().forEach(track => track.stop());
  localStream = null;
  myId = '';

  history.pushState({}, '', '/');
  roomView.classList.add('hidden');
  home.classList.remove('hidden');
  people.querySelectorAll('.person-card:not(.self-card)').forEach(card => card.remove());
  document.querySelector('.self-card .person-state').textContent = 'Mikrofon hazırlanıyor';
  retryMicButton.classList.add('hidden');
  micButton.disabled = true;
  setMuted(true);
  updateCount();
}

document.querySelector('#create-room').addEventListener('click', () => showRoom(makeCode(), true));
document.querySelector('#join-form').addEventListener('submit', event => {
  event.preventDefault();
  const code = codeInput.value.trim().toLowerCase();
  if (!/^[a-z0-9-]{4,6}$/.test(code)) {
    homeError.textContent = 'Lütfen geçerli bir oda kodu gir.';
    return;
  }
  homeError.textContent = '';
  showRoom(code, true);
});

document.querySelector('#copy-link').addEventListener('click', async event => {
  try {
    await navigator.clipboard.writeText(location.href);
    event.currentTarget.innerHTML = 'Kopyalandı <span>✓</span>';
    setTimeout(() => { event.currentTarget.innerHTML = 'Bağlantıyı kopyala <span>↗</span>'; }, 1800);
  } catch {
    roomError.textContent = `Bağlantıyı kopyala: ${location.href}`;
  }
});

micButton.addEventListener('click', async () => {
  if (!localStream) {
    await requestMicrophone();
    if (localStream) setMuted(false);
    return;
  }
  setMuted(!muted);
});

retryMicButton.addEventListener('click', async () => {
  await requestMicrophone();
});

document.querySelector('#name-form').addEventListener('submit', event => {
  event.preventDefault();
  currentDisplayName = cleanDisplayName(nameInput.value);
  nameInput.value = currentDisplayName;
  safeStorageSet('sesOdasiName', currentDisplayName);
  document.querySelector('.self-card .person-name').textContent = currentDisplayName;
  document.querySelector('.self-card .avatar').textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
  send({ type: 'set-name', name: currentDisplayName });
});

volumeSlider.value = String(Math.round(masterVolume * 100));
setMasterVolume(volumeSlider.value);
document.querySelector('.self-card .person-name').textContent = currentDisplayName;
document.querySelector('.self-card .avatar').textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
volumeSlider.addEventListener('input', event => setMasterVolume(event.target.value));

document.querySelector('#leave-room').addEventListener('click', leaveRoom);
window.addEventListener('popstate', () => {
  if (!roomView.classList.contains('hidden')) leaveRoom();
});

const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom && /^[a-z0-9-]{4,6}$/i.test(initialRoom)) {
  showRoom(initialRoom, false);
}
