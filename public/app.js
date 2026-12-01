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
let roomCode = '';
let socket;
let localStream;
let muted = true;
const peers = new Map();
const peerNames = new Map();
const pendingCandidates = new Map();

function makeCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map(byte => alphabet[byte % alphabet.length]).join('');
}
function showRoom(code) {
  roomCode = code.toLowerCase();
  history.pushState({}, '', `/?room=${encodeURIComponent(roomCode)}`);
  home.classList.add('hidden'); roomView.classList.remove('hidden');
  roomLabel.textContent = `ODA · ${roomCode.toUpperCase()}`;
  roomError.textContent = '';
  connect();
}
function setStatus(text) { statusText.textContent = text; }
function send(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }
function connect() {
  if (!navigator.mediaDevices?.getUserMedia) {
    roomError.textContent = 'Mikrofon için güvenli bağlantı (HTTPS) gerekiyor. Siteyi HTTPS üzerinden açın.';
    setStatus('Güvenli bağlantı gerekli'); return;
  }
  setStatus('Mikrofon izni bekleniyor…');
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })
    .then(stream => {
      localStream = stream;
      document.querySelector('.self-card .person-state').textContent = 'Mikrofon hazır';
      micButton.disabled = false;
      setMuted(true);
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${location.host}/signal`);
      socket.addEventListener('open', () => send({ type: 'join', room: roomCode }));
      socket.addEventListener('message', event => handleMessage(JSON.parse(event.data)));
      socket.addEventListener('close', () => { if (!roomView.classList.contains('hidden')) setStatus('Bağlantı kesildi · sayfayı yenileyip tekrar dene'); });
      socket.addEventListener('error', () => { roomError.textContent = 'Sunucuya bağlanılamadı. Uygulama sunucusunun çalıştığından emin olun.'; });
    })
    .catch(error => {
      setStatus('Mikrofon açılamadı');
      roomError.textContent = error.name === 'NotAllowedError' ? 'Mikrofon izni verilmedi. Tarayıcı ayarlarından mikrofon erişimine izin ver.' : 'Mikrofon bulunamadı veya kullanılamıyor.';
    });
}
setInterval(() => {
  if (socket?.readyState === WebSocket.OPEN) send({ type: 'keepalive' });
}, 120000);
function nameFor(id) {
  if (!peerNames.has(id)) peerNames.set(id, ['Mavi', 'Yeşil', 'Mor', 'Turuncu', 'Pembe', 'Gri', 'Sarı'][peerNames.size % 7]);
  return peerNames.get(id);
}
function addPerson(id) {
  if (document.querySelector(`[data-peer="${id}"]`)) return;
  const name = nameFor(id);
  const card = document.createElement('div'); card.className = 'person-card'; card.dataset.peer = id;
  const avatar = document.createElement('div'); avatar.className = 'avatar'; avatar.textContent = name[0];
  const label = document.createElement('span'); label.className = 'person-name'; label.textContent = name;
  const state = document.createElement('span'); state.className = 'person-state'; state.textContent = 'Bağlanıyor…';
  card.append(avatar, label, state); people.append(card); updateCount();
}
function updateCount() {
  const n = people.querySelectorAll('.person-card').length;
  peopleCount.textContent = `${n} ${n === 1 ? 'kişi' : 'kişi'}`;
}
function makePeer(id) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  for (const track of localStream.getAudioTracks()) pc.addTrack(track, localStream);
  pc.onicecandidate = event => { if (event.candidate) send({ type: 'ice', to: id, data: event.candidate }); };
  pc.ontrack = event => {
    let audio = document.querySelector(`#audio-${id}`);
    if (!audio) { audio = document.createElement('audio'); audio.id = `audio-${id}`; audio.autoplay = true; audio.playsInline = true; document.body.append(audio); }
    audio.srcObject = event.streams[0];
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
  peers.set(id, pc); addPerson(id); return pc;
}
async function handleMessage(msg) {
  if (msg.type === 'error') { roomError.textContent = msg.message; setStatus('Odaya katılınamadı'); return; }
  if (msg.type === 'joined') {
    setStatus(msg.peers.length ? 'Arkadaşların bağlanıyor…' : 'Oda hazır · bağlantıyı arkadaşlarına gönder');
    for (const id of msg.peers) {
      const pc = makePeer(id);
      try { await pc.setLocalDescription(await pc.createOffer()); send({ type: 'offer', to: id, data: pc.localDescription }); } catch { roomError.textContent = 'Ses bağlantısı kurulamadı. Tekrar deneyin.'; }
    }
  } else if (msg.type === 'peer-joined') {
    makePeer(msg.id);
    setStatus('Bir arkadaşın odaya katılıyor…');
  } else if (msg.type === 'offer') {
    const pc = makePeer(msg.from);
    try {
      await pc.setRemoteDescription(msg.data);
      for (const candidate of pendingCandidates.get(msg.from) || []) await pc.addIceCandidate(candidate);
      pendingCandidates.delete(msg.from);
      await pc.setLocalDescription(await pc.createAnswer()); send({ type: 'answer', to: msg.from, data: pc.localDescription });
    } catch { roomError.textContent = 'Ses bağlantısı kurulamadı. Tekrar deneyin.'; }
  } else if (msg.type === 'answer') {
    const pc = peers.get(msg.from); if (pc) try { await pc.setRemoteDescription(msg.data); } catch { /* connection may have closed */ }
  } else if (msg.type === 'ice') {
    const pc = peers.get(msg.from);
    if (pc?.remoteDescription) { try { await pc.addIceCandidate(msg.data); } catch { /* candidate arrived after disconnect */ } }
    else if (pc) { const queue = pendingCandidates.get(msg.from) || []; queue.push(msg.data); pendingCandidates.set(msg.from, queue); }
  } else if (msg.type === 'peer-left') {
    peers.get(msg.id)?.close(); peers.delete(msg.id); peerNames.delete(msg.id);
    pendingCandidates.delete(msg.id);
    document.querySelector(`[data-peer="${msg.id}"]`)?.remove(); document.querySelector(`#audio-${msg.id}`)?.remove();
    updateCount(); setStatus('Bir arkadaşın odadan çıktı');
  }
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
  pendingCandidates.clear();
  document.querySelectorAll('audio[id^="audio-"]').forEach(audio => audio.remove());
  localStream?.getTracks().forEach(track => track.stop()); localStream = null;
  history.pushState({}, '', '/'); roomView.classList.add('hidden'); home.classList.remove('hidden');
  people.querySelectorAll('.person-card:not(.self-card)').forEach(card => card.remove());
  document.querySelector('.self-card .person-state').textContent = 'Mikrofon hazırlanıyor';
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
document.querySelector('#leave-room').addEventListener('click', leaveRoom);
window.addEventListener('popstate', () => { if (roomView.classList.contains('hidden')) return; leaveRoom(); });
const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom && /^[a-z0-9-]{4,6}$/i.test(initialRoom)) showRoom(initialRoom);
