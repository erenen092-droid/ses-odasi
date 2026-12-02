const serverInput = document.querySelector('#server-url');
const roomInput = document.querySelector('#room-code');
const nameInput = document.querySelector('#display-name');
const connectBtn = document.querySelector('#connect-btn');
const disconnectBtn = document.querySelector('#disconnect-btn');
const statusDot = document.querySelector('#status-dot');
const statusText = document.querySelector('#status-text');

function renderStatus(status) {
  if (!status) return;
  statusDot.className = `dot ${status.state || ''}`;
  statusText.textContent = status.text || 'Bağlı değil';
}

chrome.runtime.sendMessage({ type: 'get-state' }, res => {
  if (!res) return;
  serverInput.value = res.config?.serverUrl || 'http://localhost:3000';
  roomInput.value = res.config?.roomCode || '';
  nameInput.value = res.config?.displayName || '';
  renderStatus(res.status);
});

chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === 'sync-status') {
    renderStatus(msg);
  }
});

connectBtn.addEventListener('click', () => {
  const roomCode = roomInput.value.trim().toLowerCase();
  if (!roomCode) {
    renderStatus({ state: 'error', text: 'Lütfen oda kodunu gir' });
    return;
  }
  chrome.runtime.sendMessage({
    type: 'connect-room',
    serverUrl: serverInput.value.trim() || 'http://localhost:3000',
    roomCode,
    displayName: nameInput.value.trim() || 'Misafir'
  });
});

disconnectBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'disconnect-room' });
});
