const home = document.querySelector('#home');
const roomView = document.querySelector('#room');
const homeError = document.querySelector('#home-error');
const roomError = document.querySelector('#room-error');
const codeInput = document.querySelector('#room-code');
const people = document.querySelector('#people');
const screenStage = document.querySelector('#screen-stage');
const screenButton = document.querySelector('#screen-toggle');
const micButton = document.querySelector('#mic-toggle');
const statusText = document.querySelector('#connection-status');
const roomLabel = document.querySelector('#room-label');
const peopleCount = document.querySelector('#people-count');
const syncBadge = document.querySelector('#sync-badge');
const nameInput = document.querySelector('#display-name');
const volumeSlider = document.querySelector('#volume-slider');
const volumeValue = document.querySelector('#volume-value');
const retryMicButton = document.querySelector('#retry-mic');
const micSelect = document.querySelector('#mic-select');
const speakerSelect = document.querySelector('#speaker-select');
const outputBlock = document.querySelector('#output-block');
const micTestBtn = document.querySelector('#mic-test-btn');
const chatMessages = document.querySelector('#chat-messages');
const chatForm = document.querySelector('#chat-form');
const chatInput = document.querySelector('#chat-input');

let roomCode = '';
let roomJoinFailed = false;
let manualLeave = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let myId = '';
let socket;
let localStream = null;
let screenStream = null;
let isSharingScreen = false;
let micRequestPromise = null;
let muted = true;
let selectedMicId = '';
let selectedSpeakerId = '';

let audioCtx = null;
let loopbackAudio = null;
let isTestingMic = false;
const vadMonitors = new Map();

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
const makingOffer = new Map();
const ignoreOffer = new Map();
const isSettingRemoteAnswerPending = new Map();
const screenSenders = new Map();
const screenReceivers = new Map();
const pendingScreenIce = new Map();
const peerNames = new Map();
const peerMutes = new Map();
const peerScreenSharing = new Map();
const peerVolumes = new Map();
const pendingCandidates = new Map();
const remoteAudio = new Map();
const remoteScreenAudio = new Map();

const USER_COLORS = [
  { text: '#b7ef75', avatarBg: '#5a733b' },
  { text: '#7cc4ff', avatarBg: '#375d7d' },
  { text: '#ff9e7d', avatarBg: '#7d4937' },
  { text: '#c59bff', avatarBg: '#56437a' },
  { text: '#ffd166', avatarBg: '#7a632b' },
  { text: '#ff85b3', avatarBg: '#7a3b53' },
  { text: '#5ce1e6', avatarBg: '#2b676b' },
  { text: '#a3e635', avatarBg: '#4d6e19' }
];

function colorForUser(id, name = '') {
  const key = String(id || name || 'default');
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash) + key.charCodeAt(i);
    hash |= 0;
  }
  return USER_COLORS[Math.abs(hash) % USER_COLORS.length];
}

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
function formatTimestamp(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
    : `${m}:${String(rem).padStart(2, '0')}`;
}

function getAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(type) {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'join') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.12);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.start(now);
      osc.stop(now + 0.26);
    } else if (type === 'leave') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(493.88, now);
      osc.frequency.exponentialRampToValueAtTime(369.99, now + 0.14);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.start(now);
      osc.stop(now + 0.27);
    } else if (type === 'unmute') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(783.99, now + 0.06);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (type === 'mute') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(392.00, now + 0.06);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.16);
    }
  } catch {}
}

function startVadMonitor(key, stream, getCard, isSelf = false) {
  stopVadMonitor(key);
  const ctx = getAudioContext();
  if (!ctx || !stream || !stream.getAudioTracks().length) return;

  try {
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    let speaking = false;
    let silenceFrames = 0;

    const timer = setInterval(() => {
      const card = getCard();
      if (!card) return;

      if (isSelf && muted) {
        if (speaking) {
          speaking = false;
          card.classList.remove('is-speaking');
          const st = card.querySelector('.person-state');
          if (st && localStream) st.textContent = isSharingScreen ? 'Ekran paylaşıyor' : 'Mikrofon kapalı';
        }
        return;
      }

      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length;

      if (avg > 16) {
        silenceFrames = 0;
        if (!speaking) {
          speaking = true;
          card.classList.add('is-speaking');
          const st = card.querySelector('.person-state');
          if (st) st.textContent = 'Konuşuyor…';
        }
      } else if (speaking) {
        silenceFrames++;
        if (silenceFrames > 5) {
          speaking = false;
          card.classList.remove('is-speaking');
          const st = card.querySelector('.person-state');
          if (st) {
            if (isSelf) {
              st.textContent = isSharingScreen ? 'Ekran paylaşıyor' : 'Sohbette';
            } else {
              const peerId = card.dataset.peer;
              st.textContent = peerScreenSharing.get(peerId) ? 'Ekran paylaşıyor' : 'Sohbette';
            }
          }
        }
      }
    }, 90);

    vadMonitors.set(key, { timer, source, analyser });
  } catch {}
}

function stopVadMonitor(key) {
  const item = vadMonitors.get(key);
  if (!item) return;
  clearInterval(item.timer);
  try { item.source.disconnect(); } catch {}
  vadMonitors.delete(key);
}

async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter(d => d.kind === 'audioinput');
    const speakers = devices.filter(d => d.kind === 'audiooutput');

    if (mics.length) {
      const currentMic = micSelect.value || selectedMicId;
      micSelect.innerHTML = '';
      mics.forEach((d, idx) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Mikrofon ${idx + 1}`;
        micSelect.append(opt);
      });
      if (currentMic && [...micSelect.options].some(o => o.value === currentMic)) {
        micSelect.value = currentMic;
      }
    }

    if (speakers.length && 'setSinkId' in HTMLMediaElement.prototype) {
      outputBlock.classList.remove('hidden');
      const currentSpk = speakerSelect.value || selectedSpeakerId;
      speakerSelect.innerHTML = '';
      speakers.forEach((d, idx) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Hoparlör ${idx + 1}`;
        speakerSelect.append(opt);
      });
      if (currentSpk && [...speakerSelect.options].some(o => o.value === currentSpk)) {
        speakerSelect.value = currentSpk;
      }
    }
  } catch {}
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

function updateScreenStageVisibility() {
  const hasCards = screenStage.querySelectorAll('.screen-card').length > 0;
  screenStage.classList.toggle('hidden', !hasCards);
}

function cleanupRemoteScreen(peerId) {
  const rPc = screenReceivers.get(peerId);
  if (rPc) {
    rPc.close();
    screenReceivers.delete(peerId);
  }
  pendingScreenIce.delete(peerId);

  const screenAudio = remoteScreenAudio.get(peerId);
  if (screenAudio) {
    screenAudio.pause();
    screenAudio.srcObject = null;
    screenAudio.remove();
    remoteScreenAudio.delete(peerId);
  }
  const card = screenStage.querySelector(`[data-screen-peer="${peerId}"]`);
  if (card) {
    const vid = card.querySelector('.screen-video');
    if (vid) {
      vid.pause();
      vid.srcObject = null;
    }
    card.remove();
  }
  updateScreenStageVisibility();
}

function attachRemoteScreenStream(peerId, stream) {
  const existingCard = screenStage.querySelector(`[data-screen-peer="${peerId}"]`);
  const videoTrack = stream.getVideoTracks()[0];
  const audioTrack = stream.getAudioTracks()[0];

  if (audioTrack) {
    const prev = remoteScreenAudio.get(peerId);
    if (prev) {
      prev.pause();
      prev.srcObject = null;
      prev.remove();
    }
    const audio = document.createElement('audio');
    audio.id = `screen-audio-${peerId}`;
    audio.autoplay = true;
    audio.playsInline = true;
    audio.srcObject = new MediaStream([audioTrack]);
    if (selectedSpeakerId && typeof audio.setSinkId === 'function') {
      audio.setSinkId(selectedSpeakerId).catch(() => {});
    }
    const pVol = peerVolumes.get(peerId) ?? 1;
    audio.volume = Math.max(0, Math.min(1, masterVolume * pVol));
    document.body.append(audio);
    remoteScreenAudio.set(peerId, audio);
    audio.play().catch(() => {});
  }

  if (!videoTrack) return;

  if (existingCard) {
    const vid = existingCard.querySelector('.screen-video');
    if (vid) {
      vid.srcObject = stream;
      vid.play().catch(() => {});
    }
    return;
  }

  const name = nameFor(peerId, peerNames.get(peerId));
  const card = document.createElement('div');
  card.className = 'screen-card';
  card.dataset.screenPeer = peerId;

  const head = document.createElement('div');
  head.className = 'screen-card-head';

  const title = document.createElement('span');
  title.className = 'screen-card-title';
  title.textContent = `🖥 ${name} ekran paylaşıyor`;

  const fsBtn = document.createElement('button');
  fsBtn.type = 'button';
  fsBtn.className = 'screen-fs-btn';
  fsBtn.textContent = 'Tam ekran';

  const video = document.createElement('video');
  video.className = 'screen-video';
  video.autoplay = true;
  video.playsInline = true;
  video.srcObject = stream;

  fsBtn.addEventListener('click', () => {
    const target = video.requestFullscreen ? video : card;
    target.requestFullscreen?.().catch(() => {});
  });

  videoTrack.addEventListener('ended', () => {
    cleanupRemoteScreen(peerId);
  }, { once: true });

  head.append(title, fsBtn);
  card.append(head, video);
  screenStage.append(card);
  updateScreenStageVisibility();
  video.play().catch(() => {});
}

async function createScreenSenderToPeer(peerId) {
  if (!isSharingScreen || !screenStream) return;
  screenSenders.get(peerId)?.close();

  const pc = new RTCPeerConnection(iceConfig);
  for (const track of screenStream.getTracks()) {
    pc.addTrack(track, screenStream);
  }

  pc.onicecandidate = event => {
    if (event.candidate) {
      send({ type: 'screen-ice', to: peerId, data: event.candidate });
    }
  };

  screenSenders.set(peerId, pc);

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'screen-offer', to: peerId, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Ekran yayını başlatılamadı.';
  }
}

async function handleScreenOffer(fromId, offer) {
  applyPeerScreenUI(fromId, true);
  screenReceivers.get(fromId)?.close();
  const pc = new RTCPeerConnection(iceConfig);
  const incomingStream = new MediaStream();

  pc.ontrack = event => {
    incomingStream.addTrack(event.track);
    attachRemoteScreenStream(fromId, incomingStream);
  };

  pc.onicecandidate = event => {
    if (event.candidate) {
      send({ type: 'screen-ice', to: fromId, data: event.candidate });
    }
  };

  screenReceivers.set(fromId, pc);

  try {
    await pc.setRemoteDescription(offer);
    for (const c of pendingScreenIce.get(fromId) || []) {
      try { await pc.addIceCandidate(c); } catch {}
    }
    pendingScreenIce.delete(fromId);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    send({ type: 'screen-answer', to: fromId, data: pc.localDescription });
  } catch {}
}

function renderSelfScreenCard() {
  const prevSelf = screenStage.querySelector('[data-screen-peer="self"]');
  if (prevSelf) {
    const prevVid = prevSelf.querySelector('.screen-video');
    if (prevVid) {
      prevVid.pause();
      prevVid.srcObject = null;
    }
    prevSelf.remove();
  }
  if (!isSharingScreen || !screenStream) {
    updateScreenStageVisibility();
    return;
  }

  const videoTrack = screenStream.getVideoTracks()[0];
  if (!videoTrack) return;

  const card = document.createElement('div');
  card.className = 'screen-card self-screen-card';
  card.dataset.screenPeer = 'self';

  const head = document.createElement('div');
  head.className = 'screen-card-head';

  const title = document.createElement('span');
  title.className = 'screen-card-title';
  title.textContent = '🖥 Kendi ekranını paylaşıyorsun';

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'screen-stop-btn';
  stopBtn.textContent = 'Paylaşımı durdur';
  stopBtn.addEventListener('click', () => stopScreenShare(true));

  const video = document.createElement('video');
  video.className = 'screen-video';
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.srcObject = new MediaStream([videoTrack]);

  head.append(title, stopBtn);
  card.append(head, video);
  screenStage.prepend(card);
  updateScreenStageVisibility();
  video.play().catch(() => {});
}

async function startScreenShare() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    roomError.textContent = 'Bu tarayıcı veya bağlantı üzerinden ekran paylaşımı desteklenmiyor.';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true
    });

    screenStream = stream;
    isSharingScreen = true;
    if (!roomJoinFailed) roomError.textContent = '';

    screenButton.classList.add('sharing');
    screenButton.innerHTML = '<span>⏹</span><span>Paylaşımı durdur</span>';

    const selfCard = document.querySelector('.self-card');
    if (selfCard) {
      selfCard.classList.add('is-sharing');
      const st = selfCard.querySelector('.person-state');
      if (st && !selfCard.classList.contains('is-speaking')) {
        st.textContent = 'Ekran paylaşıyor';
      }
    }

    renderSelfScreenCard();
    send({ type: 'screen-share-state', sharing: true });

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        stopScreenShare(true);
      }, { once: true });
    }

    for (const peerId of peers.keys()) {
      await createScreenSenderToPeer(peerId);
    }
  } catch (err) {
    if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
      roomError.textContent = 'Ekran paylaşımı başlatılamadı.';
    }
  }
}

async function stopScreenShare(notifyPeers = true) {
  const hadStream = Boolean(screenStream) || isSharingScreen;
  isSharingScreen = false;

  for (const sPc of screenSenders.values()) sPc.close();
  screenSenders.clear();

  if (screenStream) {
    screenStream.getTracks().forEach(t => t.stop());
    screenStream = null;
  }

  screenButton.classList.remove('sharing');
  screenButton.innerHTML = '<span>🖥</span><span>Ekran paylaş</span>';

  const selfCard = document.querySelector('.self-card');
  if (selfCard) {
    selfCard.classList.remove('is-sharing');
    const st = selfCard.querySelector('.person-state');
    if (st && localStream && !selfCard.classList.contains('is-speaking')) {
      st.textContent = muted ? 'Mikrofon kapalı' : 'Sohbette';
    }
  }

  const prevSelf = screenStage.querySelector('[data-screen-peer="self"]');
  if (prevSelf) {
    const prevVid = prevSelf.querySelector('.screen-video');
    if (prevVid) {
      prevVid.pause();
      prevVid.srcObject = null;
    }
    prevSelf.remove();
  }
  updateScreenStageVisibility();

  if (hadStream && notifyPeers) {
    send({ type: 'screen-share-state', sharing: false });
  }
}

function showRoom(code, fromUserGesture = false) {
  roomCode = code.toLowerCase();
  roomJoinFailed = false;
  manualLeave = false;
  reconnectAttempts = 0;
  clearTimeout(reconnectTimer);

  history.pushState({}, '', `/?room=${encodeURIComponent(roomCode)}`);
  home.classList.add('hidden');
  roomView.classList.remove('hidden');
  roomLabel.textContent = `ODA · ${roomCode.toUpperCase()}`;
  syncBadge.classList.add('hidden');
  roomError.textContent = '';
  chatMessages.innerHTML = '';
  screenStage.innerHTML = '';
  updateScreenStageVisibility();
  nameInput.value = currentDisplayName;

  if (fromUserGesture) {
    getAudioContext();
    requestMicrophone();
  }
  connect();
}

function setStatus(text) { statusText.textContent = text; }
function send(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }

function cleanupPeersOnly() {
  for (const pc of peers.values()) pc.close();
  peers.clear();
  makingOffer.clear();
  ignoreOffer.clear();
  isSettingRemoteAnswerPending.clear();
  for (const pc of screenSenders.values()) pc.close();
  screenSenders.clear();
  pendingCandidates.clear();
  for (const [id, audio] of remoteAudio.entries()) {
    stopVadMonitor(id);
    audio.pause();
    audio.srcObject = null;
    audio.remove();
  }
  remoteAudio.clear();
  for (const peerId of new Set([...screenReceivers.keys(), ...remoteScreenAudio.keys()])) {
    cleanupRemoteScreen(peerId);
  }
  document.querySelectorAll('audio[id^="audio-"], audio[id^="screen-audio-"]').forEach(audio => audio.remove());
  people.querySelectorAll('.person-card:not(.self-card)').forEach(card => card.remove());
  updateCount();
}

async function connect() {
  clearTimeout(reconnectTimer);
  setStatus(reconnectAttempts > 0 ? `Yeniden bağlanılıyor (${reconnectAttempts})…` : 'Odaya bağlanıyor…');
  await loadIceConfig();

  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${location.host}/signal`);

  socket.addEventListener('open', () => {
    reconnectAttempts = 0;
    send({
      type: 'join',
      room: roomCode,
      name: currentDisplayName,
      muted,
      screenSharing: isSharingScreen
    });
    if (!localStream && !micRequestPromise) {
      requestMicrophone();
    }
  });

  socket.addEventListener('message', event => handleMessage(JSON.parse(event.data)));

  socket.addEventListener('close', () => {
    if (manualLeave || roomView.classList.contains('hidden')) return;
    cleanupPeersOnly();
    reconnectAttempts++;
    const delay = Math.min(10000, 1500 * Math.pow(1.4, Math.min(reconnectAttempts, 5)));
    setStatus('Bağlantı koptu · otomatik yeniden bağlanıyor…');
    reconnectTimer = setTimeout(connect, delay);
  });

  socket.addEventListener('error', () => {
    if (!reconnectAttempts) {
      roomError.textContent = 'Sunucuyla bağlantı kuruluyor, lütfen bekleyin…';
    }
  });
}

async function requestMicrophone(deviceId = '') {
  if (localStream && !deviceId) return localStream;
  if (micRequestPromise) return micRequestPromise;

  if (!navigator.mediaDevices?.getUserMedia) {
    roomError.textContent = 'Mikrofon erişimi için HTTPS bağlantısı gerekli.';
    document.querySelector('.self-card .person-state').textContent = 'HTTPS gerekli';
    retryMicButton.classList.remove('hidden');
    return null;
  }

  document.querySelector('.self-card .person-state').textContent = 'Mikrofon izni bekleniyor…';

  const constraints = deviceId
    ? { audio: { deviceId: { exact: deviceId } }, video: false }
    : { audio: true, video: false };

  micRequestPromise = navigator.mediaDevices.getUserMedia(constraints)
    .then(async stream => {
      if (localStream) {
        localStream.getTracks().forEach(t => t.stop());
      }
      localStream = stream;
      micButton.disabled = false;
      retryMicButton.classList.add('hidden');
      if (!roomJoinFailed) roomError.textContent = '';

      await refreshDevices();
      startVadMonitor('self', localStream, () => document.querySelector('.self-card'), true);
      setMuted(muted, false);

      if (isTestingMic && loopbackAudio) {
        loopbackAudio.srcObject = localStream;
      }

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

function applyPeerMuteUI(id, isMuted) {
  peerMutes.set(id, Boolean(isMuted));
  const card = document.querySelector(`[data-peer="${id}"]`);
  if (!card) return;
  card.classList.toggle('is-muted', Boolean(isMuted));
  if (isMuted) {
    card.classList.remove('is-speaking');
    const st = card.querySelector('.person-state');
    if (st && st.textContent === 'Konuşuyor…') {
      st.textContent = peerScreenSharing.get(id) ? 'Ekran paylaşıyor' : 'Sohbette';
    }
  }
}

function applyPeerScreenUI(id, sharing) {
  const active = Boolean(sharing);
  peerScreenSharing.set(id, active);
  const card = document.querySelector(`[data-peer="${id}"]`);
  if (card) {
    card.classList.toggle('is-sharing', active);
    const st = card.querySelector('.person-state');
    if (st && !card.classList.contains('is-speaking')) {
      st.textContent = active ? 'Ekran paylaşıyor' : 'Sohbette';
    }
  }
  if (!active) {
    cleanupRemoteScreen(id);
  }
}

function updateAudioElementVolume(id) {
  const audio = remoteAudio.get(id);
  const pVol = peerVolumes.get(id) ?? 1;
  const targetVol = Math.max(0, Math.min(1, masterVolume * pVol));
  if (audio) audio.volume = targetVol;
  const screenAudio = remoteScreenAudio.get(id);
  if (screenAudio) screenAudio.volume = targetVol;
}

function updateSelfColors() {
  const selfAvatar = document.querySelector('.self-avatar');
  if (!selfAvatar) return;
  const palette = colorForUser(myId || currentDisplayName, currentDisplayName);
  selfAvatar.style.background = palette.avatarBg;
}

function addPerson(id, providedName, isMuted = null, isScreen = null) {
  const existing = document.querySelector(`[data-peer="${id}"]`);
  const name = nameFor(id, providedName);
  const palette = colorForUser(id, name);

  if (existing) {
    existing.querySelector('.person-name').textContent = name;
    const av = existing.querySelector('.avatar');
    av.childNodes[0].textContent = name[0].toLocaleUpperCase('tr-TR');
    av.style.background = palette.avatarBg;
    if (isMuted !== null) applyPeerMuteUI(id, isMuted);
    if (isScreen !== null) applyPeerScreenUI(id, isScreen);
    return;
  }

  const card = document.createElement('div');
  card.className = 'person-card';
  card.dataset.peer = id;
  if (isMuted ?? peerMutes.get(id)) card.classList.add('is-muted');
  if (isScreen ?? peerScreenSharing.get(id)) card.classList.add('is-sharing');

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.style.background = palette.avatarBg;
  avatar.textContent = name[0].toLocaleUpperCase('tr-TR');

  const badge = document.createElement('span');
  badge.className = 'mute-badge';
  badge.title = 'Mikrofonu kapalı';
  badge.textContent = '🔇';
  avatar.append(badge);

  const label = document.createElement('span');
  label.className = 'person-name';
  label.textContent = name;

  const state = document.createElement('span');
  state.className = 'person-state';
  state.textContent = (isScreen ?? peerScreenSharing.get(id)) ? 'Ekran paylaşıyor' : 'Bağlanıyor…';

  const volWrap = document.createElement('div');
  volWrap.className = 'peer-volume';
  volWrap.title = 'Kişi ses düzeyi';
  const volRange = document.createElement('input');
  volRange.type = 'range';
  volRange.min = '0';
  volRange.max = '100';
  volRange.value = String(Math.round((peerVolumes.get(id) ?? 1) * 100));
  volRange.ariaLabel = `${name} ses düzeyi`;
  volRange.addEventListener('input', () => {
    peerVolumes.set(id, Number(volRange.value) / 100);
    updateAudioElementVolume(id);
  });
  volWrap.append(volRange);

  card.append(avatar, label, state, volWrap);
  people.append(card);
  updateCount();
}

function updateCount() {
  const n = people.querySelectorAll('.person-card').length;
  peopleCount.textContent = `${n} kişi`;
}

function makePeer(id, name, isMuted = null, isScreen = null) {
  if (peers.has(id)) {
    addPerson(id, name, isMuted, isScreen);
    return peers.get(id);
  }

  const pc = new RTCPeerConnection(iceConfig);
  makingOffer.set(id, false);
  ignoreOffer.set(id, false);
  isSettingRemoteAnswerPending.set(id, false);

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
    startVadMonitor(id, stream, () => document.querySelector(`[data-peer="${id}"]`), false);
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (card && !card.classList.contains('is-speaking')) {
      card.querySelector('.person-state').textContent = peerScreenSharing.get(id) ? 'Ekran paylaşıyor' : 'Sohbette';
    }
  };

  pc.onconnectionstatechange = () => {
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (pc.connectionState === 'connected') {
      if (card && !card.classList.contains('is-speaking')) {
        card.querySelector('.person-state').textContent = peerScreenSharing.get(id) ? 'Ekran paylaşıyor' : 'Sohbette';
      }
      setStatus('Oda açık · arkadaşlarınla konuşabilirsin');
    } else if (pc.connectionState === 'failed') {
      if (card) card.querySelector('.person-state').textContent = 'Ağ engeli (TURN gerekli)';
      roomError.textContent = 'Farklı ağlar arasında doğrudan bağlantı kurulamadı. Sunucuya TURN ayarları eklenmeli.';
    } else if (pc.connectionState === 'disconnected') {
      if (card) card.querySelector('.person-state').textContent = 'Bağlantı zayıf…';
    }
  };

  peers.set(id, pc);
  addPerson(id, name, isMuted, isScreen);

  if (isSharingScreen && screenStream) {
    createScreenSenderToPeer(id);
  }

  return pc;
}

async function createAndSendOffer(id, pc) {
  if (!pc || pc.signalingState === 'closed') return;
  if (makingOffer.get(id)) return;
  try {
    makingOffer.set(id, true);
    const offer = await pc.createOffer();
    if (pc.signalingState !== 'stable') return;
    await pc.setLocalDescription(offer);
    send({ type: 'offer', to: id, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Ses bağlantısı başlatılamadı.';
  } finally {
    makingOffer.set(id, false);
  }
}

async function handleIncomingOffer(fromId, description) {
  const pc = makePeer(fromId, peerNames.get(fromId));
  const polite = !myId || myId > fromId;
  const offerCollision =
    description.type === 'offer' &&
    (makingOffer.get(fromId) || pc.signalingState !== 'stable');

  ignoreOffer.set(fromId, !polite && offerCollision);
  if (ignoreOffer.get(fromId)) {
    return;
  }

  try {
    if (offerCollision && pc.signalingState === 'have-local-offer') {
      await Promise.all([
        pc.setLocalDescription({ type: 'rollback' }),
        pc.setRemoteDescription(description)
      ]);
    } else {
      await pc.setRemoteDescription(description);
    }
    await applyPendingCandidates(fromId, pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    send({ type: 'answer', to: fromId, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Ses bağlantısı kurulamadı.';
  }
}

async function handleIncomingAnswer(fromId, description) {
  const pc = peers.get(fromId);
  if (!pc || pc.signalingState !== 'have-local-offer') return;
  try {
    isSettingRemoteAnswerPending.set(fromId, true);
    await pc.setRemoteDescription(description);
    await applyPendingCandidates(fromId, pc);
  } catch {} finally {
    isSettingRemoteAnswerPending.set(fromId, false);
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
  if (selectedSpeakerId && typeof audio.setSinkId === 'function') {
    audio.setSinkId(selectedSpeakerId).catch(() => {});
  }
  document.body.append(audio);
  remoteAudio.set(id, audio);
  updateAudioElementVolume(id);

  try {
    await audio.play();
  } catch {
    roomError.textContent = 'Sesi duymak için ekrana herhangi bir yere dokun.';
    const unlock = () => {
      getAudioContext();
      for (const el of remoteAudio.values()) el.play().catch(() => {});
      for (const el of remoteScreenAudio.values()) el.play().catch(() => {});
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
  for (const id of remoteAudio.keys()) updateAudioElementVolume(id);
  for (const id of remoteScreenAudio.keys()) updateAudioElementVolume(id);
}

function appendChatMessage(senderId, name, text) {
  const line = document.createElement('div');
  line.className = 'chat-line';

  const palette = colorForUser(senderId, name);
  const author = document.createElement('span');
  author.className = 'chat-author';
  author.style.color = palette.text;
  author.textContent = `${name}:`;
  line.append(author);

  const textWrap = document.createElement('span');
  textWrap.className = 'chat-text';

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);
  for (const part of parts) {
    if (/^https?:\/\//.test(part)) {
      const a = document.createElement('a');
      a.href = part;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = part;
      textWrap.append(a);
    } else {
      textWrap.append(document.createTextNode(part));
    }
  }

  line.append(textWrap);
  chatMessages.append(line);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function appendSystemSyncLog(msg) {
  if (msg.silent) return;
  syncBadge.classList.remove('hidden');
  const line = document.createElement('div');
  line.className = 'chat-line system-sync';
  const actionLabel = msg.action === 'play'
    ? 'videoyu başlattı'
    : msg.action === 'pause'
      ? 'videoyu duraklattı'
      : 'videoyu sardı';
  line.textContent = `🎬 ${cleanDisplayName(msg.name)} ${actionLabel} (${formatTimestamp(msg.currentTime)})`;
  chatMessages.append(line);
  chatMessages.scrollTop = chatMessages.scrollHeight;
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
    roomError.textContent = '';
    myId = msg.id;
    updateSelfColors();
    setStatus(msg.peers.length ? 'Arkadaşların bağlanıyor…' : 'Oda hazır · bağlantıyı arkadaşlarına gönder');

    for (const entry of msg.peers) {
      const peer = typeof entry === 'string' ? { id: entry, name: '', muted: true, screenSharing: false } : entry;
      if (!peer?.id) continue;
      const pc = makePeer(peer.id, peer.name, peer.muted, peer.screenSharing);
      if (myId < peer.id) {
        await createAndSendOffer(peer.id, pc);
      }
    }
  } else if (msg.type === 'peer-joined') {
    playTone('join');
    const pc = makePeer(msg.id, msg.name, msg.muted, msg.screenSharing);
    setStatus('Bir arkadaşın odaya katıldı…');
    if (myId && myId < msg.id) {
      await createAndSendOffer(msg.id, pc);
    }
  } else if (msg.type === 'offer') {
    await handleIncomingOffer(msg.from, msg.data);
  } else if (msg.type === 'answer') {
    await handleIncomingAnswer(msg.from, msg.data);
  } else if (msg.type === 'ice') {
    const pc = peers.get(msg.from);
    if (pc?.remoteDescription && !isSettingRemoteAnswerPending.get(msg.from)) {
      try { await pc.addIceCandidate(msg.data); } catch {}
    } else {
      const queue = pendingCandidates.get(msg.from) || [];
      queue.push(msg.data);
      pendingCandidates.set(msg.from, queue);
    }
  } else if (msg.type === 'screen-offer') {
    await handleScreenOffer(msg.from, msg.data);
  } else if (msg.type === 'screen-answer') {
    const sPc = screenSenders.get(msg.from);
    if (sPc) {
      try { await sPc.setRemoteDescription(msg.data); } catch {}
    }
  } else if (msg.type === 'screen-ice') {
    const rPc = screenReceivers.get(msg.from);
    if (rPc?.remoteDescription) {
      try { await rPc.addIceCandidate(msg.data); } catch {}
    } else {
      const queue = pendingScreenIce.get(msg.from) || [];
      queue.push(msg.data);
      pendingScreenIce.set(msg.from, queue);
    }
  } else if (msg.type === 'peer-left') {
    playTone('leave');
    stopVadMonitor(msg.id);
    screenSenders.get(msg.id)?.close();
    screenSenders.delete(msg.id);
    cleanupRemoteScreen(msg.id);
    peers.get(msg.id)?.close();
    peers.delete(msg.id);
    makingOffer.delete(msg.id);
    ignoreOffer.delete(msg.id);
    isSettingRemoteAnswerPending.delete(msg.id);
    peerNames.delete(msg.id);
    peerMutes.delete(msg.id);
    peerScreenSharing.delete(msg.id);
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
    const screenTitle = screenStage.querySelector(`[data-screen-peer="${msg.id}"] .screen-card-title`);
    if (screenTitle) screenTitle.textContent = `🖥 ${cleanDisplayName(msg.name)} ekran paylaşıyor`;
  } else if (msg.type === 'peer-mute') {
    applyPeerMuteUI(msg.id, msg.muted);
  } else if (msg.type === 'screen-share-state') {
    applyPeerScreenUI(msg.id, msg.sharing);
  } else if (msg.type === 'chat') {
    appendChatMessage(msg.id, cleanDisplayName(msg.name), String(msg.text || ''));
  } else if (msg.type === 'video-sync') {
    appendSystemSyncLog(msg);
  }
}

async function applyPendingCandidates(id, pc) {
  for (const candidate of pendingCandidates.get(id) || []) {
    try { await pc.addIceCandidate(candidate); } catch {}
  }
  pendingCandidates.delete(id);
}

function setMuted(value, playFeedback = true) {
  const changed = muted !== value;
  muted = value;
  if (localStream) {
    localStream.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }
  micButton.classList.toggle('muted', muted);
  micButton.innerHTML = muted
    ? '<span class="mic-symbol">♩</span><span>Mikrofonu aç</span>'
    : '<span class="mic-symbol">♩</span><span>Mikrofon açık</span>';

  const selfCard = document.querySelector('.self-card');
  if (selfCard) {
    selfCard.classList.toggle('is-muted', muted);
    if (muted) selfCard.classList.remove('is-speaking');
    const state = selfCard.querySelector('.person-state');
    if (state && localStream) {
      state.textContent = muted
        ? (isSharingScreen ? 'Ekran paylaşıyor' : 'Mikrofon kapalı')
        : 'Sohbette';
    }
  }

  if (changed && playFeedback) {
    playTone(muted ? 'mute' : 'unmute');
  }
  send({ type: 'mute-state', muted });
}

function stopMicTest() {
  isTestingMic = false;
  micTestBtn.classList.remove('active');
  micTestBtn.textContent = 'Test et';
  if (loopbackAudio) {
    loopbackAudio.pause();
    loopbackAudio.srcObject = null;
    loopbackAudio.remove();
    loopbackAudio = null;
  }
}

async function leaveRoom() {
  manualLeave = true;
  clearTimeout(reconnectTimer);
  stopMicTest();
  stopVadMonitor('self');
  await stopScreenShare(false);

  send({ type: 'leave' });
  socket?.close();
  cleanupPeersOnly();
  peerNames.clear();
  peerMutes.clear();
  peerScreenSharing.clear();

  localStream?.getTracks().forEach(track => track.stop());
  localStream = null;
  myId = '';

  history.pushState({}, '', '/');
  roomView.classList.add('hidden');
  home.classList.remove('hidden');
  const selfCard = document.querySelector('.self-card');
  selfCard.classList.add('is-muted');
  selfCard.classList.remove('is-speaking', 'is-sharing');
  selfCard.querySelector('.person-state').textContent = 'Mikrofon hazırlanıyor';
  retryMicButton.classList.add('hidden');
  micButton.disabled = true;
  muted = true;
  micButton.classList.add('muted');
  micButton.innerHTML = '<span class="mic-symbol">♩</span><span>Mikrofonu aç</span>';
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

screenButton.addEventListener('click', async () => {
  getAudioContext();
  if (isSharingScreen) {
    await stopScreenShare(true);
  } else {
    await startScreenShare();
  }
});

micButton.addEventListener('click', async () => {
  getAudioContext();
  if (!localStream) {
    await requestMicrophone(selectedMicId);
    if (localStream) setMuted(false);
    return;
  }
  setMuted(!muted);
});

retryMicButton.addEventListener('click', async () => {
  getAudioContext();
  await requestMicrophone(selectedMicId);
});

micSelect.addEventListener('change', async () => {
  selectedMicId = micSelect.value;
  await requestMicrophone(selectedMicId);
});

speakerSelect.addEventListener('change', () => {
  selectedSpeakerId = speakerSelect.value;
  for (const audio of remoteAudio.values()) {
    if (typeof audio.setSinkId === 'function') {
      audio.setSinkId(selectedSpeakerId).catch(() => {});
    }
  }
  for (const audio of remoteScreenAudio.values()) {
    if (typeof audio.setSinkId === 'function') {
      audio.setSinkId(selectedSpeakerId).catch(() => {});
    }
  }
});

micTestBtn.addEventListener('click', async () => {
  getAudioContext();
  if (isTestingMic) {
    stopMicTest();
    return;
  }
  const stream = await requestMicrophone(selectedMicId);
  if (!stream) return;

  if (muted) setMuted(false);
  isTestingMic = true;
  micTestBtn.classList.add('active');
  micTestBtn.textContent = 'Testi durdur';

  loopbackAudio = document.createElement('audio');
  loopbackAudio.autoplay = true;
  loopbackAudio.playsInline = true;
  loopbackAudio.srcObject = stream;
  loopbackAudio.volume = 0.85;
  document.body.append(loopbackAudio);
  loopbackAudio.play().catch(() => {});
});

document.querySelector('#name-form').addEventListener('submit', event => {
  event.preventDefault();
  currentDisplayName = cleanDisplayName(nameInput.value);
  nameInput.value = currentDisplayName;
  safeStorageSet('sesOdasiName', currentDisplayName);
  document.querySelector('.self-card .person-name').textContent = currentDisplayName;
  document.querySelector('.self-card .avatar').childNodes[0].textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
  updateSelfColors();
  send({ type: 'set-name', name: currentDisplayName });
});

chatForm.addEventListener('submit', event => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  if (socket?.readyState !== WebSocket.OPEN) {
    roomError.textContent = 'Bağlantı henüz hazır değil, mesaj gönderilemedi.';
    return;
  }
  send({ type: 'chat', text });
  chatInput.value = '';
});

window.addEventListener('keydown', event => {
  if (roomView.classList.contains('hidden')) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;

  if (event.code === 'KeyM') {
    event.preventDefault();
    micButton.click();
  }
});

volumeSlider.value = String(Math.round(masterVolume * 100));
setMasterVolume(volumeSlider.value);
document.querySelector('.self-card .person-name').textContent = currentDisplayName;
document.querySelector('.self-card .avatar').childNodes[0].textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
updateSelfColors();
volumeSlider.addEventListener('input', event => setMasterVolume(event.target.value));

document.querySelector('#leave-room').addEventListener('click', leaveRoom);
window.addEventListener('popstate', () => {
  if (!roomView.classList.contains('hidden')) leaveRoom();
});

const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom && /^[a-z0-9-]{4,6}$/i.test(initialRoom)) {
  showRoom(initialRoom, false);
}
