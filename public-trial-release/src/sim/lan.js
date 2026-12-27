import {mountLeagueStandings} from './league-ui.js';
import { $, button, make, read, store } from './browser.js';
import { readCloudLease, roomProtocol } from './cloud-play.js';
import { ROLE_NAMES, rolesFor, TEAM_NAMES } from './config.js';
import { createOnlineInputSender } from './online-motion.js';
import { privateLanCatalog, openPrivateLan, probePrivateLanHost } from './lan-private-client.js';
import { tournamentKinds, tournamentStandings } from './tournament.js';

const resumeKey = 'drone-soccer:online-session';
const roomCode = /^(?:[A-F0-9]{4}|[A-F0-9]{16})$/i;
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
    if (staticHost()) {
      raw = document.querySelector('meta[name=sim-room-endpoint]')?.content;
      if (!raw) throw new Error('此公開頁尚未接通房間服務。請開啟房主分享的連結。');
    } else return (secure ? 'wss://' : 'ws://') + location.host + '/room';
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

export function makeLan(onState, onMessage, options, controls, onRole = () => {}) {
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
  let privateRoom = false, privateConnecting = false, privateCatalog = [];
  const inputSender = createOnlineInputSender();
  let shareAddresses = [];
  let shareRoom;
  let organizer = false;
  let renderedEvent;
  let directoryPending = false;
  let renderedDirectory;
  let chooseSeatOnJoin = false;
  let bookmarks = read('tournaments', []);
  const endpointInput = $('lan-server');
  const dialog = $('lan-dialog');
  const quickRoom = $('quick-room');
  const configured = staticHost() && Boolean(document.querySelector('meta[name=sim-room-endpoint]')?.content);
  const canQuickCreate = !staticHost() || configured;
  const hostedRooms = document.body.hasAttribute('data-online-rooms') || configured;
  $('lan-tournament-create').hidden = hostedRooms;
  const cloudMode = document.body.hasAttribute('data-cloud-accounts');
  mountLeagueStandings();
  const rankedControl = $('lan-cloud-create-ranked');
  const canRank = cloudMode && readCloudLease()?.features?.competitiveRooms === true;
  $('lan-rank-option').hidden = !canRank;
  const createSize = $('lan-cloud-create-size'), createTime = $('lan-cloud-create-time'), createAI = $('lan-cloud-create-ai');
  const lobbySize = $('lan-cloud-lobby-size'), lobbyTime = $('lan-cloud-lobby-time');
  rankedControl.onchange = () => { createAI.disabled = canRank && rankedControl.checked; if(createAI.disabled)createAI.checked=false; };
  $('lan-cloud-create-format').hidden = !cloudMode;
  if (cloudMode) $('lan-create').textContent = '建立雲端房間';
  const createRoom = () => ({ type: 'create', size: cloudMode ? Number(createSize.value) : 3,
    competitive: !cloudMode || readCloudLease()?.features?.competitiveRooms === true,
    ...(cloudMode ? { roundSeconds: Number(createTime.value), fillAI: createAI.checked, ranked: canRank && rankedControl.checked } : {}) });
  quickRoom.hidden = !canQuickCreate;
  quickRoom.onclick = () => {
    if (!dialog.open) dialog.showModal();
    enter(createRoom(), true);
  };
  const codeInput = $('lan-code');
  const cancelReconnect = $('lan-cancel-reconnect');
  const advanced = $('lan-advanced');
  const share = $('lan-share');
  const addressChoice = $('lan-address');
  const inviteInput = $('lan-share-url');
  const qrImage = $('lan-qr');
  const hostNetwork = $('lan-host-network');
  const hostLink = $('lan-host-share-url');
  const directory = $('lan-directory');
  const directoryStatus = $('lan-directory-status');
  const fillAIControl = $('lan-fill-ai');
  const tournamentForm = $('lan-tournament-form');
  const fixtureChoice = $('lan-fixture');
  const savedChoice = $('lan-tournament-saved');
  const query = new URL(location.href).searchParams;
  const inviteCode = query.get('room');
  const invitedEndpoint = query.get('server');
  const roomNotice = $('room-connection-notice');
  function notifyRoom(text = '') {
    if (!roomNotice) return;
    if (roomNotice.textContent !== text) roomNotice.textContent = text;
    roomNotice.hidden = !text;
  }
  const status = text => { $('lan-status').textContent = text; };
  // Private rooms are shown only when cloud returns an authenticated catalog.
  // No fallback to arbitrary local URLs or the unauthenticated legacy LAN mode.
  const privateEntry=make('section','',{id:'private-lan-entry',hidden:''});
  const hostSelect=make('select'),roomSelect=make('select'),seatSelect=make('select');
  const privateJoin=button('加入區網房間',joinPrivate,{class:'primary'});
  const labeled=(title,node)=>{const label=make('label',title);label.append(node);return label;};
  privateEntry.append(make('h3','區域網路對戰'),make('p','限已登記房主，同一 Wi-Fi，非排名賽。需保留雲端帳號連線驗證；暫不提供回放。'),
    labeled('房主',hostSelect),labeled('房間',roomSelect),labeled('席位',seatSelect),privateJoin);
  $('lan-room-controls').before(privateEntry);
  function updatePrivateSeats(){
    const room=privateCatalog.find(h=>h.id===hostSelect.value)?.rooms.find(r=>r.code===roomSelect.value);
    seatSelect.replaceChildren(...(room?.seats||[]).map(seat=>make('option',seat==='watch'?'觀戰':
      TEAM_NAMES[Number(seat[0])]+' · '+ROLE_NAMES[seat.slice(2)],{value:seat})));
  }
  function updatePrivateRooms(){
    const host=privateCatalog.find(h=>h.id===hostSelect.value);
    roomSelect.replaceChildren(...(host?.rooms||[]).map(room=>make('option',room.code+' · '+room.size+' 對 '+room.size+' · '+room.roundSeconds/60+' 分鐘',{value:room.code})));
    updatePrivateSeats();
  }
  hostSelect.onchange=updatePrivateRooms;roomSelect.onchange=updatePrivateSeats;
  if(cloudMode&&readCloudLease()?.features?.onlineRooms===true)new MutationObserver(async()=>{
    if(!dialog.open||client||session||privateConnecting)return;
    try{
      privateCatalog=await privateLanCatalog({brand:readCloudLease()?.brand,cloudOrigin:location.origin});
      hostSelect.replaceChildren(...privateCatalog.map(h=>make('option',new URL(h.origin).host,{value:h.id})));
      updatePrivateRooms();privateEntry.hidden=!privateCatalog.length;
    }catch{privateEntry.hidden=true;}
  }).observe(dialog,{attributeFilter:['open']});
  async function joinPrivate(){
    if(client||session||privateConnecting)return;
    privateConnecting=true;privateJoin.disabled=true;status('正在確認區網房主；若瀏覽器要求本機網路權限，請選允許…');
    const selection={host:hostSelect.value,room:roomSelect.value,seat:seatSelect.value};
    const abort=new AbortController();const cancel=()=>abort.abort();dialog.addEventListener('close',cancel,{once:true});
    try{
      await probePrivateLanHost({catalog:privateCatalog,selection,cloudOrigin:location.origin,signal:abort.signal});
      if(client||session||!dialog.open||abort.signal.aborted)return;
      status('正在驗證區網席位…');
      const socket=await openPrivateLan({catalog:privateCatalog,selection,
        lease:readCloudLease(),cloudOrigin:location.origin});
      if(client||session||!dialog.open){socket.close();return;}
      privateRoom=true;client=socket;lastPong=performance.now();lastPing=0;inputSender.reset();
      let admitted=false;
      const timeout=setTimeout(()=>socket.close(),5000);
      socket.addEventListener('message',event=>{
        if(socket!==client)return;
        let msg;try{msg=JSON.parse(event.data);}catch{return;}
        if(msg.type==='admitted'&&!admitted){
          admitted=true;clearTimeout(timeout);member=msg.id;status('已加入區網房間。');
        }else if(admitted&&msg.type==='lobby'){
          const before=lobby?.members.find(seat=>seat.id===member);
          const after=msg.members?.find(seat=>seat.id===member);
          lobby=msg;if(after&&before?.role!==after.role)onRole(after.role);render();
        }else if(admitted&&msg.type==='state')onState(msg.state);
        else if(admitted&&msg.type==='pong'){lastPong=performance.now();latency=Math.round(lastPong-lastPing);}
        else if(msg.type==='error')status(msg.message);
      });
      socket.addEventListener('close',()=>{
        clearTimeout(timeout);if(socket!==client)return;client=null;
        resetRoom();notifyRoom('區網連線已結束。請確認網路與授權，再重新選擇席位。');
        status(admitted?'區網連線已結束。':'區網席位驗證失敗或已被選取，請稍後重試。');
      });
    }catch(error){status(error.message);}
    finally{dialog.removeEventListener('close',cancel);privateConnecting=false;privateJoin.disabled=false;}
  }
  endpointInput.value = invitedEndpoint ?? (staticHost() ? read('room-endpoint', '') : '');
  advanced.open = Boolean(invitedEndpoint);
  $('lan-online-help').hidden = !canQuickCreate || cloudMode;
  if (cloudMode) { advanced.hidden = true; endpointInput.disabled = true; }
  if (roomCode.test(inviteCode ?? '')) codeInput.value = inviteCode.toUpperCase();
  $('lan-public-help').hidden = !staticHost() || configured;
  function updateEntry() {
    const remote = staticHost() && !configured && !advanced.open;
    $('lan-room-controls').hidden = remote;
    $('lan-practice').hidden = remote || cloudMode;
  }
  updateEntry();
  advanced.addEventListener('toggle', updateEntry);
  function setInviteQr(image, address, room) {
    image.hidden = !address;
    if (!address) { image.removeAttribute('src'); return; }
    const qr = new URL('/lan-invite.svg', location.origin);
    qr.searchParams.set('address', address);
    if (room) qr.searchParams.set('room', room);
    if (image.src !== qr.href) image.src = qr.href;
  }
  function updateHostShare() {
    const address = hostNetwork.value;
    $('lan-host-share').hidden = !address;
    directory.hidden = !address;
    $('lan-host-hint').hidden = Boolean(address) || cloudMode;
    $('lan-host-network-label').hidden = hostNetwork.options.length < 2;
    hostLink.value = address ? new URL('?lan=1', address).href : '';
    setInviteQr($('lan-host-qr'), address);
  }
  async function refreshRooms() {
    if (directoryPending || directory.hidden || !dialog.open || lobby || document.hidden) return;
    directoryPending = true;
    if (!directoryStatus.textContent) directoryStatus.textContent = '正在更新房間列表…';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const reply = await fetch('/lan-rooms', { signal: controller.signal });
      if (!reply.ok) throw new Error();
      const rooms = await reply.json();
      if (lobby) return;
      directoryStatus.textContent = rooms.length ? rooms.length + ' 間房可查看' : '目前沒有房間。建立房間後會自動出現在列表。';
      const key = JSON.stringify(rooms);
      if (key === renderedDirectory) return;
      renderedDirectory = key;
      $('lan-room-list').replaceChildren(...rooms.map(room => {
        const row = make('li');
        const info = make('div');
        const actions = make('div', '', { class: 'lan-room-actions' });
        const play = button('加入比賽', () => enter({ type: 'join', room: room.code, intent: 'play' }, true), { class: 'primary' });
        const watch = button('觀戰', () => enter({ type: 'join', room: room.code, intent: 'watch' }, true));
        play.disabled = !room.canPlay;
        watch.disabled = !room.canWatch;
        const stateName = { waiting: '等待開賽', playing: '比賽中', settling: '結算中', finished: '賽事已完成' }[room.status];
        info.append(make('strong', room.title || '房間 ' + room.code),
          make('small', (room.brushSeconds ? '刷分賽 ' + room.brushSeconds / 60 + ' 分鐘' :
            room.size + ' 對 ' + room.size + (room.competitive ? '' : ' 練習')) + ' · ' +
            stateName + ' · ' + room.online + ' 人在線' + (room.status === 'waiting' ? ' · ' + room.openSeats + ' 席可選' : '')));
        actions.append(play, watch);
        row.append(info, actions);
        return row;
      }));
    } catch {
      directoryStatus.textContent = '無法更新房間。請確認仍在同一個 Wi‑Fi，並從房主的區網入口重新開啟。';
      $('lan-room-list').replaceChildren();
      renderedDirectory = undefined;
    } finally {
      clearTimeout(timeout);
      directoryPending = false;
    }
  }
  hostNetwork.onchange = updateHostShare;
  $('lan-refresh').onclick = refreshRooms;
  if (!staticHost()) {
    new MutationObserver(async () => {
      if (!dialog.open || lobby) return;
      let addresses = [];
      try {
        const reply = await fetch('/lan-addresses');
        if (reply.ok) {
          const found = await reply.json();
          if (Array.isArray(found)) addresses = found;
        }
      } catch {}
      const selected = hostNetwork.value;
      hostNetwork.replaceChildren(...addresses.map(address => make('option', address, { value: address })));
      if (addresses.includes(selected)) hostNetwork.value = selected;
      updateHostShare();
      refreshRooms();
    }).observe(dialog, { attributeFilter: ['open'] });
    setInterval(refreshRooms, 3000);
  }
  async function copyLink(field) {
    try {
      await navigator.clipboard.writeText(field.value);
      status('已複製連結。');
    } catch {
      field.focus();
      field.select();
      status(document.execCommand?.('copy') ? '已複製連結。' : '已選取連結，請複製後分享。');
    }
  }
  $('lan-copy-host').onclick = () => copyLink(hostLink);
  $('lan-host-form').onsubmit = event => {
    event.preventDefault();
    const value = $('lan-host-url').value.trim();
    try {
      const address = new URL(value.includes('://') ? value : 'http://' + value);
      if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) throw new Error();
      if (address.origin === location.origin) throw new Error();
      if (!address.searchParams.has('room')) address.searchParams.set('lan', '1');
      location.assign(address.href);
    } catch {
      status('請貼上房主分享的完整邀請連結或區網網址。');
    }
  };
  const date = new Date();
  tournamentForm.elements.year.value = date.getFullYear();
  function updateEdition() {
    const kind = tournamentForm.elements.kind.value;
    const month = kind === 'month';
    const label = $('lan-edition-label');
    label.hidden = kind === 'year';
    label.querySelector('span').textContent = month ? '月份' : '季度';
    tournamentForm.elements.edition.replaceChildren(...Array.from({ length: month ? 12 : 4 }, (_, index) =>
      make('option', (index + 1) + (month ? ' 月' : ' 季'), { value: index + 1 })));
    tournamentForm.elements.edition.value = month ? date.getMonth() + 1 : Math.floor(date.getMonth() / 3) + 1;
  }
  tournamentForm.elements.kind.onchange = updateEdition;
  updateEdition();
  function renderBookmarks() {
    $('lan-saved-tournaments').hidden = hostedRooms || !bookmarks.length;
    savedChoice.replaceChildren(...bookmarks.map((entry, index) =>
      make('option', entry.title + ' · ' + entry.period + ' · ' + entry.room, { value: index })));
  }
  renderBookmarks();
  tournamentForm.onsubmit = event => {
    event.preventDefault();
    const data = new FormData(tournamentForm);
    enter({ type: 'create', tournament: {
      title: data.get('title'), kind: data.get('kind'), year: Number(data.get('year')), edition: Number(data.get('edition')),
      teams: data.get('teams').split(/\r?\n/).map(name => name.trim()).filter(Boolean),
    } });
  };
  $('lan-tournament-resume').onclick = () => {
    const entry = bookmarks[Number(savedChoice.value)];
    if (!entry || client || session) return;
    try {
      const target = roomEndpoint(entry.endpoint);
      connect(target, { type: 'join', room: entry.room, token: entry.token });
    } catch (problem) {
      status(problem.message);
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
    privateRoom=false;
    session = null;
    saveSession(null);
    member = null;
    lobby = null;
    shareAddresses = [];
    shareRoom = undefined;
    organizer = false;
    renderedEvent = undefined;
    render();
    if (!staticHost() && hostNetwork.options.length) {
      updateHostShare();
      refreshRooms();
    }
    onState(null);
  }
  function connect(target, packet) {
    clearTimeout(retryTimer);
    endpoint = target;
    const cloud = document.body.hasAttribute('data-cloud-accounts');
    let socket;
    try {
      socket = cloud ? new WebSocket(target, roomProtocol(readCloudLease(), target, location.origin)) : new WebSocket(target);
    } catch (error) { status(error.message); return; }
    client = socket;
    inputSender.reset();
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
        organizer = message.organizer === true;
        shareAddresses = Array.isArray(message.lanUrls) ? message.lanUrls : [];
        session = { endpoint: target, room: message.room, token: message.token, organizer };
        saveSession(session);
        send({ type: 'control', settings: settings() });
        notifyRoom();
        status('已加入房間。');
      } else if (message.type === 'lobby') {
        const before = lobby?.members?.find(seat=>seat.id===member);
        const after = message.members?.find(seat=>seat.id===member);
        lobby = message;
        if (after && (before?.role !== after.role || before?.team !== after.team)) onRole(after.role);
        if (organizer && lobby.tournament && !bookmarks.some(entry => entry.endpoint === endpoint && entry.room === lobby.room)) {
          const { title, period } = lobby.tournament;
          bookmarks = [{ ...session, title, period }, ...bookmarks];
          store('tournaments', bookmarks);
          renderBookmarks();
        }
        render();
        if (chooseSeatOnJoin) {
          chooseSeatOnJoin = false;
          $('seats').querySelector('button:not(:disabled)')?.focus();
        }
      } else if (message.type === 'state') {
        onState(message.state);
      } else if (message.type === 'pong') {
        lastPong = performance.now();
        latency = Math.round(lastPong - message.now);
      } else if (message.type === 'error') {
        if (joining && message.code === 'room-missing') {
          const explanation = '找不到房間，或房間已關閉。房主可重新開房，其他玩家請使用新的邀請連結。';
          if (session) notifyRoom(explanation);
          status(explanation);
        } else {
          status(message.message);
        }
        if (joining) {
          chooseSeatOnJoin = false;
          clearTimeout(timeout);
          client = null;
          socket.close();
          const guestRetry = message.code === 'seat-expired' && session && !session.organizer &&
            !bookmarks.some(entry => entry.endpoint === target && entry.room === packet.room);
          if (session) {
            resetRoom();
            if (message.code !== 'room-missing' && !guestRetry) notifyRoom(message.message);
          }
          if (guestRetry) {
            connect(target, { type: 'join', room: packet.room });
            return;
          }
          if (message.code === 'seats-unavailable') refreshRooms();
        }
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
        notifyRoom('此席位已在另一個分頁接續。');
        status('此席位已在另一個分頁接續。');
        return;
      }
      render();
      if (!session) {
        chooseSeatOnJoin = false;
        status('無法連到房間服務。請確認網路連線，或請房主重新分享邀請連結。');
        return;
      }
      const reconnecting = '連線中斷，正在重連。飛手席位暫時保留。';
      notifyRoom(reconnecting);
      status(reconnecting);
      const delay = Math.min(10000, 1000 * 2 ** Math.min(attempts++, 4));
      retryTimer = setTimeout(rejoin, delay);
    });
  }
  function rejoin() {
    if (session) connect(session.endpoint, { type: 'join', room: session.room, token: session.token });
  }
  function enter(packet, fromDirectory = false) {
    if (client || session || privateConnecting) return;
    try {
      const external = !cloudMode && !fromDirectory && advanced.open ? endpointInput.value.trim() : '';
      const target = roomEndpoint(external);
      if (staticHost()) store('room-endpoint', external);
      chooseSeatOnJoin = packet.intent === 'play';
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
    if (cloudMode) {
      const edition = readCloudLease()?.brand;
      if (['league', 'creator'].includes(edition)) link.searchParams.set('edition', edition);
    }
    if (!sameServer && !(configured && endpoint === roomEndpoint(''))) link.searchParams.set('server', endpoint);
    inviteInput.value = link.href;
    setInviteQr(qrImage, address, lobby.room);
    $('lan-share-copy').textContent = cloudMode ? '將連結傳給受邀玩家；使用同版本已開通雲端對戰的帳號即可選擇席位。' : address ? '請玩家連上同一個 Wi‑Fi，再掃描或開啟連結。' :
      '將連結傳給受邀玩家；知道連結或房間代碼的人可加入。';
  }
  addressChoice.onchange = updateInvite;
  fixtureChoice.onchange = () => send({ type: 'select-fixture', id: Number(fixtureChoice.value) });
  function renderEvent(event, fixture, host, online, locked) {
    $('lan-event').hidden = !event;
    if (!event) return;
    const key = JSON.stringify([event, fixture?.id, lobby.currentFixture, host, online, locked]);
    if (renderedEvent === key) return;
    renderedEvent = key;
    const label = game => game.teams.map(index => event.teams[index]).join(' 對 ');
    const unplayed = event.fixtures.filter(game => !game.result);
    $('lan-event-title').textContent = event.title + ' · ' + tournamentKinds[event.kind] + ' · ' + event.period;
    $('lan-event-progress').textContent = (event.fixtures.length - unplayed.length) + '/' + event.fixtures.length + ' 場已完成 · ' +
      (fixture ? (lobby.currentFixture ? '本場 ' : '待開賽 ') + label(fixture) : '賽事已完成');
    $('lan-fixture-label').hidden = !host || !unplayed.length;
    fixtureChoice.disabled = !online || locked;
    fixtureChoice.replaceChildren(...unplayed.map(game => make('option',
      '第 ' + game.round + ' 輪 · ' + label(game), { value: game.id })));
    if (fixture) fixtureChoice.value = fixture.id;
    $('lan-fixtures').replaceChildren(...event.fixtures.map(game => make('li',
      '第 ' + game.round + ' 輪 · ' + label(game) + ' · ' + (game.result ?
        game.result.wins.join('－') + ' 局（' + game.result.sets.map(score => score.join('－')).join('、') + '）' :
        game.id === lobby.currentFixture ? '進行中' : '待賽'))));
    $('lan-standings').replaceChildren(...tournamentStandings(event).map(row => {
      const tr = make('tr');
      tr.append(...[row.rank, row.team, row.played, row.won, row.lost, row.setDiff, row.goalDiff].map(value => make('td', value)));
      return tr;
    }));
  }
  function render() {
    cancelReconnect.hidden = !session || client?.readyState === WebSocket.OPEN && Boolean(member);
    $('lan-entry').hidden = Boolean(lobby);
    $('lan-lobby').hidden = !lobby;
    share.hidden=privateRoom;
    if (!lobby) return;
    const host = lobby.hostId === member;
    const own = lobby.members.find(seat => seat.id === member);
    const online = client?.readyState === WebSocket.OPEN;
    const event = lobby.tournament;
    const fixture = event?.fixtures.find(game => game.id === (lobby.currentFixture ?? lobby.nextFixture));
    const locked = lobby.running || Boolean(lobby.currentFixture) || Boolean(event && !fixture);
    const brush = Boolean(lobby.brushSeconds);
    const signedIn = lobby.members.filter(seat => seat.online && (brush ? seat.id === lobby.hostId : seat.team !== null));
    const ready = signedIn.filter(seat => seat.ready).length;
    const oldHost = lobby.competitive && !event && typeof lobby.fillAI !== 'boolean';
    const fillAI = lobby.fillAI === true && !event;
    const aiSeats = lobby.size * 2 - signedIn.length;
    const needsFullRoster = lobby.requiresFullRoster === true || lobby.competitive && !fillAI;
    const enoughPlayers = ready > 0 && ready === signedIn.length && (brush || !needsFullRoster || aiSeats === 0);
    $('lan-room').textContent = (privateRoom?'區網房間（非排名） ':'房間 ') + lobby.room + ' · ' + (brush ? '刷分賽 ' + lobby.brushSeconds / 60 + ' 分鐘' :
      lobby.size + ' 對 ' + lobby.size + (lobby.competitive ? ' 對戰' : ' 練習') + (lobby.roundSeconds ? ' · 每局 ' + lobby.roundSeconds / 60 + ' 分鐘' : '')) + ' · 真人已準備 ' + ready + '/' + signedIn.length;
    if (shareRoom !== lobby.room) {
      shareRoom = lobby.room;
      share.open = host;
      $('lan-match-settings').open = false;
      addressChoice.replaceChildren(...shareAddresses.map(address => make('option', address, { value: address })));
      if (shareAddresses.includes(hostNetwork.value)) addressChoice.value = hostNetwork.value;
      $('lan-address-label').hidden = shareAddresses.length < 2;
      if(!privateRoom)updateInvite();
    }
    $('lan-ready').textContent = own?.ready ? '取消準備' : '準備';
    renderEvent(event, fixture, host, online, locked);
    $('lan-ready').hidden = brush && !host;
    $('lan-ready').disabled = !online || (brush ? !host : own?.team == null) || locked;
    $('lan-watch').hidden = brush || privateRoom;
    $('lan-watch').disabled = !online || own?.team == null || locked;
    $('lan-start').hidden = !host;
    $('lan-start').textContent = event ? '開始這場賽事' : '開始比賽';
    $('lan-start').disabled = !online || locked || !enoughPlayers;
    $('lan-rank-status').hidden = !lobby.ranked;
    if (lobby.ranked) $('lan-rank-status').textContent = {pending:'排名賽計分待確認',recorded:'排名結果已記錄','void-disconnect':'排名不計分：有飛手斷線或授權失效','same-pair-today':'排名不計分：今天已遇過相同隊伍','daily-cap':'排名不計分：每日場次已達上限',ineligible:'排名不計分：不符資格'}[lobby.rankStatus] || '排名賽 · 限全真人';
    $('lan-ai-setting').hidden = privateRoom || brush || !host || Boolean(event) || !lobby.competitive && !lobby.selectableFormat || oldHost;
    fillAIControl.checked = fillAI;
    fillAIControl.disabled = !online || locked || lobby.ranked;
    const aiNotice = brush ? '房主操控唯一一台得分手，其他玩家可觀戰。' :
      oldHost ? '房主服務版本較舊。請房主更新並重新啟動服務，再建立房間使用 AI 補位。' :
      fillAI ? '開賽時由 AI 補 ' + aiSeats + ' 席。' : needsFullRoster ? lobby.selectableFormat ? '須有 ' + lobby.size * 2 + ' 名真人入席。' : '須有六名真人入席。' : '';
    const readyNotice = !signedIn.length ? '請先選擇飛手席位。' :
      ready < signedIn.length ? '等待 ' + (signedIn.length - ready) + ' 位飛手按「準備」。' :
      enoughPlayers ? host ? '可以開始比賽。' : '等待房主開始比賽。' : '';
    $('lan-ai-status').textContent = locked ? '' : [aiNotice, readyNotice].filter(Boolean).join(' ');
    $('lan-return').hidden = !lobby.hasMatch;
    $('lan-match-settings').hidden = !host || cloudMode;
    $('lan-cloud-lobby-format').hidden = !host || !cloudMode || !lobby.selectableFormat || brush;
    if (cloudMode && lobby.selectableFormat) {
      lobbySize.value = String(lobby.size);
      lobbyTime.value = String(lobby.roundSeconds);
      lobbySize.disabled = lobbyTime.disabled = !online || locked;
    }
    for (const input of $('room-options').querySelectorAll('select')) input.disabled = !online || locked;
    const size = $('room-size');
    size.value = lobby.size;
    size.disabled ||= lobby.competitive;
    const format = $('room-brush');
    format.value = String(lobby.brushSeconds ?? 0);
    format.disabled ||= Boolean(event) || typeof lobby.brushSeconds !== 'number';
    $('seats').hidden = brush;
    if (!brush) $('seats').replaceChildren(...[0, 1].map(team => {
      const group = make('div');
      group.append(make('h3', fixture ? TEAM_NAMES[team] + ' · ' + event.teams[fixture.teams[team]] : TEAM_NAMES[team]));
      for (const role of rolesFor(lobby.size)) {
        const seat = lobby.members.find(candidate => candidate.team === team && candidate.role === role);
        const label = ROLE_NAMES[role] + ' · ' + (seat ?
          (seat.id === member ? '你' : seat.id) + (seat.online ? seat.ready ? ' ✓' : '' : ' · 離線') :
          fillAI && !locked ? 'AI 候補' : '空位');
        const choose = button(label, () => send({ type: 'seat', team, role }), { 'aria-pressed': String(seat?.id === member) });
        choose.disabled = privateRoom || !online || locked || Boolean(seat && seat.id !== member);
        group.append(choose);
      }
      return group;
    }));
  }
  $('lan-create').onclick = () => enter(createRoom());
  $('lan-create-practice').onclick = () => enter({ type: 'create', size: Number($('lan-size').value) });
  $('lan-join-form').onsubmit = event => {
    event.preventDefault();
    const room = codeInput.value.trim().toUpperCase();
    if (roomCode.test(room)) enter({ type: 'join', room });
  };
  $('lan-invite').onclick = () => { if (lobby) copyLink(inviteInput); };
  $('lan-watch').onclick = () => send({ type: 'seat', team: null });
  $('lan-ready').onclick = () => send({ type: 'ready' });
  $('lan-start').onclick = () => send(cloudMode ? { type: 'start' } : { type: 'start', ...options() });
  const updateCloudFormat = () => send({ type: 'room-format', size: Number(lobbySize.value), roundSeconds: Number(lobbyTime.value) });
  lobbySize.onchange = lobbyTime.onchange = updateCloudFormat;
  fillAIControl.onchange = () => send({ type: 'fill-ai', enabled: fillAIControl.checked });
  function leaveRoom() {
    if(!privateRoom)send({ type: 'leave' });
    const socket = client;
    client = null;
    socket?.close();
    clearTimeout(retryTimer);
    resetRoom();
    notifyRoom();
    status('已離開房間。');
    dialog.close();
  }
  $('lan-leave').onclick = leaveRoom;
  cancelReconnect.onclick = leaveRoom;
  return {
    get id() { return member; },
    get online() { return client?.readyState === WebSocket.OPEN && Boolean(member); },
    get latency() { return latency; },
    get inRoom() { return Boolean(member||session||client); },
    leave: leaveRoom,
    restore() {
      const old = savedSession();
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
          codeInput.value = old.room;
          if (!dialog.open) dialog.showModal();
          rejoin();
        } catch {
          session = null;
          saveSession(null);
        }
      } else if (codeInput.value && canQuickCreate && !invitedEndpoint) {
        enter({ type: 'join', room: codeInput.value });
      }
    },
    size(size) { if(!privateRoom)send({ type: 'size', size }); },
    brush(seconds) { if(!privateRoom)send({ type: 'brush-format', seconds }); },
    act(action) { send({ type: 'action', action }); },
    requestTrace(goalId, requestId) { if(!privateRoom)send({ type: 'trace', goalId, requestId }); },
    requestSummary() { if(!privateRoom)send({ type: 'summary' }); },
    updateControls() { if(!privateRoom)send({ type: 'control', settings: settings() }); },
    tick(now, input) {
      if (!member || client?.readyState !== WebSocket.OPEN) return;
      if (now - lastPong > 12000) { client.close(); return; }
      if (now - lastPing > 1300) { lastPing = now; send(privateRoom?{type:'ping'}:{ type: 'ping', now }); }
      if (input && lobby?.running &&
          (lobby.brushPilotId ? lobby.brushPilotId === member : lobby.members.some(seat => seat.id === member && seat.team !== null)) &&
          inputSender.shouldSend(now, input, client.bufferedAmount)) send({ type: 'input', input });
    },
  };
}
