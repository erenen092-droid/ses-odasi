const serverInput = document.getElementById('serverUrl');
const roomInput = document.getElementById('roomId');
const nameInput = document.getElementById('userName');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');

function parseRoomLink(rawUrl, currentRoom) {
  let cleanUrl = (rawUrl || '').trim();
  let room = (currentRoom || '').trim();
  if (!cleanUrl) return { serverUrl: '', roomId: room };

  try {
    const parsed = new URL(cleanUrl.startsWith('http') ? cleanUrl : 'https://' + cleanUrl);
    const roomParam = parsed.searchParams.get('room');
    if (roomParam && !room) {
      room = roomParam.trim();
    }
    cleanUrl = `${parsed.protocol}//${parsed.host}`;
  } catch {}
  return { serverUrl: cleanUrl, roomId: room };
}

function renderStatus(state, roomId) {
  statusDot.className = 'dot';
  if (state === 'connected') {
    statusDot.classList.add('connected');
    statusText.textContent = `Oda aktif: ${(roomId || '').toUpperCase()}`;
  } else if (state === 'connecting' || state === 'reconnecting') {
    statusDot.classList.add('connecting');
    statusText.textContent = 'Bağlanıyor...';
  } else {
    statusText.textContent = 'Bağlı değil';
  }
}

chrome.storage.local.get(['serverUrl', 'roomId', 'userName', 'connState'], data => {
  if (data.serverUrl) serverInput.value = data.serverUrl;
  if (data.roomId) roomInput.value = data.roomId;
  if (data.userName) nameInput.value = data.userName;
  renderStatus(data.connState, data.roomId);
});

serverInput.addEventListener('blur', () => {
  const parsed = parseRoomLink(serverInput.value, roomInput.value);
  if (parsed.serverUrl) serverInput.value = parsed.serverUrl;
  if (parsed.roomId) roomInput.value = parsed.roomId;
});

chrome.storage.onChanged.addListener(changes => {
  if (changes.connState) {
    renderStatus(changes.connState.newValue, roomInput.value);
  }
});

document.getElementById('connectBtn').addEventListener('click', () => {
  const parsed = parseRoomLink(serverInput.value, roomInput.value);
  serverInput.value = parsed.serverUrl;
  roomInput.value = parsed.roomId;

  const userName = nameInput.value.trim() || 'Misafir';
  if (!parsed.serverUrl || !parsed.roomId) {
    statusText.textContent = 'Sunucu adresi ve oda kodu gerekli!';
    return;
  }
  chrome.runtime.sendMessage({
    type: 'connect-room',
    serverUrl: parsed.serverUrl,
    roomId: parsed.roomId,
    userName
  }, () => {
    renderStatus('connecting', parsed.roomId);
  });
});

document.getElementById('disconnectBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'disconnect-room' }, () => {
    renderStatus('disconnected', '');
  });
});
