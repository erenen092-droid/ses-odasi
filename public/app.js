const home = document.querySelector('#home');
const roomView = document.querySelector('#room');
const homeError = document.querySelector('#home-error');
const roomError = document.querySelector('#room-error');
const codeInput = document.querySelector('#room-code');
const people = document.querySelector('#people');
const micButton = document.querySelector('#mic-toggle');
const camButton = document.querySelector('#cam-toggle');
const statusText = document.querySelector('#connection-status');
const roomLabel = document.querySelector('#room-label');
const peopleCount = document.querySelector('#people-count');
const syncBadge = document.querySelector('#sync-badge');
const nameInput = document.querySelector('#display-name');
const volumeSlider = document.querySelector('#volume-slider');
const volumeValue = document.querySelector('#volume-value');
const retryMicButton = document.querySelector('#retry-mic');
const micSelect = document.querySelector('#mic-select');
const camSelect = document.querySelector('#cam-select');
const speakerSelect = document.querySelector('#speaker-select');
const outputBlock = document.querySelector('#output-block');
const micTestBtn = document.querySelector('#mic-test-btn');
const chatMessages = document.querySelector('#chat-messages');
const chatForm = document.querySelector('#chat-form');
const chatInput = document.querySelector('#chat-input');
const selfVideoBox = document.querySelector('#self-video-box');
const selfVideoEl = document.querySelector('#self-video');
const selfPipBtn = document.querySelector('#self-pip-btn');

let roomCode = '';
let roomJoinFailed = false;
let manualLeave = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let myId = '';
let socket;
let localStream = null;
let localVideoStream = null;
let micRequestPromise = null;
let muted = true;
let cameraOn = false;
let selectedMicId = '';
let selectedCamId = '';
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
const peerNames = new Map();
const peerMutes = new Map();
const peerVideoStates = new Map();
const peerVolumes = new Map();
const pendingCandidates = new Map();
const remoteAudio = new Map();
const remoteVideo = new Map();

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

async function togglePiP(videoEl) {
  if (!videoEl || !document.pictureInPictureEnabled) {
    roomError.textContent = 'Tarayıcın Resim İçinde Resim (PiP) modunu desteklemiyor.';
    return;
  }
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return;
    }

    const srcStream = videoEl.srcObject;
    if (!srcStream) {
      await videoEl.requestPictureInPicture();
      return;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const tempVideo = document.createElement('video');
    tempVideo.muted = true;
    tempVideo.playsInline = true;
    tempVideo.srcObject = srcStream;
    await tempVideo.play().catch(() => {});

    canvas.width = tempVideo.videoWidth || 640;
    canvas.height = tempVideo.videoHeight || 360;

    let rafId = null;
    const renderFrame = () => {
      if (!canvas.width || !canvas.height) {
        canvas.width = tempVideo.videoWidth || 640;
        canvas.height = tempVideo.videoHeight || 360;
      }
      ctx.save();
      // PiP penceresini yatay çevirmek istersen aktif bırak; normal kalsın dersen alttaki 2 satırı sil
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(tempVideo, 0, 0, canvas.width, canvas.height);
      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    const pipVideo = document.createElement('video');
    pipVideo.muted = true;
    pipVideo.playsInline = true;
    renderFrame();
    pipVideo.srcObject = canvas.captureStream(24);
    await pipVideo.play().catch(() => {});

    pipVideo.addEventListener('leavepictureinpicture', () => {
      if (rafId) cancelAnimationFrame(rafId);
      tempVideo.srcObject = null;
      pipVideo.srcObject = null;
    }, { once: true });

    await pipVideo.requestPictureInPicture();
  } catch {
    roomError.textContent = 'Pencere sabitlenemedi. Önce kameranın görüntüsü gelmeli.';
  }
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
          if (st && localStream) st.textContent = 'Mikrofon kapalı';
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
          if (st) st.textContent = 'Sohbette';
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
    const cams = devices.filter(d => d.kind === 'videoinput');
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

    if (cams.length && camSelect) {
      const currentCam = camSelect.value || selectedCamId;
      camSelect.innerHTML = '';
      cams.forEach((d, idx) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Kamera ${idx + 1}`;
        camSelect.append(opt);
      });
      if (currentCam && [...camSelect.options].some(o => o.value === currentCam)) {
        camSelect.value = currentCam;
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
  pendingCandidates.clear();
  for (const [id, audio] of remoteAudio.entries()) {
    stopVadMonitor(id);
    audio.pause();
    audio.srcObject = null;
    audio.remove();
  }
  remoteAudio.clear();
  remoteVideo.clear();
  peerVideoStates.clear();
  document.querySelectorAll('audio[id^="audio-"]').forEach(audio => audio.remove());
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
    send({ type: 'join', room: roomCode, name: currentDisplayName, muted, videoEnabled: cameraOn });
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
          const audioTransceiver = pc.getTransceivers().find(t => t.receiver.track?.kind === 'audio');
          if (audioTransceiver && audioTransceiver.sender) {
            await audioTransceiver.sender.replaceTrack(audioTrack).catch(() => {});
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

function updateSelfVideoUI(active) {
  const selfCard = document.querySelector('.self-card');
  const selfAvatar = selfCard?.querySelector('.self-avatar');
  if (!selfCard) return;

  if (active && localVideoStream) {
    selfVideoEl.srcObject = localVideoStream;
    selfVideoBox.classList.remove('hidden');
    selfAvatar?.classList.add('hidden');
    selfCard.classList.add('has-video');
    camButton.classList.remove('muted');
    camButton.innerHTML = '<span class="mic-symbol">📷</span><span>Kamerayı kapat</span>';
  } else {
    if (document.pictureInPictureElement === selfVideoEl) {
      document.exitPictureInPicture().catch(() => {});
    }
    selfVideoEl.srcObject = null;
    selfVideoBox.classList.add('hidden');
    selfAvatar?.classList.remove('hidden');
    selfCard.classList.remove('has-video');
    camButton.classList.add('muted');
    camButton.innerHTML = '<span class="mic-symbol">📷</span><span>Kamerayı aç</span>';
  }
}

async function toggleCamera(forceState = null) {
  const targetState = forceState !== null ? forceState : !cameraOn;

  if (!targetState) {
    cameraOn = false;
    if (localVideoStream) {
      localVideoStream.getTracks().forEach(t => t.stop());
      localVideoStream = null;
    }
    updateSelfVideoUI(false);

    for (const pc of peers.values()) {
      const videoTransceiver = pc.getTransceivers().find(t => t.receiver.track?.kind === 'video');
      if (videoTransceiver && videoTransceiver.sender) {
        await videoTransceiver.sender.replaceTrack(null).catch(() => {});
      }
    }
    send({ type: 'video-state', enabled: false });
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    roomError.textContent = 'Kamera erişimi için HTTPS bağlantısı gerekli.';
    return;
  }

  try {
    const videoConstraint = selectedCamId
      ? { deviceId: { exact: selectedCamId }, width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } }
      : { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };

    const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
    if (localVideoStream) {
      localVideoStream.getTracks().forEach(t => t.stop());
    }
    localVideoStream = stream;
    cameraOn = true;
    await refreshDevices();
    updateSelfVideoUI(true);

    const videoTrack = localVideoStream.getVideoTracks()[0];
    if (videoTrack) {
      for (const [peerId, pc] of peers.entries()) {
        const videoTransceiver = pc.getTransceivers().find(t => t.receiver.track?.kind === 'video');
        if (videoTransceiver && videoTransceiver.sender) {
          await videoTransceiver.sender.replaceTrack(videoTrack).catch(() => {});
        } else {
          pc.addTrack(videoTrack, localVideoStream);
        }
        await createAndSendOffer(peerId, pc);
      }
    }
    send({ type: 'video-state', enabled: true });
  } catch {
    cameraOn = false;
    updateSelfVideoUI(false);
    roomError.textContent = 'Kamera açılamadı. Tarayıcı kamera iznini kontrol et.';
  }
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
    if (st && st.textContent === 'Konuşuyor…') st.textContent = 'Sohbette';
  }
}

function applyPeerVideoUI(id, enabled) {
  peerVideoStates.set(id, Boolean(enabled));
  const card = document.querySelector(`[data-peer="${id}"]`);
  if (!card) return;
  const videoBox = card.querySelector('.video-box');
  const avatar = card.querySelector('.avatar');
  const videoEl = videoBox?.querySelector('video');
  const stream = remoteVideo.get(id);
  const track = stream?.getVideoTracks()[0];
  const hasLiveTrack = Boolean(track && track.readyState === 'live');

  if (enabled && hasLiveTrack) {
    if (videoEl && videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
      videoEl.play().catch(() => {});
    }
    videoBox?.classList.remove('hidden');
    avatar?.classList.add('hidden');
    card.classList.add('has-video');
  } else {
    if (videoEl && document.pictureInPictureElement === videoEl) {
      document.exitPictureInPicture().catch(() => {});
    }
    videoBox?.classList.add('hidden');
    avatar?.classList.remove('hidden');
    card.classList.remove('has-video');
  }
}

function updateAudioElementVolume(id) {
  const audio = remoteAudio.get(id);
  if (!audio) return;
  const pVol = peerVolumes.get(id) ?? 1;
  audio.volume = Math.max(0, Math.min(1, masterVolume * pVol));
}

function updateSelfColors() {
  const selfAvatar = document.querySelector('.self-avatar');
  if (!selfAvatar) return;
  const palette = colorForUser(myId || currentDisplayName, currentDisplayName);
  selfAvatar.style.background = palette.avatarBg;
}

function addPerson(id, providedName, isMuted = null) {
  const existing = document.querySelector(`[data-peer="${id}"]`);
  const name = nameFor(id, providedName);
  const palette = colorForUser(id, name);

  if (existing) {
    existing.querySelector('.person-name').textContent = name;
    const av = existing.querySelector('.avatar');
    av.childNodes[0].textContent = name[0].toLocaleUpperCase('tr-TR');
    av.style.background = palette.avatarBg;
    if (isMuted !== null) applyPeerMuteUI(id, isMuted);
    return;
  }

  const card = document.createElement('div');
  card.className = 'person-card';
  card.dataset.peer = id;
  if (isMuted ?? peerMutes.get(id)) card.classList.add('is-muted');

  const videoBox = document.createElement('div');
  videoBox.className = 'video-box hidden';
  const videoEl = document.createElement('video');
  videoEl.autoplay = true;
  videoEl.playsInline = true;
  videoEl.muted = true;
  const pipBtn = document.createElement('button');
  pipBtn.type = 'button';
  pipBtn.className = 'pip-btn';
  pipBtn.title = 'Filmin üstüne sabitle (Picture-in-Picture)';
  pipBtn.textContent = '📌';
  pipBtn.addEventListener('click', () => togglePiP(videoEl));
  videoBox.append(videoEl, pipBtn);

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
  state.textContent = 'Bağlanıyor…';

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

  card.append(videoBox, avatar, label, state, volWrap);
  people.append(card);
  updateCount();
}

function updateCount() {
  const n = people.querySelectorAll('.person-card').length;
  peopleCount.textContent = `${n} kişi`;
}

function makePeer(id, name, isMuted = null) {
  if (peers.has(id)) {
    addPerson(id, name, isMuted);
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

  if (localVideoStream && localVideoStream.getVideoTracks().length > 0) {
    for (const track of localVideoStream.getVideoTracks()) {
      pc.addTrack(track, localVideoStream);
    }
  } else {
    pc.addTransceiver('video', { direction: 'sendrecv' });
  }

  pc.onicecandidate = event => {
    if (event.candidate) {
      send({ type: 'ice', to: id, data: event.candidate });
    }
  };

  pc.ontrack = event => {
    if (event.track.kind === 'audio') {
      const stream = event.streams[0] || new MediaStream([event.track]);
      attachRemoteAudio(id, stream);
      startVadMonitor(id, stream, () => document.querySelector(`[data-peer="${id}"]`), false);
      const card = document.querySelector(`[data-peer="${id}"]`);
      if (card) card.querySelector('.person-state').textContent = 'Sohbette';
    } else if (event.track.kind === 'video') {
      const vStream = new MediaStream([event.track]);
      remoteVideo.set(id, vStream);
      const card = document.querySelector(`[data-peer="${id}"]`);
      const videoEl = card?.querySelector('.video-box video');
      if (videoEl) {
        videoEl.srcObject = vStream;
        videoEl.onloadedmetadata = () => {
          applyPeerVideoUI(id, peerVideoStates.get(id) ?? true);
        };
      }
      applyPeerVideoUI(id, peerVideoStates.get(id) ?? true);

      event.track.onmute = () => applyPeerVideoUI(id, false);
      event.track.onunmute = () => applyPeerVideoUI(id, peerVideoStates.get(id) ?? true);
      event.track.onended = () => applyPeerVideoUI(id, false);
    }
  };

  pc.onconnectionstatechange = () => {
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (pc.connectionState === 'connected') {
      if (card) card.querySelector('.person-state').textContent = 'Sohbette';
      setStatus('Oda açık · konuşabilir ve kameranı açabilirsin');
    } else if (pc.connectionState === 'failed') {
      if (card) card.querySelector('.person-state').textContent = 'Ağ engeli (TURN gerekli)';
      roomError.textContent = 'Farklı ağlar arasında doğrudan bağlantı kurulamadı. Sunucuya TURN ayarları eklenmeli.';
    } else if (pc.connectionState === 'disconnected') {
      if (card) card.querySelector('.person-state').textContent = 'Bağlantı zayıf…';
    }
  };

  peers.set(id, pc);
  addPerson(id, name, isMuted);
  return pc;
}

async function createAndSendOffer(id, pc) {
  try {
    if (pc.signalingState !== 'stable') return;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'offer', to: id, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Bağlantı başlatılamadı.';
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
      const peer = typeof entry === 'string' ? { id: entry, name: '', muted: true } : entry;
      if (!peer?.id) continue;
      peerVideoStates.set(peer.id, Boolean(peer.videoEnabled));
      const pc = makePeer(peer.id, peer.name, peer.muted);
      if (myId < peer.id) {
        await createAndSendOffer(peer.id, pc);
      }
    }
  } else if (msg.type === 'peer-joined') {
    playTone('join');
    peerVideoStates.set(msg.id, Boolean(msg.videoEnabled));
    const pc = makePeer(msg.id, msg.name, msg.muted);
    setStatus('Bir arkadaşın odaya katıldı…');
    if (myId && myId < msg.id) {
      await createAndSendOffer(msg.id, pc);
    }
  } else if (msg.type === 'offer') {
    const pc = makePeer(msg.from, peerNames.get(msg.from));
    const isPolite = myId > msg.from;
    try {
      if (pc.signalingState !== 'stable') {
        if (!isPolite) return;
        await pc.setLocalDescription({ type: 'rollback' });
      }
      await pc.setRemoteDescription(msg.data);
      await applyPendingCandidates(msg.from, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ type: 'answer', to: msg.from, data: pc.localDescription });
    } catch {
      roomError.textContent = 'Bağlantı kurulamadı.';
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
    playTone('leave');
    stopVadMonitor(msg.id);
    peers.get(msg.id)?.close();
    peers.delete(msg.id);
    peerNames.delete(msg.id);
    peerMutes.delete(msg.id);
    peerVideoStates.delete(msg.id);
    pendingCandidates.delete(msg.id);
    remoteVideo.delete(msg.id);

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
  } else if (msg.type === 'peer-mute') {
    applyPeerMuteUI(msg.id, msg.muted);
  } else if (msg.type === 'peer-video') {
    applyPeerVideoUI(msg.id, msg.enabled);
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
      state.textContent = muted ? 'Mikrofon kapalı' : 'Sohbette';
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

function leaveRoom() {
  manualLeave = true;
  clearTimeout(reconnectTimer);
  stopMicTest();
  stopVadMonitor('self');
  toggleCamera(false);

  send({ type: 'leave' });
  socket?.close();
  cleanupPeersOnly();
  peerNames.clear();
  peerMutes.clear();

  localStream?.getTracks().forEach(track => track.stop());
  localStream = null;
  myId = '';

  history.pushState({}, '', '/');
  roomView.classList.add('hidden');
  home.classList.remove('hidden');
  const selfCard = document.querySelector('.self-card');
  selfCard.classList.add('is-muted');
  selfCard.classList.remove('is-speaking');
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

micButton.addEventListener('click', async () => {
  getAudioContext();
  if (!localStream) {
    await requestMicrophone(selectedMicId);
    if (localStream) setMuted(false);
    return;
  }
  setMuted(!muted);
});

camButton.addEventListener('click', () => toggleCamera());
selfPipBtn.addEventListener('click', () => togglePiP(selfVideoEl));

retryMicButton.addEventListener('click', async () => {
  getAudioContext();
  await requestMicrophone(selectedMicId);
});

micSelect.addEventListener('change', async () => {
  selectedMicId = micSelect.value;
  await requestMicrophone(selectedMicId);
});

camSelect.addEventListener('change', async () => {
  selectedCamId = camSelect.value;
  if (cameraOn) await toggleCamera(true);
});

speakerSelect.addEventListener('change', () => {
  selectedSpeakerId = speakerSelect.value;
  for (const audio of remoteAudio.values()) {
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
  send({ type: 'chat', text });
  chatInput.value = '';
});

window.addEventListener('keydown', event => {
  if (roomView.classList.contains('hidden')) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (event.code === 'KeyM' || event.code === 'Space') {
    event.preventDefault();
    micButton.click();
  } else if (event.code === 'KeyV') {
    event.preventDefault();
    camButton.click();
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
