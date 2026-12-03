const home = document.querySelector('#home');
const roomView = document.querySelector('#room');
const homeError = document.querySelector('#home-error');
const roomError = document.querySelector('#room-error');
const codeInput = document.querySelector('#room-code');
const people = document.querySelector('#people');
const cameraGrid = document.querySelector('#camera-grid');
const screenButton = document.querySelector('#screen-toggle');
const deafenButton = document.querySelector('#deafen-toggle');
const hostBadge = document.querySelector('#host-badge');
const selfVolumeSlider = document.querySelector('#self-volume-slider');
const selfVolumeValue = document.querySelector('#self-volume-value');
const camButton = document.querySelector('#cam-toggle');
const micButton = document.querySelector('#mic-toggle');
const statusText = document.querySelector('#connection-status');
const roomLabel = document.querySelector('#room-label');
const serverInitials = document.querySelector('#server-initials');
const peopleCount = document.querySelector('#people-count');
const syncBadge = document.querySelector('#sync-badge');
const sidebarVoiceMembers = document.querySelector('#sidebar-voice-members');
const dockAvatar = document.querySelector('#dock-avatar');
const dockUsername = document.querySelector('#dock-username');
const dockSubstatus = document.querySelector('#dock-substatus');
const activeChannelTitle = document.querySelector('#active-channel-title');
const activeChannelTopic = document.querySelector('#active-channel-topic');
const nameInput = document.querySelector('#display-name');
const volumeSlider = document.querySelector('#volume-slider');
const volumeValue = document.querySelector('#volume-value');
const retryMicButton = document.querySelector('#retry-mic');
const micSelect = document.querySelector('#mic-select');
const camSelect = document.querySelector('#cam-select');
const speakerSelect = document.querySelector('#speaker-select');
const outputBlock = document.querySelector('#output-block');
const noiseSelect = document.querySelector('#noise-mode');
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

let rawMicStream = null;
let processedMicStream = null;
let localStream = null;
let camStream = null;
let camOn = false;
let camRequestPromise = null;

let screenStream = null;
let screenOn = false;
let screenRequestPromise = null;
let hostId = '';

const peerScreenOn = new Map();
const peerStatuses = new Map();
let currentMood = '';
let customServerName = '';
const remoteScreenStreams = new Map();
let micRequestPromise = null;
let muted = true;
let deafened = false;
let activeChannel = 'genel';
const channelMessages = {
  'genel': [],
  'dizi-sinema': [],
  'linkler': []
};
const CHANNEL_TOPICS = {
  'genel': 'Sohbet & bildirimler',
  'dizi-sinema': 'Birlikte izleme & sahne yorumları',
  'linkler': 'Paylaşılan bağlantılar & klipler'
};
let selectedMicId = '';
let selectedCamId = '';
let selectedSpeakerId = '';

let audioCtx = null;
let noiseChain = null;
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
let noiseMode = ['aggressive', 'balanced', 'off'].includes(safeStorageGet('sesOdasiNoise'))
  ? safeStorageGet('sesOdasiNoise')
  : 'aggressive';

const peers = new Map();
const peerNames = new Map();
const peerMutes = new Map();
const peerCamOn = new Map();
const peerVolumes = new Map();
const pendingCandidates = new Map();
const remoteAudio = new Map();
const remoteVideoStreams = new Map();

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

function teardownNoiseChain() {
  if (!noiseChain) return;
  clearInterval(noiseChain.gateTimer);
  try { noiseChain.source.disconnect(); } catch {}
  try { noiseChain.highpass.disconnect(); } catch {}
  try { noiseChain.clickCut.disconnect(); } catch {}
  try { noiseChain.lowpass.disconnect(); } catch {}
  try { noiseChain.compressor.disconnect(); } catch {}
  try { noiseChain.gateGain.disconnect(); } catch {}
  try { noiseChain.analyser.disconnect(); } catch {}
  try { noiseChain.destination.disconnect(); } catch {}
  noiseChain = null;
}

function buildNoiseSuppressedStream(inputStream, mode) {
  teardownNoiseChain();
  if (!inputStream || !inputStream.getAudioTracks().length) return inputStream;
  if (mode === 'off') return inputStream;

  const ctx = getAudioContext();
  if (!ctx || typeof ctx.createBiquadFilter !== 'function' || typeof ctx.createMediaStreamDestination !== 'function') {
    return inputStream;
  }

  try {
    const source = ctx.createMediaStreamSource(inputStream);

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = mode === 'aggressive' ? 125 : 95;
    highpass.Q.value = 0.8;

    const clickCut = ctx.createBiquadFilter();
    clickCut.type = 'peaking';
    clickCut.frequency.value = 4600;
    clickCut.Q.value = 1.6;
    clickCut.gain.value = mode === 'aggressive' ? -9 : -5;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = mode === 'aggressive' ? 6800 : 8800;
    lowpass.Q.value = 0.7;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = mode === 'aggressive' ? -24 : -18;
    compressor.knee.value = 18;
    compressor.ratio.value = mode === 'aggressive' ? 6 : 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.14;

    const gateGain = ctx.createGain();
    gateGain.gain.value = 1;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.45;

    const destination = ctx.createMediaStreamDestination();

    source.connect(highpass);
    highpass.connect(clickCut);
    clickCut.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(gateGain);
    gateGain.connect(analyser);
    gateGain.connect(destination);

    const timeData = new Uint8Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    let currentGain = 1;
    let holdCounter = 0;
    let voiceFrames = 0;

    const floorRms = mode === 'aggressive' ? 0.032 : 0.018;
    const minGain = mode === 'aggressive' ? 0.01 : 0.08;
    const holdTicks = mode === 'aggressive' ? 8 : 11;

    const gateTimer = setInterval(() => {
      if (muted || !ctx || ctx.state !== 'running') {
        gateGain.gain.setTargetAtTime(1, ctx.currentTime, 0.02);
        voiceFrames = 0;
        holdCounter = 0;
        return;
      }

      analyser.getByteTimeDomainData(timeData);
      analyser.getByteFrequencyData(freqData);

      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) {
        const norm = (timeData[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / timeData.length);

      const startBin = 4;
      const endBin = Math.min(freqData.length - 1, 64);
      let bandSum = 0;
      for (let i = startBin; i <= endBin; i++) bandSum += freqData[i];
      const bandAvg = bandSum / Math.max(1, endBin - startBin + 1);

      const looksLikeSpeech = rms > floorRms && bandAvg > (mode === 'aggressive' ? 18 : 12);
      if (looksLikeSpeech) {
        voiceFrames++;
      } else {
        voiceFrames = Math.max(0, voiceFrames - 1);
      }

      const requiredFrames = mode === 'aggressive' ? 2 : 1;
      if (voiceFrames >= requiredFrames) {
        holdCounter = holdTicks;
        currentGain = 1;
      } else if (holdCounter > 0) {
        holdCounter--;
        currentGain = 1;
      } else {
        currentGain = minGain;
      }

      gateGain.gain.setTargetAtTime(currentGain, ctx.currentTime, 0.025);
    }, 25);

    noiseChain = {
      source,
      highpass,
      clickCut,
      lowpass,
      compressor,
      gateGain,
      analyser,
      destination,
      gateTimer
    };

    const outStream = destination.stream;
    const origTrack = inputStream.getAudioTracks()[0];
    const procTrack = outStream.getAudioTracks()[0];
    if (origTrack && procTrack) {
      procTrack.enabled = origTrack.enabled;
    }
    return outStream;
  } catch {
    return inputStream;
  }
}

async function applyNoiseModeToActiveMic() {
  safeStorageSet('sesOdasiNoise', noiseMode);
  if (!rawMicStream) return;

  const nextStream = buildNoiseSuppressedStream(rawMicStream, noiseMode);
  processedMicStream = nextStream === rawMicStream ? null : nextStream;
  localStream = nextStream;

  const audioTrack = localStream.getAudioTracks()[0];
  if (audioTrack) {
    audioTrack.enabled = !muted;
    for (const pc of peers.values()) {
      const sender = pc.getSenders().find(s => s.track?.kind === 'audio' || (!s.track && s.dtmf));
      if (sender) {
        try { await sender.replaceTrack(audioTrack); } catch {}
      }
    }
  }

  if (isTestingMic && loopbackAudio) {
    loopbackAudio.srcObject = localStream;
    loopbackAudio.play().catch(() => {});
  }

  startVadMonitor('self', localStream, () => document.querySelector('.self-card'), true);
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
          if (st && localStream) st.textContent = camOn ? 'Kamera açık' : 'Mikrofon kapalı';
        }
        return;
      }

      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length;

      const threshold = isSelf && noiseMode === 'aggressive' ? 22 : 16;
      if (avg > threshold) {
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
          if (st) st.textContent = isSelf ? (camOn ? 'Kamera açık' : 'Sohbette') : (peerCamOn.get(key) ? 'Kamera açık' : 'Sohbette');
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

function updateCameraGridVisibility() {
  if (!cameraGrid) return;
  const hasTiles = cameraGrid.querySelectorAll('.cam-tile').length > 0;
  cameraGrid.classList.toggle('hidden', !hasTiles);
}

function createMirroredPipStream(sourceVideo) {
  const canvas = document.createElement('canvas');
  const w = sourceVideo.videoWidth || 640;
  const h = sourceVideo.videoHeight || 360;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const helperVideo = document.createElement('video');
  helperVideo.muted = true;
  helperVideo.playsInline = true;
  helperVideo.autoplay = true;
  helperVideo.srcObject = sourceVideo.srcObject;
  helperVideo.play().catch(() => {});

  let stopped = false;
  let rafId = 0;

  const drawFrame = () => {
    if (stopped) return;
    if (helperVideo.readyState >= 2 && ctx) {
      const cw = helperVideo.videoWidth || w;
      const ch = helperVideo.videoHeight || h;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      ctx.save();
      ctx.translate(cw, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(helperVideo, 0, 0, cw, ch);
      ctx.restore();
    }
    rafId = requestAnimationFrame(drawFrame);
  };

  rafId = requestAnimationFrame(drawFrame);
  const stream = canvas.captureStream(24);

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    stream.getTracks().forEach(t => t.stop());
    helperVideo.pause();
    helperVideo.srcObject = null;
  };

  return { stream, cleanup };
}

let activePipCleanup = null;

function cleanupActivePip() {
  if (typeof activePipCleanup === 'function') {
    const fn = activePipCleanup;
    activePipCleanup = null;
    fn();
  }
}

document.addEventListener('leavepictureinpicture', () => {
  cleanupActivePip();
});

function renderCamTile(key, labelText, stream, isSelf = false, isScreen = false) {
  if (!cameraGrid) return;
  removeCamTile(key);
  if (!stream || !stream.getVideoTracks().length) {
    updateCameraGridVisibility();
    return;
  }

  const tile = document.createElement('div');
  tile.className = `cam-tile${isSelf ? ' self-cam' : ''}${isScreen ? ' screen-tile' : ''}`;
  tile.dataset.camKey = key;

  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.srcObject = stream;

  const tag = document.createElement('span');
  tag.className = 'cam-tag';
  tag.textContent = `${isScreen ? '🖥️' : '📷'} ${labelText}`;

  const pipBtn = document.createElement('button');
  pipBtn.type = 'button';
  pipBtn.className = 'cam-pip-btn';
  pipBtn.textContent = 'PiP';
  pipBtn.title = 'Dizi izlerken pencere üstünde tut';
  pipBtn.addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        cleanupActivePip();
        return;
      }
      if (!document.pictureInPictureEnabled) return;

      if (isSelf && !isScreen) {
        cleanupActivePip();
        const { stream: mirroredStream, cleanup } = createMirroredPipStream(video);
        const pipVideo = document.createElement('video');
        pipVideo.muted = true;
        pipVideo.playsInline = true;
        pipVideo.autoplay = true;
        pipVideo.srcObject = mirroredStream;
        await pipVideo.play();
        await pipVideo.requestPictureInPicture();
        activePipCleanup = () => {
          cleanup();
          pipVideo.pause();
          pipVideo.srcObject = null;
        };
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch {
      cleanupActivePip();
    }
  });

  tile.append(video, tag, pipBtn);
  cameraGrid.append(tile);
  updateCameraGridVisibility();
  video.play().catch(() => {});
}

function removeCamTile(key) {
  if (!cameraGrid) return;
  const existing = cameraGrid.querySelector(`[data-cam-key="${key}"]`);
  if (existing) {
    const vid = existing.querySelector('video');
    if (vid) {
      vid.pause();
      vid.srcObject = null;
    }
    existing.remove();
  }
  updateCameraGridVisibility();
}

function syncCamButtonUI() {
  if (!camButton) return;
  camButton.classList.toggle('active', camOn);
  camButton.classList.toggle('off', !camOn);
  camButton.textContent = '📷';
  camButton.title = camOn ? 'Kamerayı kapat' : 'Kamerayı aç';
  syncDockProfile();

  const selfCard = document.querySelector('.self-card');
  if (selfCard) {
    selfCard.classList.toggle('has-cam', camOn);
    const st = selfCard.querySelector('.person-state');
    if (st && !selfCard.classList.contains('is-speaking') && localStream) {
      st.textContent = camOn ? 'Kamera açık' : (muted ? 'Mikrofon kapalı' : 'Sohbette');
    }
  }
}


function isHost() {
  return Boolean(myId && hostId && myId === hostId);
}

function updateHostUI() {
  const amHost = isHost();
  if (hostBadge) {
    hostBadge.classList.toggle('hidden', !amHost);
  }
  const serverNameForm = document.querySelector('#server-name-form');
  if (serverNameForm) {
    serverNameForm.classList.toggle('hidden', !amHost);
  }
  document.querySelectorAll('.person-card[data-peer]').forEach(card => {
    const peerId = card.dataset.peer;
    let actions = card.querySelector('.host-actions');
    if (amHost && peerId) {
      if (!actions) {
        actions = document.createElement('div');
        actions.className = 'host-actions';

        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'host-btn';
        muteBtn.textContent = 'Sustur';
        muteBtn.title = 'Kullanıcının mikrofonunu kapat';
        muteBtn.addEventListener('click', () => {
          send({ type: 'host-mute-peer', targetId: peerId });
        });

        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'host-btn kick-btn';
        kickBtn.textContent = 'At';
        kickBtn.title = 'Kullanıcıyı odadan çıkar';
        kickBtn.addEventListener('click', () => {
          send({ type: 'host-kick-peer', targetId: peerId });
        });

        actions.append(muteBtn, kickBtn);
        card.append(actions);
      }
    } else if (actions) {
      actions.remove();
    }
  });
}

function getScreenTransceiver(pc) {
  return pc.getTransceivers().find(
    t => t.__role === 'screen' || (t.sender && t.sender.__role === 'screen')
  ) || null;
}

function syncScreenButtonUI() {
  if (!screenButton) return;
  screenButton.classList.toggle('active', screenOn);
  screenButton.classList.toggle('off', !screenOn);
  screenButton.textContent = '🖥️';
  screenButton.title = screenOn ? 'Ekran paylaşımını durdur' : 'Ekran paylaş';
  syncDockProfile();

  const selfCard = document.querySelector('.self-card');
  if (selfCard) {
    selfCard.classList.toggle('has-screen', screenOn);
  }
}

async function enableScreenShare() {
  if (screenRequestPromise) return screenRequestPromise;
  if (!navigator.mediaDevices?.getDisplayMedia) {
    roomError.textContent = 'Tarayıcınız ekran paylaşımını desteklemiyor.';
    return false;
  }

  screenRequestPromise = (async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 30 } },
        audio: true
      });

      if (screenStream) {
        screenStream.getTracks().forEach(t => t.stop());
      }
      screenStream = stream;
      screenOn = true;
      if (!roomJoinFailed) roomError.textContent = '';

      renderCamTile('self-screen', `${currentDisplayName} (Ekran)`, screenStream, true, true);
      syncScreenButtonUI();
      send({ type: 'screen-state', screenOn: true });

      const vTrack = screenStream.getVideoTracks()[0];
      if (vTrack) {
        vTrack.addEventListener('ended', () => {
          disableScreenShare(true);
        }, { once: true });

        for (const [peerId, pc] of peers.entries()) {
          let sTransceiver = getScreenTransceiver(pc);
          if (sTransceiver) {
            await sTransceiver.sender.replaceTrack(vTrack);
            sTransceiver.direction = 'sendrecv';
          } else {
            sTransceiver = pc.addTransceiver(vTrack, {
              streams: [screenStream],
              direction: 'sendrecv'
            });
            sTransceiver.__role = 'screen';
          }
          await negotiatePeer(peerId, pc);
        }
      }
      return true;
    } catch (err) {
      if (!roomJoinFailed && err?.name !== 'NotAllowedError') {
        roomError.textContent = 'Ekran paylaşımı başlatılamadı.';
      }
      return false;
    } finally {
      screenRequestPromise = null;
    }
  })();

  return screenRequestPromise;
}

async function disableScreenShare(notifyPeers = true) {
  const hadScreen = screenOn || Boolean(screenStream);
  screenOn = false;
  if (screenStream) {
    screenStream.getTracks().forEach(t => t.stop());
    screenStream = null;
  }
  removeCamTile('self-screen');
  syncScreenButtonUI();

  for (const [peerId, pc] of peers.entries()) {
    const sTransceiver = getScreenTransceiver(pc);
    if (sTransceiver) {
      try {
        await sTransceiver.sender.replaceTrack(null);
        sTransceiver.direction = 'recvonly';
      } catch {}
    }
    if (hadScreen && notifyPeers) {
      await negotiatePeer(peerId, pc);
    }
  }

  if (hadScreen && notifyPeers) {
    send({ type: 'screen-state', screenOn: false });
  }
}

function applyPeerScreenUI(id, hasScreen) {
  const active = Boolean(hasScreen);
  peerScreenOn.set(id, active);
  const card = document.querySelector(`[data-peer="${id}"]`);
  if (card) {
    card.classList.toggle('has-screen', active);
  }
  if (!active) {
    removeCamTile(`${id}-screen`);
    remoteScreenStreams.delete(id);
  } else {
    const existingStream = remoteScreenStreams.get(id);
    if (existingStream && existingStream.getVideoTracks().some(t => t.readyState === 'live')) {
      renderCamTile(`${id}-screen`, `${nameFor(id, peerNames.get(id))} (Ekran)`, existingStream, false, true);
    } else {
      send({ type: 'request-video', to: id });
    }
  }
}

function getVideoTransceiver(pc) {
  return pc.getTransceivers().find(t => t.receiver?.track?.kind === 'video') || null;
}

async function negotiatePeer(peerId, pc) {
  if (!pc || pc.signalingState === 'closed') return;
  if (pc.signalingState !== 'stable') {
    pc.__needsRenegotiate = true;
    return;
  }
  pc.__needsRenegotiate = false;
  await createAndSendOffer(peerId, pc);
}

async function enableCamera(deviceId = '') {
  if (camRequestPromise) return camRequestPromise;
  if (!navigator.mediaDevices?.getUserMedia) {
    roomError.textContent = 'Kamera erişimi için HTTPS bağlantısı veya desteklenen tarayıcı gerekli.';
    return false;
  }

  camRequestPromise = (async () => {
    try {
      const constraints = {
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } }
          : { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } },
        audio: false
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (camStream) {
        camStream.getTracks().forEach(t => t.stop());
      }
      camStream = stream;
      camOn = true;
      if (!roomJoinFailed) roomError.textContent = '';

      await refreshDevices();
      renderCamTile('self', `${currentDisplayName} (Sen)`, camStream, true);
      syncCamButtonUI();
      send({ type: 'cam-state', camOn: true });

      const vTrack = camStream.getVideoTracks()[0];
      if (vTrack) {
        vTrack.addEventListener('ended', () => {
          disableCamera(true);
        }, { once: true });

        for (const [peerId, pc] of peers.entries()) {
          const vTransceiver = getVideoTransceiver(pc);
          if (vTransceiver) {
            await vTransceiver.sender.replaceTrack(vTrack);
            vTransceiver.direction = 'sendrecv';
          } else {
            pc.addTrack(vTrack, camStream);
          }
          await negotiatePeer(peerId, pc);
        }
      }
      return true;
    } catch (err) {
      if (!roomJoinFailed) {
        roomError.textContent = err?.name === 'NotAllowedError'
          ? 'Kamera izni verilmedi. Tarayıcı adres çubuğundan kamera iznini açabilirsin.'
          : 'Kamera açılamadı. Başka bir uygulama kamerayı kullanıyor olabilir.';
      }
      return false;
    } finally {
      camRequestPromise = null;
    }
  })();

  return camRequestPromise;
}

async function disableCamera(notifyPeers = true) {
  const hadCam = camOn || Boolean(camStream);
  camOn = false;
  cleanupActivePip();
  if (camStream) {
    camStream.getTracks().forEach(t => t.stop());
    camStream = null;
  }
  removeCamTile('self');
  syncCamButtonUI();

  for (const [peerId, pc] of peers.entries()) {
    const vTransceiver = getVideoTransceiver(pc);
    if (vTransceiver) {
      try {
        await vTransceiver.sender.replaceTrack(null);
        vTransceiver.direction = 'recvonly';
      } catch {}
    }
    if (hadCam && notifyPeers) {
      await negotiatePeer(peerId, pc);
    }
  }

  if (hadCam && notifyPeers) {
    send({ type: 'cam-state', camOn: false });
  }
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
  roomLabel.textContent = `Alan · ${roomCode.toUpperCase()}`;
  if (serverInitials) serverInitials.textContent = roomCode.slice(0, 2).toUpperCase();
  channelMessages['genel'] = [];
  channelMessages['dizi-sinema'] = [];
  channelMessages['linkler'] = [];
  switchChannel('genel');
  syncDockProfile();
  syncBadge.classList.add('hidden');
  roomError.textContent = '';
  chatMessages.innerHTML = '';
  if (cameraGrid) {
    cameraGrid.innerHTML = '';
    updateCameraGridVisibility();
  }
  nameInput.value = currentDisplayName;
  if (noiseSelect) noiseSelect.value = noiseMode;
  syncCamButtonUI();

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
  remoteVideoStreams.clear();
  for (const [id, audio] of remoteAudio.entries()) {
    stopVadMonitor(id);
    audio.pause();
    audio.srcObject = null;
    audio.remove();
  }
  remoteAudio.clear();
  if (cameraGrid) {
    cameraGrid.querySelectorAll('.cam-tile:not(.self-cam)').forEach(t => t.remove());
    updateCameraGridVisibility();
  }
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
    send({ type: 'join', room: roomCode, name: currentDisplayName, muted, camOn });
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
  if (rawMicStream && !deviceId) return localStream || rawMicStream;
  if (micRequestPromise) return micRequestPromise;

  if (!navigator.mediaDevices?.getUserMedia) {
    roomError.textContent = 'Mikrofon erişimi için HTTPS bağlantısı gerekli.';
    document.querySelector('.self-card .person-state').textContent = 'HTTPS gerekli';
    retryMicButton.classList.remove('hidden');
    return null;
  }

  document.querySelector('.self-card .person-state').textContent = 'Mikrofon izni bekleniyor…';

  const audioConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  };
  if (deviceId) {
    audioConstraints.deviceId = { exact: deviceId };
  }

  micRequestPromise = navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false })
    .then(async stream => {
      if (rawMicStream) {
        rawMicStream.getTracks().forEach(t => t.stop());
      }
      rawMicStream = stream;
      const outStream = buildNoiseSuppressedStream(rawMicStream, noiseMode);
      processedMicStream = outStream === rawMicStream ? null : outStream;
      localStream = outStream;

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
          const sender = pc.getSenders().find(s => s.track?.kind === 'audio' || (!s.track && s.dtmf));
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
      return localStream;
    })
    .catch(error => {
      document.querySelector('.self-card .person-state').textContent = camOn ? 'Kamera açık' : 'Sadece dinleme modu';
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
      st.textContent = peerCamOn.get(id) ? 'Kamera açık' : 'Sohbette';
    }
  }
  renderSidebarVoiceMembers();
}

function applyPeerCamUI(id, hasCam) {
  const active = Boolean(hasCam);
  peerCamOn.set(id, active);
  const card = document.querySelector(`[data-peer="${id}"]`);
  if (card) {
    card.classList.toggle('has-cam', active);
    const st = card.querySelector('.person-state');
    if (st && !card.classList.contains('is-speaking') && st.textContent !== 'Bağlanıyor…') {
      st.textContent = active ? 'Kamera açık' : 'Sohbette';
    }
  }
  if (!active) {
    removeCamTile(id);
    remoteVideoStreams.delete(id);
  } else {
    const existingStream = remoteVideoStreams.get(id);
    if (existingStream && existingStream.getVideoTracks().some(t => t.readyState === 'live')) {
      renderCamTile(id, nameFor(id, peerNames.get(id)), existingStream, false);
    }
  }
}

function updateAudioElementVolume(id) {
  const audio = remoteAudio.get(id);
  if (!audio) return;
  if (deafened) {
    audio.volume = 0;
    return;
  }
  const pVol = peerVolumes.get(id) ?? 1;
  audio.volume = Math.max(0, Math.min(1, masterVolume * pVol));
}

function renderSidebarVoiceMembers() {
  if (!sidebarVoiceMembers) return;
  sidebarVoiceMembers.innerHTML = '';

  const addRow = (id, name, isMutedFlag, isCamFlag, isScreenFlag, isSelfRow = false) => {
    const row = document.createElement('div');
    row.className = 'sv-member';
    row.dataset.svPeer = id;

    const palette = colorForUser(isSelfRow ? (myId || name) : id, name);
    const dot = document.createElement('span');
    dot.className = 'sv-dot';
    dot.style.background = palette.avatarBg;
    dot.textContent = (name || 'M')[0].toLocaleUpperCase('tr-TR');

    const label = document.createElement('span');
    label.className = 'sv-name';
    label.textContent = isSelfRow ? `${name} (Sen)` : name;

    const icons = document.createElement('span');
    icons.className = 'sv-icons';
    if (isMutedFlag) icons.textContent += '🔇';
    if (isCamFlag) icons.textContent += '📷';
    if (isScreenFlag) icons.textContent += '🖥️';

    row.append(dot, label, icons);
    sidebarVoiceMembers.append(row);
  };

  addRow('self', currentDisplayName, muted, camOn, screenOn, true);
  for (const id of peers.keys()) {
    addRow(
      id,
      nameFor(id, peerNames.get(id)),
      Boolean(peerMutes.get(id)),
      Boolean(peerCamOn.get(id)),
      Boolean(peerScreenOn.get(id)),
      false
    );
  }
}

function syncDockProfile() {
  if (dockUsername) dockUsername.textContent = currentDisplayName;
  if (dockAvatar) {
    dockAvatar.textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
    const palette = colorForUser(myId || currentDisplayName, currentDisplayName);
    dockAvatar.style.background = palette.avatarBg;
  }
  if (dockSubstatus) {
    if (deafened) dockSubstatus.textContent = 'Sağırlaştırıldı';
    else if (screenOn) dockSubstatus.textContent = 'Ekran paylaşılıyor';
    else if (camOn) dockSubstatus.textContent = 'Kamera açık';
    else if (muted) dockSubstatus.textContent = 'Mikrofon kapalı';
    else dockSubstatus.textContent = 'Seste aktif';
  }
  renderSidebarVoiceMembers();
}

function updateSelfColors() {
  const selfAvatar = document.querySelector('.self-avatar');
  if (!selfAvatar) return;
  const palette = colorForUser(myId || currentDisplayName, currentDisplayName);
  selfAvatar.style.background = palette.avatarBg;
}

function addPerson(id, providedName, isMuted = null, hasCam = null) {
  const existing = document.querySelector(`[data-peer="${id}"]`);
  const name = nameFor(id, providedName);
  const palette = colorForUser(id, name);

  if (existing) {
    existing.querySelector('.person-name').textContent = name;
    const av = existing.querySelector('.avatar');
    av.childNodes[0].textContent = name[0].toLocaleUpperCase('tr-TR');
    av.style.background = palette.avatarBg;
    if (isMuted !== null) applyPeerMuteUI(id, isMuted);
    if (hasCam !== null) applyPeerCamUI(id, hasCam);
    return;
  }

  const card = document.createElement('div');
  card.className = 'person-card';
  card.dataset.peer = id;
  if (isMuted ?? peerMutes.get(id)) card.classList.add('is-muted');
  if (hasCam ?? peerCamOn.get(id)) card.classList.add('has-cam');

  const topBadges = document.createElement('div');
  topBadges.className = 'card-top-badges';

  const rolePill = document.createElement('span');
  rolePill.className = 'card-role-pill';
  rolePill.textContent = id === hostId ? '👑 Kurucu' : 'Üye';

  const moodPill = document.createElement('span');
  moodPill.className = 'card-mood-pill';
  const initialMood = peerStatuses.get(id) || '🟢 Müsait';
  peerStatuses.set(id, initialMood);
  moodPill.textContent = initialMood;

  topBadges.append(rolePill, moodPill);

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

  card.append(topBadges, avatar, label, state, volWrap);
  people.append(card);
  updateHostUI();
  updateCount();
}

function updateCount() {
  const n = people.querySelectorAll('.person-card').length;
  peopleCount.textContent = `${n}/8`;
  renderSidebarVoiceMembers();
}

function makePeer(id, name, isMuted = null, hasCam = null) {
  if (peers.has(id)) {
    addPerson(id, name, isMuted, hasCam);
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

  if (camOn && camStream && camStream.getVideoTracks().length > 0) {
    for (const vTrack of camStream.getVideoTracks()) {
      pc.addTrack(vTrack, camStream);
    }
  } else {
    pc.addTransceiver('video', { direction: 'recvonly' });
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
      if (card && !card.classList.contains('is-speaking')) {
        card.querySelector('.person-state').textContent = peerCamOn.get(id) ? 'Kamera açık' : 'Sohbette';
      }
    } else if (event.track.kind === 'video') {
      const vStream = event.streams[0] || new MediaStream([event.track]);
      remoteVideoStreams.set(id, vStream);
      peerCamOn.set(id, true);
      const card = document.querySelector(`[data-peer="${id}"]`);
      if (card) card.classList.add('has-cam');
      renderCamTile(id, nameFor(id, peerNames.get(id)), vStream, false);

      event.track.addEventListener('mute', () => {
        if (!peerCamOn.get(id)) removeCamTile(id);
      });
      event.track.addEventListener('ended', () => {
        removeCamTile(id);
      });
    }
  };

  pc.onconnectionstatechange = () => {
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (pc.connectionState === 'connected') {
      if (card && !card.classList.contains('is-speaking')) {
        card.querySelector('.person-state').textContent = peerCamOn.get(id) ? 'Kamera açık' : 'Sohbette';
      }
      setStatus('Oda açık · arkadaşlarınla konuşabilirsin');
    } else if (pc.connectionState === 'failed') {
      if (card) card.querySelector('.person-state').textContent = 'Ağ engeli (TURN gerekli)';
      roomError.textContent = 'Farklı ağlar arasında doğrudan bağlantı kurulamadı. Sunucuya TURN ayarları eklenmeli.';
    } else if (pc.connectionState === 'disconnected') {
      if (card) card.querySelector('.person-state').textContent = 'Bağlantı zayıf…';
    }
  };

  pc.__needsRenegotiate = false;
  pc.onsignalingstatechange = async () => {
    if (pc.signalingState === 'stable' && pc.__needsRenegotiate) {
      pc.__needsRenegotiate = false;
      await createAndSendOffer(id, pc);
    }
  };

  peers.set(id, pc);
  addPerson(id, name, isMuted, hasCam);
  return pc;
}

async function createAndSendOffer(id, pc) {
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'offer', to: id, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Ses/görüntü bağlantısı başlatılamadı.';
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
  const clampedPct = Math.max(0, Math.min(100, Number(value) || 0));
  masterVolume = clampedPct / 100;
  volumeValue.textContent = `${Math.round(masterVolume * 100)}%`;
  if (volumeSlider && String(volumeSlider.value) !== String(Math.round(clampedPct))) {
    volumeSlider.value = String(Math.round(clampedPct));
  }
  if (selfVolumeSlider && String(selfVolumeSlider.value) !== String(Math.round(clampedPct))) {
    selfVolumeSlider.value = String(Math.round(clampedPct));
  }
  if (selfVolumeValue) {
    selfVolumeValue.textContent = `${Math.round(masterVolume * 100)}%`;
  }
  safeStorageSet('sesOdasiVolume', String(masterVolume));
  for (const id of remoteAudio.keys()) updateAudioElementVolume(id);
}

function renderChatItemToDom(item) {
  if (item.kind === 'sync') {
    const line = document.createElement('div');
    line.className = 'chat-line system-sync';
    line.textContent = item.text;
    chatMessages.append(line);
    return;
  }

  const line = document.createElement('div');
  line.className = 'chat-line';

  const palette = colorForUser(item.senderId, item.name);
  const author = document.createElement('span');
  author.className = 'chat-author';
  author.style.color = palette.text;
  author.textContent = item.name;
  line.append(author);

  const textWrap = document.createElement('span');
  textWrap.className = 'chat-text';

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = item.text.split(urlRegex);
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
}

function switchChannel(ch) {
  const target = channelMessages[ch] ? ch : 'genel';
  activeChannel = target;
  document.querySelectorAll('.channel-item[data-channel]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.channel === target);
  });
  if (activeChannelTitle) activeChannelTitle.textContent = target;
  if (activeChannelTopic) activeChannelTopic.textContent = CHANNEL_TOPICS[target] || '';
  if (chatInput) chatInput.placeholder = `#${target} kanalına mesaj gönder…`;

  chatMessages.innerHTML = '';
  for (const item of channelMessages[target]) {
    renderChatItemToDom(item);
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function appendChatMessage(senderId, name, text, channel = 'genel') {
  const ch = channelMessages[channel] ? channel : 'genel';
  const item = { kind: 'msg', senderId, name, text };
  channelMessages[ch].push(item);
  if (channelMessages[ch].length > 80) channelMessages[ch].shift();

  if (ch === activeChannel) {
    renderChatItemToDom(item);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
}

function appendSystemSyncLog(msg) {
  if (msg.silent) return;
  syncBadge.classList.remove('hidden');
  const actionLabel = msg.action === 'play'
    ? 'videoyu başlattı'
    : msg.action === 'pause'
      ? 'videoyu duraklattı'
      : 'videoyu sardı';
  const lineText = `🎬 ${cleanDisplayName(msg.name)} ${actionLabel} (${formatTimestamp(msg.currentTime)})`;
  const item = { kind: 'sync', text: lineText };
  channelMessages['dizi-sinema'].push(item);
  if (activeChannel === 'dizi-sinema' || activeChannel === 'genel') {
    renderChatItemToDom(item);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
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
    hostId = msg.hostId || '';
    if (Array.isArray(msg.peers)) {
      for (const p of msg.peers) {
        if (p?.id && p?.statusText) peerStatuses.set(p.id, String(p.statusText));
      }
    }
    if (msg.serverName) {
      customServerName = msg.serverName;
      roomLabel.textContent = customServerName;
      const snInput = document.querySelector('#server-name-input');
      if (snInput) snInput.value = customServerName;
    }
    updateHostUI();
    updateSelfColors();
    syncDockProfile();
    if (Array.isArray(msg.history)) {
      for (const h of msg.history) {
        appendChatMessage(h.id, cleanDisplayName(h.name), String(h.text || ''), h.channel || 'genel');
      }
    }
    setStatus(msg.peers.length ? 'Arkadaşların bağlanıyor…' : 'Oda hazır · bağlantıyı arkadaşlarına gönder');

    for (const entry of msg.peers) {
      const peer = typeof entry === 'string' ? { id: entry, name: '', muted: true, camOn: false } : entry;
      if (!peer?.id) continue;
      const pc = makePeer(peer.id, peer.name, peer.muted, peer.camOn);
      if (myId < peer.id) {
        await createAndSendOffer(peer.id, pc);
      }
    }
  } else if (msg.type === 'peer-joined') {
    if (msg.statusText) peerStatuses.set(msg.id, String(msg.statusText));
    playTone('join');
    const pc = makePeer(msg.id, msg.name, msg.muted, msg.camOn);
    setStatus('Bir arkadaşın odaya katıldı…');
    if (myId && myId < msg.id) {
      await createAndSendOffer(msg.id, pc);
    }
  } else if (msg.type === 'offer') {
    const pc = makePeer(msg.from, peerNames.get(msg.from));
    try {
      const offerCollision = pc.signalingState !== 'stable';
      const isPolite = Boolean(myId && msg.from && myId > msg.from);
      if (offerCollision && !isPolite) {
        return;
      }
      if (offerCollision && isPolite) {
        await Promise.all([
          pc.setLocalDescription({ type: 'rollback' }),
          pc.setRemoteDescription(msg.data)
        ]);
      } else {
        await pc.setRemoteDescription(msg.data);
      }
      await applyPendingCandidates(msg.from, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ type: 'answer', to: msg.from, data: pc.localDescription });
    } catch {
      roomError.textContent = 'Ses/görüntü bağlantısı kurulamadı.';
    }
  } else if (msg.type === 'answer') {
    const pc = peers.get(msg.from);
    if (pc && pc.signalingState === 'have-local-offer') {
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
    removeCamTile(msg.id);
    remoteVideoStreams.delete(msg.id);
    peers.get(msg.id)?.close();
    peers.delete(msg.id);
    peerNames.delete(msg.id);
    peerMutes.delete(msg.id);
    peerCamOn.delete(msg.id);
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
    const camTag = cameraGrid?.querySelector(`[data-cam-key="${msg.id}"] .cam-tag`);
    if (camTag) camTag.textContent = `📷 ${cleanDisplayName(msg.name)}`;
  } else if (msg.type === 'peer-mute') {
    applyPeerMuteUI(msg.id, msg.muted);
  } else if (msg.type === 'host-changed') {
    hostId = msg.hostId || '';
    updateHostUI();
    document.querySelectorAll('.person-card[data-peer]').forEach(c => {
      const rp = c.querySelector('.card-role-pill');
      if (rp) rp.textContent = c.dataset.peer === hostId ? '👑 Kurucu' : 'Üye';
    });
  } else if (msg.type === 'server-meta') {
    if (msg.serverName) {
      customServerName = msg.serverName;
      roomLabel.textContent = customServerName;
    }
  } else if (msg.type === 'peer-status') {
    const moodText = String(msg.statusText || '').trim() || '🟢 Müsait';
    peerStatuses.set(msg.id, moodText);
    const card = document.querySelector(`[data-peer="${msg.id}"]`);
    const pill = card?.querySelector('.card-mood-pill');
    if (pill) pill.textContent = moodText;
  } else if (msg.type === 'reaction') {
    spawnFloatingReaction(msg.emoji, cleanDisplayName(msg.name));
  } else if (msg.type === 'peer-cam') {
    applyPeerCamUI(msg.id, msg.camOn);
  } else if (msg.type === 'peer-screen') {
    applyPeerScreenUI(msg.id, msg.screenOn);
  } else if (msg.type === 'force-muted') {
    setMuted(true, true);
    roomError.textContent = 'Oda kurucusu mikrofonunu kapattı.';
  } else if (msg.type === 'kicked') {
    roomJoinFailed = true;
    roomError.textContent = msg.reason || 'Odadan çıkarıldın.';
    leaveRoom();
  } else if (msg.type === 'chat') {
    appendChatMessage(msg.id, cleanDisplayName(msg.name), String(msg.text || ''), msg.channel || 'genel');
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
  if (rawMicStream) {
    rawMicStream.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }
  if (processedMicStream) {
    processedMicStream.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }
  if (localStream) {
    localStream.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }
  micButton.classList.toggle('muted', muted);
  micButton.textContent = muted ? '🔇' : '🎙️';
  micButton.title = muted ? 'Mikrofonu aç (M)' : 'Mikrofonu kapat (M)';

  const selfCard = document.querySelector('.self-card');
  if (selfCard) {
    selfCard.classList.toggle('is-muted', muted);
    if (muted) selfCard.classList.remove('is-speaking');
    const state = selfCard.querySelector('.person-state');
    if (state && localStream) {
      state.textContent = muted ? (camOn ? 'Kamera açık' : 'Mikrofon kapalı') : 'Sohbette';
    }
  }

  if (changed && playFeedback) {
    playTone(muted ? 'mute' : 'unmute');
  }
  syncDockProfile();
  send({ type: 'mute-state', muted, deafened });
}

function setDeafened(value) {
  deafened = Boolean(value);
  if (deafenButton) {
    deafenButton.classList.toggle('deafened', deafened);
    deafenButton.title = deafened ? 'Sağırlaştırmayı kapat' : 'Sağırlaştır (Tüm Sesleri Kapat)';
  }
  for (const id of remoteAudio.keys()) {
    updateAudioElementVolume(id);
  }
  if (deafened && !muted) {
    setMuted(true, false);
  } else {
    syncDockProfile();
    send({ type: 'mute-state', muted, deafened });
  }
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
  teardownNoiseChain();
  await disableScreenShare(false);
  await disableCamera(false);
  hostId = '';
  updateHostUI();

  send({ type: 'leave' });
  socket?.close();
  cleanupPeersOnly();
  peerNames.clear();
  peerMutes.clear();
  peerCamOn.clear();

  processedMicStream?.getTracks().forEach(track => track.stop());
  processedMicStream = null;
  rawMicStream?.getTracks().forEach(track => track.stop());
  rawMicStream = null;
  localStream = null;
  myId = '';

  history.pushState({}, '', '/');
  roomView.classList.add('hidden');
  home.classList.remove('hidden');
  const selfCard = document.querySelector('.self-card');
  selfCard.classList.add('is-muted');
  selfCard.classList.remove('is-speaking', 'has-cam');
  selfCard.querySelector('.person-state').textContent = 'Mikrofon hazırlanıyor';
  retryMicButton.classList.add('hidden');
  micButton.disabled = true;
  muted = true;
  micButton.classList.add('muted');
  micButton.textContent = '🎙️';
  updateCount();
}

document.querySelector('#create-room').addEventListener('click', () => showRoom(makeCode(), true));

document.querySelectorAll('.channel-item[data-channel]').forEach(btn => {
  btn.addEventListener('click', () => switchChannel(btn.dataset.channel));
});

document.querySelector('#toggle-settings-btn')?.addEventListener('click', () => {
  const drawer = document.querySelector('#settings-drawer');
  const chev = document.querySelector('#settings-chevron');
  if (!drawer) return;
  const hidden = drawer.classList.toggle('hidden');
  if (chev) chev.textContent = hidden ? '▾' : '▴';
});

document.querySelector('#rail-new-room')?.addEventListener('click', () => {
  if (!roomView.classList.contains('hidden')) {
    leaveRoom();
  }
  showRoom(makeCode(), true);
});

deafenButton?.addEventListener('click', () => {
  getAudioContext();
  setDeafened(!deafened);
});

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

screenButton?.addEventListener('click', async () => {
  getAudioContext();
  if (screenOn) {
    await disableScreenShare(true);
  } else {
    await enableScreenShare();
  }
});

selfVolumeSlider?.addEventListener('input', event => setMasterVolume(event.target.value));

camButton?.addEventListener('click', async () => {
  getAudioContext();
  if (camOn) {
    await disableCamera(true);
  } else {
    await enableCamera(selectedCamId);
  }
});

micButton.addEventListener('click', async () => {
  getAudioContext();
  if (!rawMicStream) {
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

camSelect?.addEventListener('change', async () => {
  selectedCamId = camSelect.value;
  if (camOn) {
    await enableCamera(selectedCamId);
  }
});

noiseSelect?.addEventListener('change', async () => {
  getAudioContext();
  noiseMode = noiseSelect.value;
  await applyNoiseModeToActiveMic();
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
  loopbackAudio.srcObject = localStream || stream;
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
  const selfCamTag = cameraGrid?.querySelector('[data-cam-key="self"] .cam-tag');
  if (selfCamTag) selfCamTag.textContent = `📷 ${currentDisplayName} (Sen)`;
  updateSelfColors();
  syncDockProfile();
  send({ type: 'set-name', name: currentDisplayName });
});

chatForm.addEventListener('submit', event => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  send({ type: 'chat', channel: activeChannel, text });
  chatInput.value = '';
});

window.addEventListener('keydown', event => {
  if (roomView.classList.contains('hidden')) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (event.code === 'KeyM' || event.code === 'Space') {
    event.preventDefault();
    micButton.click();
  }
});

volumeSlider.value = String(Math.round(masterVolume * 100));
setMasterVolume(volumeSlider.value);
if (noiseSelect) noiseSelect.value = noiseMode;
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


function spawnFloatingReaction(emoji, senderName) {
  const overlay = document.querySelector('#reaction-overlay');
  if (!overlay || !emoji) return;
  const el = document.createElement('div');
  el.className = 'floating-reaction';
  const leftPct = 12 + Math.floor(Math.random() * 72);
  el.style.left = `${leftPct}%`;

  const em = document.createElement('span');
  em.className = 'fr-emoji';
  em.textContent = emoji;

  const nm = document.createElement('span');
  nm.textContent = senderName;

  el.append(em, nm);
  overlay.append(el);
  setTimeout(() => el.remove(), 2700);
}

document.querySelectorAll('.react-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const emoji = btn.dataset.emoji;
    if (!emoji) return;
    spawnFloatingReaction(emoji, currentDisplayName);
    send({ type: 'reaction', emoji });
  });
});

document.querySelectorAll('.chat-emoji-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const ins = btn.dataset.insert;
    if (!ins || !chatInput) return;
    chatInput.value = `${chatInput.value}${ins}`;
    chatInput.focus();
  });
});

document.querySelectorAll('.mood-pill').forEach(pill => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('.mood-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    currentMood = pill.dataset.mood || '';
    const selfBadge = document.querySelector('#self-mood-badge');
    if (selfBadge) selfBadge.textContent = currentMood || '🟢 Müsait';
    send({ type: 'set-status', statusText: currentMood });
  });
});

document.querySelector('#server-name-form')?.addEventListener('submit', e => {
  e.preventDefault();
  if (!isHost()) return;
  const input = document.querySelector('#server-name-input');
  const val = String(input?.value || '').trim().slice(0, 32);
  if (!val) return;
  customServerName = val;
  roomLabel.textContent = customServerName;
  if (serverInitials) serverInitials.textContent = customServerName.slice(0, 2).toUpperCase();
  send({ type: 'set-server-meta', serverName: customServerName });
});


// PWA yükleme ve uygulama kabuğu
const installButton = document.querySelector('#install-app');
const installHelp = document.querySelector('#install-help');
let installPromptEvent = null;
const appIsInstalled = window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
if (appIsInstalled && installButton) installButton.hidden = true;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPromptEvent = event;
  if (installButton) installButton.hidden = false;
});

installButton?.addEventListener('click', async () => {
  if (installPromptEvent) {
    installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    installPromptEvent = null;
    if (choice.outcome === 'accepted') {
      installButton.hidden = true;
      if (installHelp) installHelp.textContent = 'Ses Odası yükleniyor…';
    }
    return;
  }
  const isAppleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (installHelp) installHelp.textContent = isAppleMobile
    ? 'Paylaş düğmesine dokunup “Ana Ekrana Ekle”yi seç.'
    : 'Tarayıcı menüsünü açıp “Uygulamayı yükle” veya “Bu siteyi uygulama olarak yükle” seçeneğini seç.';
});

window.addEventListener('appinstalled', () => {
  if (installButton) installButton.hidden = true;
  if (installHelp) installHelp.textContent = 'Ses Odası uygulaması yüklendi.';
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
