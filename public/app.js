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
const outputHelp = document.querySelector('#output-help');
const retryMicButton = document.querySelector('#retry-mic');
let roomCode = '';
let roomJoinFailed = false;
let socket;
let localStream;
let muted = true;
let audioContext;
let selectedOutputId = '';
let currentDisplayName = safeStorageGet('sesOdasiName') || 'Misafir';
const storedVolume = Number(safeStorageGet('sesOdasiVolume') ?? 1);
let masterVolume = Number.isFinite(storedVolume) ? Math.max(0, Math.min(1, storedVolume)) : 1;
const peers = new Map();
const peerNames = new Map();
const pendingCandidates = new Map();
const pendingOffers = new Map();
const outgoingPeers = new Set();
const startedOffers = new Set();
const remoteAudio = new Map();

function safeStorageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeStorageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* storage can be disabled */ } }
function cleanDisplayName(value) { return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) || 'Misafir'; }
function ensureAudioContext() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return null;
  if (!audioContext || audioContext.state === 'closed') audioContext = new Context();
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  return audioContext;
}

function makeCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map(byte => alphabet[byte % alphabet.length]).join('');
}
function showRoom(code) {
  roomCode = code.toLowerCase();
  roomJoinFailed = false;
  history.pushState({}, '', `/?room=${encodeURIComponent(roomCode)}`);
  home.classList.add('hidden'); roomView.classList.remove('hidden');
  roomLabel.textContent = `ODA · ${roomCode.toUpperCase()}`;
  roomError.textContent = '';
  nameInput.value = currentDisplayName;
  connect();
}
function setStatus(text) { statusText.textContent = text; }
function send(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }
function connect() {
  ensureAudioContext();
  setStatus('Odaya bağlanıyor…');
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${location.host}/signal`);
  socket.addEventListener('open', () => {
    send({ type: 'join', room: roomCode, name: currentDisplayName });
    requestMicrophone();
  });
  socket.addEventListener('message', event => handleMessage(JSON.parse(event.data)));
  socket.addEventListener('close', () => { if (!roomView.classList.contains('hidden')) setStatus('Bağlantı kesildi · sayfayı yenileyip tekrar dene'); });
  socket.addEventListener('error', () => { roomError.textContent = 'Sunucuya bağlanılamadı. Bağlantıyı yenileyip tekrar deneyin.'; });
}
async function requestMicrophone() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* browser route hint is optional */ }
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('Odaya katıldın · mikrofon için HTTPS gerekli');
    roomError.textContent = 'Mikrofon izni bu bağlantıda açılamıyor. HTTPS adresini kullan.';
    document.querySelector('.self-card .person-state').textContent = 'Mikrofon için HTTPS gerekli';
    return;
  }
  setStatus('Odaya katıldın · mikrofon izni bekleniyor…');
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    document.querySelector('.self-card .person-state').textContent = 'Mikrofon hazır';
    micButton.disabled = false;
    retryMicButton.classList.add('hidden');
    if (!roomJoinFailed) roomError.textContent = '';
    setMuted(true);
    for (const [id, offer] of pendingOffers) await acceptOffer(id, offer.data);
    pendingOffers.clear();
    await offerToJoinedPeers();
  } catch (error) {
    setStatus('Odaya katıldın · mikrofon izni gerekli');
    document.querySelector('.self-card .person-state').textContent = 'Mikrofon izni gerekli';
    if (!roomJoinFailed) {
      roomError.textContent = error.name === 'NotAllowedError'
        ? 'Odaya katıldın; konuşmak için adres çubuğundan mikrofon iznini açıp aşağıdaki düğmeye bas.'
        : 'Odaya katıldın ama mikrofon açılamadı. Mikrofonu bağla ve aşağıdaki düğmeye bas.';
    }
    retryMicButton.classList.remove('hidden');
  }
}
async function offerToJoinedPeers() {
  if (!localStream) return;
  for (const id of outgoingPeers) {
    if (startedOffers.has(id)) continue;
    startedOffers.add(id);
    const pc = makePeer(id, peerNames.get(id));
    try {
      await pc.setLocalDescription(await pc.createOffer());
      send({ type: 'offer', to: id, data: pc.localDescription });
    } catch {
      startedOffers.delete(id);
      roomError.textContent = 'Ses bağlantısı kurulamadı. Sayfayı yenileyip tekrar deneyin.';
    }
  }
}
setInterval(() => {
  if (socket?.readyState === WebSocket.OPEN) send({ type: 'keepalive' });
}, 120000);
function nameFor(id, providedName) {
  if (providedName) peerNames.set(id, cleanDisplayName(providedName));
  if (!peerNames.has(id)) peerNames.set(id, ['Mavi', 'Yeşil', 'Mor', 'Turuncu', 'Pembe', 'Gri', 'Sarı'][peerNames.size % 7]);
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
  const card = document.createElement('div'); card.className = 'person-card'; card.dataset.peer = id;
  const avatar = document.createElement('div'); avatar.className = 'avatar'; avatar.textContent = name[0].toLocaleUpperCase('tr-TR');
  const label = document.createElement('span'); label.className = 'person-name'; label.textContent = name;
  const state = document.createElement('span'); state.className = 'person-state'; state.textContent = 'Bağlanıyor…';
  card.append(avatar, label, state); people.append(card); updateCount();
}
function updateCount() {
  const n = people.querySelectorAll('.person-card').length;
  peopleCount.textContent = `${n} ${n === 1 ? 'kişi' : 'kişi'}`;
}
function makePeer(id, name) {
  if (peers.has(id)) { addPerson(id, name); return peers.get(id); }
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  for (const track of localStream.getAudioTracks()) pc.addTrack(track, localStream);
  pc.onicecandidate = event => { if (event.candidate) send({ type: 'ice', to: id, data: event.candidate }); };
  pc.ontrack = event => {
    attachRemoteAudio(id, event.streams[0]);
    const card = document.querySelector(`[data-peer="${id}"]`);
    if (card) card.querySelector('.person-state').textContent = 'Sohbette';
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      const card = document.querySelector(`[data-peer="${id}"]`);
      if (card) card.querySelector('.person-state').textContent = 'Sohbette';
      setStatus('Oda açık · arkadaşlarınla konuşabilirsin');
    }
  };
  peers.set(id, pc); addPerson(id, name); return pc;
}
async function attachRemoteAudio(id, stream) {
  const previous = remoteAudio.get(id);
  if (previous) { previous.source?.disconnect(); previous.gain?.disconnect(); previous.audio.remove(); }
  const audio = document.createElement('audio');
  audio.id = `audio-${id}`; audio.autoplay = true; audio.playsInline = true;
  const context = ensureAudioContext();
  let source, gain;
  if (context) {
    source = context.createMediaStreamSource(stream);
    gain = context.createGain(); gain.gain.value = masterVolume;
    const destination = context.createMediaStreamDestination();
    source.connect(gain); gain.connect(destination);
    audio.srcObject = destination.stream;
  } else {
    audio.srcObject = stream;
    audio.volume = masterVolume;
  }
  document.body.append(audio);
  remoteAudio.set(id, { audio, source, gain });
  if (selectedOutputId && typeof audio.setSinkId === 'function') {
    try { await audio.setSinkId(selectedOutputId); } catch { outputHelp.textContent = 'Seçilen ses çıkışı bu tarayıcıda kullanılamadı.'; }
  }
  if (context?.state === 'suspended') await context.resume().catch(() => {});
  audio.play().catch(() => { outputHelp.textContent = 'Sesi başlatmak için ekrana dokunup mikrofon düğmesine bas.'; });
}
function setMasterVolume(value) {
  masterVolume = Math.max(0, Math.min(1, Number(value) / 100));
  volumeValue.textContent = `${Math.round(masterVolume * 100)}%`;
  safeStorageSet('sesOdasiVolume', String(masterVolume));
  for (const item of remoteAudio.values()) {
    if (item.gain) item.gain.gain.value = masterVolume;
    else item.audio.volume = masterVolume;
  }
}
async function selectOutput() {
  const mediaDevices = navigator.mediaDevices;
  if (typeof mediaDevices?.selectAudioOutput !== 'function' || typeof HTMLAudioElement.prototype.setSinkId !== 'function') {
    outputHelp.textContent = 'Bu tarayıcı ses çıkışı seçimini desteklemiyor. Ahize, hoparlör veya kulaklık için telefonun ses menüsünü kullan.';
    return;
  }
  try {
    const device = await mediaDevices.selectAudioOutput();
    if (!device) return;
    selectedOutputId = device.deviceId;
    const audioItems = [...remoteAudio.values()];
    await Promise.all(audioItems.map(item => item.audio.setSinkId(device.deviceId)));
    const label = device.label || 'seçilen cihaz';
    outputHelp.textContent = audioItems.length
      ? `Ses çıkışı: ${label}`
      : `${label} seçildi; arkadaşın bağlanınca ses oraya yönlendirilecek.`;
  } catch (error) {
    outputHelp.textContent = error.name === 'NotAllowedError' ? 'Cihaz seçimine izin verilmedi.' : 'Ses çıkışı seçilemedi. Telefonun ses menüsünü kullanmayı dene.';
  }
}
function setAudioRoute(route) {
  const audioSession = navigator.audioSession;
  if (!audioSession) {
    outputHelp.textContent = 'Bu tarayıcı rota seçimini desteklemiyor. Hoparlör veya ahizeyi telefonun ses menüsünden seç.';
    return;
  }
  try {
    const requestedType = route === 'earpiece' ? 'play-and-record' : 'playback';
    audioSession.type = requestedType;
    if (audioSession.type !== requestedType) throw new Error('Route was not applied');
    document.querySelector('#earpiece-route').setAttribute('aria-pressed', String(route === 'earpiece'));
    document.querySelector('#speaker-route').setAttribute('aria-pressed', String(route === 'speaker'));
    outputHelp.textContent = route === 'earpiece'
      ? 'Ahize rotası istendi; gerçek çıkışı telefon ve tarayıcı belirler.'
      : 'Hoparlör rotası istendi; gerçek çıkışı telefon ve tarayıcı belirler.';
  } catch {
    outputHelp.textContent = 'Bu cihaz rota değişikliğini kabul etmedi. Telefonun ses menüsünü kullan.';
  }
}
async function handleMessage(msg) {
  if (msg.type === 'error') { roomJoinFailed = true; roomError.textContent = msg.message; setStatus('Odaya katılınamadı'); return; }
  if (msg.type === 'joined') {
    roomJoinFailed = false;
    setStatus(msg.peers.length ? 'Arkadaşların bağlanıyor…' : 'Oda hazır · bağlantıyı arkadaşlarına gönder');
    for (const entry of msg.peers) {
      const peer = typeof entry === 'string' ? { id: entry, name: '' } : entry;
      if (!peer?.id) continue;
      if (peer.name) peerNames.set(peer.id, cleanDisplayName(peer.name));
      addPerson(peer.id, peer.name);
      outgoingPeers.add(peer.id);
    }
    await offerToJoinedPeers();
  } else if (msg.type === 'peer-joined') {
    addPerson(msg.id, msg.name);
    setStatus('Bir arkadaşın odaya katılıyor…');
  } else if (msg.type === 'offer') {
    if (!localStream) { pendingOffers.set(msg.from, msg); addPerson(msg.from); return; }
    await acceptOffer(msg.from, msg.data);
  } else if (msg.type === 'answer') {
    const pc = peers.get(msg.from);
    if (pc) {
      try {
        await pc.setRemoteDescription(msg.data);
        await applyPendingCandidates(msg.from, pc);
      } catch { /* connection may have closed */ }
    }
  } else if (msg.type === 'ice') {
    const pc = peers.get(msg.from);
    if (pc?.remoteDescription) { try { await pc.addIceCandidate(msg.data); } catch { /* candidate arrived after disconnect */ } }
    else { const queue = pendingCandidates.get(msg.from) || []; queue.push(msg.data); pendingCandidates.set(msg.from, queue); }
  } else if (msg.type === 'peer-left') {
    peers.get(msg.id)?.close(); peers.delete(msg.id); peerNames.delete(msg.id);
    pendingCandidates.delete(msg.id);
    pendingOffers.delete(msg.id); outgoingPeers.delete(msg.id); startedOffers.delete(msg.id);
    const audioItem = remoteAudio.get(msg.id);
    audioItem?.source?.disconnect(); audioItem?.gain?.disconnect(); audioItem?.audio.remove(); remoteAudio.delete(msg.id);
    document.querySelector(`[data-peer="${msg.id}"]`)?.remove(); document.querySelector(`#audio-${msg.id}`)?.remove();
    updateCount(); setStatus('Bir arkadaşın odadan çıktı');
  } else if (msg.type === 'peer-name') {
    addPerson(msg.id, msg.name);
  }
}
async function acceptOffer(id, description) {
  const pc = makePeer(id, peerNames.get(id));
  try {
    await pc.setRemoteDescription(description);
    await applyPendingCandidates(id, pc);
    await pc.setLocalDescription(await pc.createAnswer());
    send({ type: 'answer', to: id, data: pc.localDescription });
  } catch {
    roomError.textContent = 'Ses bağlantısı kurulamadı. Sayfayı yenileyip tekrar deneyin.';
  }
}
async function applyPendingCandidates(id, pc) {
  for (const candidate of pendingCandidates.get(id) || []) {
    try { await pc.addIceCandidate(candidate); } catch { /* candidate arrived after disconnect */ }
  }
  pendingCandidates.delete(id);
}
function setMuted(value) {
  muted = value;
  if (localStream) localStream.getAudioTracks().forEach(track => { track.enabled = !muted; });
  micButton.classList.toggle('muted', muted);
  micButton.innerHTML = muted ? '<span class="mic-symbol">♩</span><span>Mikrofonu aç</span>' : '<span class="mic-symbol">♩</span><span>Mikrofon açık</span>';
  const state = document.querySelector('.self-card .person-state');
  if (state && localStream) state.textContent = muted ? 'Mikrofon kapalı' : 'Sohbette';
}
function leaveRoom() {
  send({ type: 'leave' }); socket?.close();
  for (const pc of peers.values()) pc.close(); peers.clear(); peerNames.clear();
  pendingCandidates.clear(); pendingOffers.clear(); outgoingPeers.clear(); startedOffers.clear();
  for (const item of remoteAudio.values()) { item.source?.disconnect(); item.gain?.disconnect(); item.audio.remove(); }
  remoteAudio.clear();
  document.querySelectorAll('audio[id^="audio-"]').forEach(audio => audio.remove());
  localStream?.getTracks().forEach(track => track.stop()); localStream = null;
  if (audioContext && audioContext.state !== 'closed') audioContext.close().catch(() => {});
  audioContext = null; selectedOutputId = '';
  history.pushState({}, '', '/'); roomView.classList.add('hidden'); home.classList.remove('hidden');
  people.querySelectorAll('.person-card:not(.self-card)').forEach(card => card.remove());
  document.querySelector('.self-card .person-state').textContent = 'Mikrofon hazırlanıyor';
  retryMicButton.classList.add('hidden');
  micButton.disabled = true; setMuted(true); updateCount();
}

document.querySelector('#create-room').addEventListener('click', () => showRoom(makeCode()));
document.querySelector('#join-form').addEventListener('submit', event => {
  event.preventDefault(); const code = codeInput.value.trim().toLowerCase();
  if (!/^[a-z0-9-]{4,6}$/.test(code)) { homeError.textContent = 'Lütfen geçerli bir oda kodu gir.'; return; }
  homeError.textContent = ''; showRoom(code);
});
document.querySelector('#copy-link').addEventListener('click', async event => {
  try { await navigator.clipboard.writeText(location.href); event.currentTarget.innerHTML = 'Kopyalandı <span>✓</span>'; setTimeout(() => { event.currentTarget.innerHTML = 'Bağlantıyı kopyala <span>↗</span>'; }, 1800); }
  catch { roomError.textContent = `Bağlantıyı kopyala: ${location.href}`; }
});
micButton.addEventListener('click', () => setMuted(!muted));
retryMicButton.addEventListener('click', requestMicrophone);
document.querySelector('#name-form').addEventListener('submit', event => {
  event.preventDefault(); currentDisplayName = cleanDisplayName(nameInput.value);
  nameInput.value = currentDisplayName; safeStorageSet('sesOdasiName', currentDisplayName);
  document.querySelector('.self-card .person-name').textContent = currentDisplayName;
  document.querySelector('.self-card .avatar').textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
  send({ type: 'set-name', name: currentDisplayName });
  ensureAudioContext();
});
volumeSlider.value = String(Math.round(masterVolume * 100));
setMasterVolume(volumeSlider.value);
document.querySelector('.self-card .person-name').textContent = currentDisplayName;
document.querySelector('.self-card .avatar').textContent = currentDisplayName[0].toLocaleUpperCase('tr-TR');
volumeSlider.addEventListener('input', event => { setMasterVolume(event.target.value); ensureAudioContext(); });
document.querySelector('#output-select').addEventListener('click', selectOutput);
document.querySelector('#earpiece-route').addEventListener('click', () => setAudioRoute('earpiece'));
document.querySelector('#speaker-route').addEventListener('click', () => setAudioRoute('speaker'));
document.querySelector('#leave-room').addEventListener('click', leaveRoom);
window.addEventListener('popstate', () => { if (roomView.classList.contains('hidden')) return; leaveRoom(); });
const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom && /^[a-z0-9-]{4,6}$/i.test(initialRoom)) showRoom(initialRoom);
