import { $, button, make, read, store } from './browser.js';
import { ROLE_NAMES, rolesFor, TEAM_NAMES } from './config.js';

const resumeKey = 'drone-soccer:online-session';
const roomCode = /^[A-F0-9]{4}$/i;
const staticHost = () => document.body.hasAttribute('data-static-host');

function savedSession() {
  try { return JSON.parse(sessionStorage.getItem(resumeKey)); } catch { return null; }
}

function saveSession(session) {
  try {
    if (session) sessionStorage.setItem(resumeKey, JSON.stringify(session));
    else sessionStorage.removeItem(resumeKey);
  } catch {}
}

function roomEndpoint(raw) {
  const secure = location.protocol === 'https:';
  if (!raw) {
    if (staticHost()) throw new Error('請輸入主辦方提供的 WSS 連線伺服器，或開啟房主的邀請連結。');
    return (secure ? 'wss://' : 'ws://') + location.host + '/room';
  }
  let url;
  try { url = new URL(raw); } catch { throw new Error('請輸入完整的 WebSocket 伺服器網址。'); }
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol === 'http:') url.protocol = 'ws:';
  if (!(url.protocol === 'wss:' || !secure && url.protocol === 'ws:') ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('請使用有效的 WebSocket 網址。HTTPS 頁面須使用 WSS。');
  }
  if (url.pathname === '/') url.pathname = '/room';
  return url.href;
}

export function makeLan(onState, onMessage, options, controls) {
  let client;
  let member;
  let lobby;
  let latency = 0;
  let session;
  let endpoint;
  let retryTimer;
  let attempts = 0;
  let lastPong = 0;
  let lastPing = 0;
  let lastInput = 0;
  let shareAddresses = [];
  let shareRoom;
  const endpointInput = $('lan-server');
  const codeInput = $('lan-code');
  const cancelReconnect = $('lan-cancel-reconnect');
  const advanced = $('lan-advanced');
  const share = $('lan-share');
  const addressChoice = $('lan-address');
  const inviteInput = $('lan-share-url');
  const qrImage = $('lan-qr');
  const query = new URL(location.href).searchParams;
  const inviteCode = query.get('room');
  const invitedEndpoint = query.get('server');
  const status = text => { $('lan-status').textContent = text; };
  endpointInput.value = invitedEndpoint ?? (staticHost() ? read('room-endpoint', '') : '');
  advanced.open = Boolean(invitedEndpoint);
  if (roomCode.test(inviteCode ?? '')) codeInput.value = inviteCode.toUpperCase();
  $('lan-public-help').hidden = !staticHost();
  function updateEntry() {
    const remote = staticHost() && !advanced.open;
    $('lan-room-controls').hidden = remote;
    $('lan-practice').hidden = remote;
  }
  updateEntry();
  advanced.addEventListener('toggle', updateEntry);
  $('lan-host-form').onsubmit = event => {
    event.preventDefault();
    const value = $('lan-host-url').value.trim();
    try {
      const address = new URL(value.includes('://') ? value : 'http://' + value);
      if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) throw new Error();
      if (address.origin === location.origin) throw new Error();
      location.assign(address.href);
    } catch {
      status('請貼上房主分享的完整邀請連結或區網網址。');
    }
  };
  const settings = () => ({
    sensitivity: controls.sensitivity, tilt: controls.tilt,
    thrust: controls.thrust, damping: controls.damping, stabilize: controls.stabilize,
  });
  const send = packet => {
    if (client?.readyState === WebSocket.OPEN && client.bufferedAmount < 64_000) client.send(JSON.stringify(packet));
  };
  function resetRoom() {
    session = null;
    saveSession(null);
    member = null;
    lobby = null;
    shareAddresses = [];
    shareRoom = undefined;
    render();
    onState(null);
  }
  function connect(target, packet) {
    clearTimeout(retryTimer);
    endpoint = target;
    const socket = new WebSocket(target);
    client = socket;
    render();
    let joining = true;
    const timeout = setTimeout(() => socket.close(), 8000);
    status('正在連線至房間伺服器…');
    socket.addEventListener('open', () => {
      if (socket !== client) return;
      lastPong = performance.now();
      lastPing = 0;
      send(packet);
    });
    socket.addEventListener('message', event => {
      if (socket !== client) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (typeof message?.type !== 'string') return;
      if (message.type === 'joined') {
        joining = false;
        clearTimeout(timeout);
        attempts = 0;
        member = message.id;
        shareAddresses = Array.isArray(message.lanUrls) ? message.lanUrls : [];
        session = { endpoint: target, room: message.room, token: message.token };
        saveSession(session);
        send({ type: 'control', settings: settings() });
        status('已加入房間。');
      } else if (message.type === 'lobby') {
        lobby = message;
        render();
      } else if (message.type === 'state') {
        onState(message.state);
      } else if (message.type === 'pong') {
        lastPong = performance.now();
        latency = Math.round(lastPong - message.now);
      } else if (message.type === 'error') {
        if (joining) {
          clearTimeout(timeout);
          client = null;
          socket.close();
          if (session) resetRoom();
        }
        status(message.message);
      } else {
        onMessage(message);
      }
    });
    socket.addEventListener('close', event => {
      clearTimeout(timeout);
      if (socket !== client) return;
      client = null;
      if (event.code === 4001) {
        resetRoom();
        status('此席位已在另一個分頁接續。');
        return;
      }
      render();
      if (!session) {
        status('連線失敗。請確認已連上同一個 Wi‑Fi，並重新開啟房主的邀請連結。');
        return;
      }
      status('連線中斷，正在重連。飛手席位暫時保留。');
      const delay = Math.min(10000, 1000 * 2 ** Math.min(attempts++, 4));
      retryTimer = setTimeout(rejoin, delay);
    });
  }
  function rejoin() {
    if (session) connect(session.endpoint, { type: 'join', room: session.room, token: session.token });
  }
  function enter(packet) {
    if (client || session) return;
    try {
      const external = advanced.open ? endpointInput.value.trim() : '';
      const target = roomEndpoint(external);
      if (staticHost()) store('room-endpoint', external);
      connect(target, packet);
    } catch (error) {
      status(error.message);
    }
  }
  function updateInvite() {
    if (!lobby) return;
    const sameServer = !staticHost() && endpoint === roomEndpoint('');
    const address = sameServer ? addressChoice.value : '';
    const link = new URL(address || location.pathname, location.origin);
    link.searchParams.set('room', lobby.room);
    if (!sameServer) link.searchParams.set('server', endpoint);
    inviteInput.value = link.href;
    qrImage.hidden = !address;
    if (address) {
      const qr = new URL('/lan-invite.svg', location.origin);
      qr.searchParams.set('address', address);
      qr.searchParams.set('room', lobby.room);
      if (qrImage.src !== qr.href) qrImage.src = qr.href;
    }
    $('lan-share-copy').textContent = address ? '請玩家連上同一個 Wi‑Fi，再掃描或開啟連結。' :
      '分享連結即可加入。區網 QR Code 可從房主電腦使用 npm run lan 開房取得。';
  }
  addressChoice.onchange = updateInvite;
  function render() {
    cancelReconnect.hidden = !session || client?.readyState === WebSocket.OPEN && Boolean(member);
    $('lan-entry').hidden = Boolean(lobby);
    $('lan-lobby').hidden = !lobby;
    if (!lobby) return;
    const host = lobby.hostId === member;
    const own = lobby.members.find(seat => seat.id === member);
    const online = client?.readyState === WebSocket.OPEN;
    const signedIn = lobby.members.filter(seat => seat.online && seat.team !== null);
    const ready = signedIn.filter(seat => seat.ready).length;
    const enoughPlayers = lobby.competitive ? ready === 6 : ready > 0 && ready === signedIn.length;
    $('lan-room').textContent = '房間 ' + lobby.room + ' · ' + lobby.size + ' 對 ' + lobby.size +
      (lobby.competitive ? ' 對戰' : ' 練習') + ' · 已準備 ' + ready + '/' + (lobby.size * 2);
    if (shareRoom !== lobby.room) {
      shareRoom = lobby.room;
      share.open = host;
      addressChoice.replaceChildren(...shareAddresses.map(address => make('option', address, { value: address })));
      $('lan-address-label').hidden = shareAddresses.length < 2;
      updateInvite();
    }
    $('lan-ready').textContent = own?.ready ? '取消準備' : '準備';
    $('lan-ready').disabled = !online || own?.team == null || lobby.running;
    $('lan-watch').disabled = !online || own?.team == null || lobby.running;
    $('lan-start').hidden = !host;
    $('lan-start').disabled = !online || lobby.running || !enoughPlayers;
    $('lan-return').hidden = !lobby.hasMatch;
    $('room-options').hidden = !host;
    for (const input of $('room-options').querySelectorAll('select')) input.disabled = !online || lobby.running;
    const size = $('room-size');
    size.value = lobby.size;
    size.disabled ||= lobby.competitive;
    $('seats').replaceChildren(...[0, 1].map(team => {
      const group = make('div');
      group.append(make('h3', TEAM_NAMES[team]));
      for (const role of rolesFor(lobby.size)) {
        const seat = lobby.members.find(candidate => candidate.team === team && candidate.role === role);
        const label = ROLE_NAMES[role] + (seat ?
          ' · ' + (seat.id === member ? '你' : seat.id) + (seat.online ? seat.ready ? ' ✓' : '' : ' · 離線') : ' · 空位');
        const choose = button(label, () => send({ type: 'seat', team, role }), { 'aria-pressed': String(seat?.id === member) });
        choose.disabled = !online || lobby.running || Boolean(seat && seat.id !== member);
        group.append(choose);
      }
      return group;
    }));
  }
  $('lan-create').onclick = () => enter({ type: 'create', size: 3, competitive: true });
  $('lan-create-practice').onclick = () => enter({ type: 'create', size: Number($('lan-size').value) });
  $('lan-join-form').onsubmit = event => {
    event.preventDefault();
    const room = codeInput.value.trim().toUpperCase();
    if (roomCode.test(room)) enter({ type: 'join', room });
  };
  $('lan-invite').onclick = async () => {
    if (!lobby) return;
    try {
      await navigator.clipboard.writeText(inviteInput.value);
      status('已複製邀請連結。');
    } catch {
      inviteInput.focus();
      inviteInput.select();
      status(document.execCommand?.('copy') ? '已複製邀請連結。' : '已選取邀請連結，請複製後分享。');
    }
  };
  $('lan-watch').onclick = () => send({ type: 'seat', team: null });
  $('lan-ready').onclick = () => send({ type: 'ready' });
  $('lan-start').onclick = () => send({ type: 'start', ...options() });
  function leaveRoom() {
    send({ type: 'leave' });
    const socket = client;
    client = null;
    socket?.close();
    clearTimeout(retryTimer);
    resetRoom();
    status('已離開房間。');
  }
  $('lan-leave').onclick = leaveRoom;
  cancelReconnect.onclick = leaveRoom;
  return {
    get id() { return member; },
    get online() { return client?.readyState === WebSocket.OPEN && Boolean(member); },
    get latency() { return latency; },
    restore() {
      const old = savedSession();
      const dialog = $('lan-dialog');
      if (query.has('lan') || codeInput.value) {
        const page = new URL(location.href);
        for (const key of ['lan', 'room', 'server']) page.searchParams.delete(key);
        history.replaceState(history.state, '', page);
        dialog.showModal();
      }
      if (old && (!codeInput.value || codeInput.value === old.room) &&
          (!invitedEndpoint || invitedEndpoint === old.endpoint)) {
        try {
          session = { ...old, endpoint: roomEndpoint(old.endpoint) };
          if (!dialog.open) dialog.showModal();
          rejoin();
        } catch {
          session = null;
          saveSession(null);
        }
      } else if (codeInput.value && !staticHost() && !invitedEndpoint) {
        enter({ type: 'join', room: codeInput.value });
      }
    },
    size(size) { send({ type: 'size', size }); },
    act(action) { send({ type: 'action', action }); },
    requestTrace(goalId, requestId) { send({ type: 'trace', goalId, requestId }); },
    requestSummary() { send({ type: 'summary' }); },
    updateControls() { send({ type: 'control', settings: settings() }); },
    tick(now, input) {
      if (!member || client?.readyState !== WebSocket.OPEN) return;
      if (now - lastPong > 12000) { client.close(); return; }
      if (now - lastPing > 1300) { lastPing = now; send({ type: 'ping', now }); }
      if (input && now - lastInput > 32) {
        lastInput = now;
        send({ type: 'input', input });
      }
    },
  };
}
