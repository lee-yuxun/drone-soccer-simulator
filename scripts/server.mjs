import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import qrcode from 'qrcode-generator';
import { WebSocket, WebSocketServer } from 'ws';
import { doAction, gameCreate, snapshot, tickGame } from '../src/sim/game.js';
import { clamp, neutral } from '../src/sim/flight.js';
import { profiles, rolesFor, STEP } from '../src/sim/config.js';
import { createTournament, recordTournamentResult } from '../src/sim/tournament.js';
import { loadTournaments, organizerKey } from './tournament-store.mjs';
import { createAccess } from './access.mjs';
import { createCloudAccess } from './cloud-access.mjs';
import { createLeagueStandings, pilotId } from './league-standings.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.SIM_PORT ?? process.env.PORT ?? 8766);
const lan = process.argv.includes('--lan');
const host = process.env.SIM_HOST ?? (lan ? '0.0.0.0' : '127.0.0.1');
const hostingOrigin = process.env.RENDER_EXTERNAL_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '');
const originValue = process.env.SIM_PUBLIC_ORIGIN || (process.env.SIM_ONLINE_ROOMS === '1' ? hostingOrigin : '');
const publicOrigin = originValue && new URL(originValue);
const managed = process.env.SIM_ADMIN_TOKEN !== undefined;
const deviceLicenses = process.env.SIM_DEVICE_LICENSES === '1';
if (deviceLicenses && (process.env.SIM_BROWSER_LICENSE_QA !== '1' || process.env.NODE_ENV === 'production' ||
    lan || publicOrigin || !['127.0.0.1', 'localhost', '::1'].includes(host))) {
  throw Error('瀏覽器綁定只限本機 QA，不可部署或用於正式授權。');
}
if (deviceLicenses && !managed) throw Error('開啟授權測試時需要設定 SIM_ADMIN_TOKEN。');
const onlineRooms = process.env.SIM_ONLINE_ROOMS === '1';
const cloudAccounts = process.env.SIM_CLOUD_ACCOUNTS === '1';
const cloudLoopbackQA = process.env.SIM_CLOUD_LOOPBACK_QA === '1' && process.env.NODE_ENV !== 'production' &&
  ['127.0.0.1', 'localhost'].includes(host) && ['127.0.0.1', 'localhost'].includes(publicOrigin?.hostname);
if (cloudAccounts && (onlineRooms || lan || managed || deviceLicenses || !publicOrigin ||
    (publicOrigin.protocol !== 'https:' && !(cloudLoopbackQA && publicOrigin.protocol === 'http:')) ||
    publicOrigin.href !== publicOrigin.origin + '/')) {
  throw Error('帳號雲端候選版使用獨立 HTTPS 網域，不得與原本 LAN、公開或設備授權模式混用。');
}
if (onlineRooms && (lan || managed || !publicOrigin || publicOrigin.protocol !== 'https:' ||
    publicOrigin.href !== publicOrigin.origin + '/')) {
  throw Error('公開一鍵開房必須使用 HTTPS 的 SIM_PUBLIC_ORIGIN，且不能同時使用 --lan 或帳號服務。');
}
if (managed && (publicOrigin ? publicOrigin.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/' :
    !['127.0.0.1', 'localhost', '::1'].includes(host))) {
  throw Error('公開的帳號服務必須設定 SIM_PUBLIC_ORIGIN=https://你的網域，並以 HTTPS 代理轉送。');
}
function integerSetting(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw Error(name + ' must be an integer from ' + min + ' to ' + max);
  }
  return value;
}
const maxRooms = integerSetting('SIM_MAX_ROOMS', (onlineRooms || cloudAccounts) ? 10 : 30, 1, 100);
const maxMatches = integerSetting('SIM_MAX_ACTIVE_MATCHES', (onlineRooms || cloudAccounts) ? Math.min(5, maxRooms) : maxRooms, 1, maxRooms);
const maxSockets = integerSetting('SIM_MAX_CONNECTIONS', (onlineRooms || cloudAccounts) ? 80 : 200, 6, 500);
const maxRoomMembers = integerSetting('SIM_MAX_ROOM_MEMBERS', (onlineRooms || cloudAccounts) ? 12 : 20, 6, 20);
const metricsSeconds = integerSetting('SIM_METRICS_INTERVAL_SECONDS', (onlineRooms || cloudAccounts) ? 60 : 0, 0, 3600);

const access = managed ? createAccess({ adminToken: process.env.SIM_ADMIN_TOKEN, origin: publicOrigin?.origin,
  secure: Boolean(publicOrigin), deviceLicenses, releaseVersion: process.env.SIM_RELEASE_VERSION, path: resolve(process.env.SIM_ACCOUNT_FILE ?? resolve(root, 'data/accounts.json')) }) : null;
const cloudWorkbench = cloudAccounts && (cloudLoopbackQA || process.env.SIM_CLOUD_OPERATOR_WORKBENCH === '1');
const cloud = cloudAccounts ? createCloudAccess({ origin: publicOrigin.origin,
  secure: publicOrigin.protocol === 'https:', clientId: process.env.SIM_GOOGLE_CLIENT_ID,
  operatorTokens: { league: process.env.SIM_LEAGUE_OPERATOR_TOKEN, creator: process.env.SIM_CREATOR_OPERATOR_TOKEN },
  legacyAdmin: cloudLoopbackQA && process.env.SIM_CLOUD_LEGACY_ADMIN_QA === '1',
  operatorWorkbench: cloudWorkbench, operatorConfig: process.env.SIM_CLOUD_OPERATORS_JSON, loopbackQA: cloudLoopbackQA,
  path: resolve(process.env.SIM_CLOUD_ACCOUNT_FILE ?? resolve(root, 'data/cloud-accounts.json')) }) : null;
const league = cloud ? createLeagueStandings(resolve(process.env.SIM_LEAGUE_RESULTS_FILE ?? resolve(root,'data/league-results.json'))) : null;
const allowedOrigins = new Set((process.env.SIM_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean));
const tournaments = loadTournaments(resolve(process.env.SIM_TOURNAMENT_FILE ?? resolve(root, 'data/tournaments.json')));
const files = /.(?:html|js|css|glb|mp3|md)$/;
const voiceAsset = /^\/src\/sim\/voices\/(?:zh-TW|nan-TW|en|vi)\.mp3$/;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.md': 'text/plain; charset=utf-8' };

let lanDiscoveryWarned = false;
function lanUrls(preferredAddress) {
  if (access && publicOrigin) return [publicOrigin.href];
  const urls = new Set();
  const localPort = server.address().port;
  let adapters;
  try {
    adapters = networkInterfaces();
  } catch {
    // Interface enumeration can be denied in restricted environments.
    if (!lanDiscoveryWarned) {
      lanDiscoveryWarned = true;
      console.warn('無法自動取得區網位址。房主可繼續使用本機，其他玩家請向房主索取實際區網網址。');
    }
    return [];
  }
  const interfaces = Object.entries(adapters).flatMap(([name, entries]) => entries
    .filter(info => info.family === 'IPv4' && !info.internal).map(info => ({ name, address: info.address })));
  const privateAddress = address => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address);
  const rank = ({ name, address }) => address === preferredAddress ? 4 :
    Number(privateAddress(address)) + (/^(?:en\d|eth|wl)/i.test(name) ? 2 : 0);
  for (const { address } of interfaces.sort((a, b) => rank(b) - rank(a))) {
    urls.add('http://' + address + ':' + localPort + '/');
  }
  return [...urls];
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname);
    if ((onlineRooms || access || cloud) && publicOrigin && path !== '/healthz' && req.headers.host !== publicOrigin.host) {
      return res.writeHead(421).end();
    }
    if (cloud && path !== '/healthz') {
      res.setHeader('Cache-Control', 'no-store');
      if (path === '/api/cloud/league/standings') {
        if (req.method !== 'GET' || !cloud.canLoad(req,'league') || !cloud.canPlayRooms(req)) return res.writeHead(403).end();
        res.writeHead(200, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
        return res.end(JSON.stringify({...league.standings(),myPilotId:pilotId(cloud.currentAccountId(req))}));
      }
      if (path.startsWith('/api/cloud/')) return await cloud.route(req, res, path);
      if (path === '/') return res.writeHead(303, { Location: '/cloud-lobby.html' + url.search }).end();
      const lobbyResource = ['/cloud-lobby.html', '/src/sim/cloud-lobby.js', '/src/sim/cloud-lobby.css', '/src/sim/locale.js', '/src/sim/locale-strings.js', '/src/sim/locale-product-strings.js', '/src/sim/voice-pack.js', '/src/sim/voice-pack-data.js', '/src/sim/school-ui.js', '/src/sim/brand-course.js', '/src/sim/voices/nan-TW.mp3', '/src/sim/voices/README.md'].includes(path) ||
        cloudWorkbench && ['/cloud-operator.html', '/src/sim/cloud-operator.js'].includes(path);
      if (!cloudWorkbench && ['/cloud-operator.html', '/src/sim/cloud-operator.js'].includes(path)) return res.writeHead(404).end();
      const entry = ['/index.html', '/models.html'].includes(path);
      const edition = url.searchParams.get('edition');
      if (path === '/models.html' && edition !== 'creator') return res.writeHead(303, {Location:'/cloud-lobby.html'}).end();
      if (!lobbyResource && (entry && !['league','creator'].includes(edition) || !cloud.canLoad(req, entry ? edition : undefined))) {
        if (entry) return res.writeHead(303, { Location: '/cloud-lobby.html' + url.search }).end();
        return res.writeHead(401).end();
      }
    }
    if (access && path !== '/healthz') {
      res.setHeader('Cache-Control', 'no-store');
      if (path.startsWith('/api/access/') || path.startsWith('/api/admin/')) {
        return await access.route(req, res, path);
      }
      if (!['/login.html', '/admin.html', '/src/sim/access-ui.js', '/src/sim/style.css'].includes(path) &&
          !(deviceLicenses && path === '/product.html') &&
          !access.canLoad(access.token(req))) {
        if (path === '/' || path === '/index.html' || path === '/models.html') {
          return res.writeHead(303, { Location: '/login.html?' + new URLSearchParams({ next: path + url.search }) }).end();
        }
        return res.writeHead(401).end();
      }
    }
    if (req.method === 'GET' && path === '/lan-addresses') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(lan ? lanUrls(req.socket.localAddress) : []));
      return;
    }
    if (lan && req.method === 'GET' && path === '/lan-rooms') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify([...rooms.values()].map(roomListing).filter(room => room.online > 0)));
      return;
    }
    if (lan && req.method === 'GET' && path === '/lan-invite.svg') {
      const address = url.searchParams.get('address');
      const room = url.searchParams.get('room');
      if (!lanUrls().includes(address) || (room !== null && !(rooms.has(room) || tournaments.get(room)))) {
        res.writeHead(404).end();
        return;
      }
      const invite = new URL(address);
      if (room !== null) invite.searchParams.set('room', room);
      else invite.searchParams.set('lan', '1');
      const qr = qrcode(0, 'M');
      qr.addData(invite.href);
      qr.make();
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(qr.createSvgTag({ scalable: true }));
      return;
    }
    if (path === '/healthz' && ['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : 'ok\n');
      return;
    }
    const authPage = access && ['/login.html', '/admin.html'].includes(path);
    const cloudLobby = cloud && (path === '/cloud-lobby.html' || cloudWorkbench && path === '/cloud-operator.html');
    const publicPaths = /^(?:\/(?:index|models|product)\.html|\/(?:src|assets)\/[^.]+\.(?:js|css|glb)|\/node_modules\/three\/(?:build|src|examples\/jsm)\/.+\.js)$/;
    const route = path === '/' ? '/index.html' : path;
    if (!files.test(route) || !authPage && !cloudLobby && !publicPaths.test(route) && !voiceAsset.test(route) && route !== '/src/sim/voices/README.md' || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    const file = resolve(root, '.' + route);
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) {
      res.writeHead(404).end();
      return;
    }
    if (((access || onlineRooms || cloud) && ['/index.html', '/models.html'].includes(route)) ||
        (deviceLicenses && (authPage || route === '/product.html'))) {
      const html = (await readFile(file, 'utf8')).replace('<body>', cloud ? '<body data-cloud-accounts' + (cloud.canPlayRooms(req) ? ' data-online-rooms' : '') + '>' : onlineRooms ? '<body data-online-rooms>' : deviceLicenses ? '<body data-managed data-device-licenses>' : '<body data-managed>');
      res.writeHead(200, { 'Content-Type': types['.html'], 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : html);
    }
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Length': info.size,
      'Cache-Control': access || cloud ? 'no-store' : 'no-cache', 'X-Content-Type-Options': 'nosniff',
      ...(authPage ? { 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" } : {}),
      ...(cloudWorkbench && path === '/cloud-operator.html' ? {'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'} : {}) });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch {
    if (!res.headersSent && req.url?.startsWith('/api/') && (access || cloud)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '無法處理資料，請檢查輸入或聯絡管理員。' }));
    }
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});

// State packets contain repeated field/aircraft keys. On the hosted service compress
// snapshots for browsers that negotiate it, but keep compression contexts short-lived.
const compressState = process.env.SIM_COMPRESS_STATE === '1';
const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192,
  perMessageDeflate: compressState && {
    threshold: 1024, concurrencyLimit: 12, serverNoContextTakeover: true, clientNoContextTakeover: true,
    zlibDeflateOptions: { level: 1 },
  },
});
const rooms = new Map();
const runningMatches = () => [...rooms.values()].filter(room => room.game && room.game.phase !== 'finished').length;
const counts = { roomsRejected: 0, matchesRejected: 0, connectionsRejected: 0, fullRoomsRejected: 0,
  stateFrames: 0, stateBytes: 0, slowFramesSkipped: 0 };
if (metricsSeconds) {
  const delays = monitorEventLoopDelay({ resolution: 20 });
  delays.enable();
  let windowStart = performance.now(), cpuStart = process.cpuUsage();
  setInterval(() => {
    const time = performance.now(), cpu = process.cpuUsage(cpuStart);
    if (rooms.size || sockets.clients.size || Object.values(counts).some(Boolean)) {
      console.log(JSON.stringify({ event: 'room-capacity', seconds: Math.round((time - windowStart) / 100) / 10,
        rooms: rooms.size, activeMatches: runningMatches(), connections: sockets.clients.size,
        limits: { maxRooms, maxMatches, maxSockets, maxRoomMembers },
        eventLoopP95Ms: Math.round(delays.percentile(95) / 1e5) / 10,
        rssMiB: Math.round(process.memoryUsage.rss() / 1048576),
        oneCpuPercent: Math.round((cpu.user + cpu.system) / Math.max(1, time - windowStart) / 10),
        ...counts }));
    }
    windowStart = time; cpuStart = process.cpuUsage();
    delays.reset();
    for (const key of Object.keys(counts)) counts[key] = 0;
  }, metricsSeconds * 1000).unref();
}
const code = length => randomBytes(length).toString('hex').toUpperCase();
const send = (socket, value) => {
  if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 512_000) socket.send(JSON.stringify(value));
};
const error = (socket, message, code) => send(socket, { type: 'error', message, code });
const publicSeat = ({ id, team, role, ready, socket }) => ({ id, team, role, ready, online: Boolean(socket) });
const firstPending = event => event.fixtures.find(fixture => !fixture.result)?.id ?? null;
const makeTournamentRoom = record => ({
  code: record.code, size: 3, competitive: true, members: new Map(), created: Date.now(),
  hostId: record.organizer.id, record, nextFixture: firstPending(record.event), currentFixture: null,
});
function roomListing(room) {
  const seats = [...room.members.values()];
  const online = seats.filter(member => member.socket).length;
  const running = Boolean(room.game && room.game.phase !== 'finished');
  const closed = Boolean(room.record && room.nextFixture === null);
  const openSeats = room.brushSeconds ? 0 : room.size * 2 - seats.filter(member => member.team !== null).length;
  const roomAvailable = seats.length < maxRoomMembers;
  return {
    code: room.code, title: room.record?.event.title ?? '', size: room.size, competitive: room.competitive,
    online, openSeats, ...(room.brushSeconds ? { brushSeconds: room.brushSeconds } : {}),
    status: running ? 'playing' : room.currentFixture ? 'settling' : closed ? 'finished' : 'waiting',
    canPlay: roomAvailable && !running && !room.currentFixture && !closed && openSeats > 0, canWatch: roomAvailable,
  };
}
const lobby = room => {
  const packet = { type: 'lobby', room: room.code, size: room.size, competitive: room.competitive, hostId: room.hostId,
    fillAI: room.fillAI === true && !room.brushSeconds,
    ...(room.brand ? { roundSeconds: room.roundSeconds, ranked: room.ranked === true, rankStatus: room.rankedMatch?.status ?? null, selectableFormat: true, requiresFullRoster: room.fillAI === false } : {}),
    brushSeconds: room.brushSeconds ?? 0,
    brushPilotId: room.game?.soloBrush ? room.game.pilotId : null,
    running: Boolean(room.game && room.game.phase !== 'finished'), hasMatch: Boolean(room.game),
    tournament: room.record?.event ?? null, nextFixture: room.nextFixture, currentFixture: room.currentFixture,
    members: [...room.members.values()].map(publicSeat) };
  for (const member of room.members.values()) send(member.socket, packet);
};

server.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin;
  const sameOrigin = !origin || origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host;
  const accessToken = access?.token(req);
  if (req.url !== '/room' || (!sameOrigin && !allowedOrigins.has(origin)) ||
      onlineRooms && (req.headers.host !== publicOrigin.host || !origin || origin !== publicOrigin.origin && !allowedOrigins.has(origin)) ||
      access && (!sameOrigin || publicOrigin && req.headers.host !== publicOrigin.host || !access.valid(accessToken)) ||
      cloud && (req.headers.host !== publicOrigin.host || origin !== publicOrigin.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.end();
    return;
  }
  if (sockets.clients.size >= maxSockets) {
    counts.connectionsRejected++;
    socket.end('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 15\r\nConnection: close\r\n\r\n');
    return;
  }
  const cloudClaim = cloud?.claimRoom(req);
  if (cloud && !cloudClaim) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  if (cloudClaim) socket.once('close', () => cloud.releaseRoom(cloudClaim));
  sockets.handleUpgrade(req, socket, head, ws => {
    ws.cloudClaim = cloudClaim;
    ws.localAddress = req.socket.localAddress;
    ws.accessToken = accessToken;
    sockets.emit('connection', ws);
  });
});

function addPlayer(socket, room, token, initialSeat = {}) {
  let restored = token && [...room.members.values()].find(member => member.token === token);
  const organizer = room.record?.organizer;
  if (cloud && restored && restored.accountId !== socket.cloudClaim.accountId) return error(socket, '無權使用此席位。', 'seat-forbidden');
  if (cloud && !token) restored = [...room.members.values()].find(member => member.accountId === socket.cloudClaim.accountId);
  if (!restored && organizer && typeof token === 'string' && organizerKey(token) === organizer.key) {
    restored = { id: organizer.id, token, team: null, role: null, ready: false };
  }
  if (token && !restored) return error(socket, '席位保留時間已過，請重新加入。', 'seat-expired');
  if (!restored && room.members.size >= maxRoomMembers) {
    counts.fullRoomsRejected++;
    return error(socket, '此房間人數已滿。請等空位或請房主另開房間。', 'room-full');
  }
  const id = restored?.id ?? 'P-' + code(3);
  const member = restored ?? { id, token: code(16), team: null, role: null, ready: false, ...initialSeat,
    ...(cloud ? { accountId: socket.cloudClaim.accountId } : {}) };
  const oldSocket = member.socket;
  if (oldSocket && oldSocket !== socket && room.rankedMatch?.status === 'pending' && room.game?.phase !== 'finished' && room.rankedMatch.ids.includes(member.id)) room.rankedMatch.status = 'void-disconnect';
  member.socket = socket;
  member.away = null;
  oldSocket?.close(4001, 'reconnected');
  room.members.set(id, member);
  socket.room = room;
  socket.player = member;
  if (!room.hostId) room.hostId = id;
  send(socket, { type: 'joined', id, room: room.code, token: member.token,
    lanUrls: lan ? lanUrls(socket.localAddress) : [], organizer: organizer?.id === id });
  lobby(room);
}

function leave(socket, deliberate) {
  const { room, player } = socket;
  if (!room || player.socket !== socket) return;
  if (room.rankedMatch && room.game?.phase !== 'finished' && room.rankedMatch.ids.includes(player.id)) room.rankedMatch.status = 'void-disconnect';
  socket.room = undefined;
  socket.player = undefined;
  player.input = neutral();
  player.socket = null;
  player.away = Date.now();
  if (deliberate) {
    player.token = null;
    room.members.delete(player.id);
    const drone = room.game?.drones.find(drone => drone.id === player.id);
    if (drone && room.game.soloBrush) drone.armed = false;
    else if (drone) { drone.ai = true; drone.active = true; }
  }
  if (deliberate && !room.record && room.members.size === 0 && !(room.rankedMatch?.status === 'pending' && room.game?.phase === 'finished')) { rooms.delete(room.code); return; }
  if (!room.record && room.hostId === player.id) {
    room.hostId = [...room.members.values()].find(member => member.socket)?.id ?? null;
  }
  lobby(room);
}

function limitedSettings(raw) {
  const number = (key, fallback, lo, hi) => Number.isFinite(raw?.[key]) ? clamp(raw[key], lo, hi) : fallback;
  return { sensitivity: number('sensitivity', 1, .4, 1.8), tilt: number('tilt', 34, 15, 45),
    thrust: number('thrust', 1, .7, 1.4), damping: number('damping', 1, .5, 1.7),
    stabilize: raw?.stabilize !== false };
}

function handle(socket, msg) {
  if (msg.type === 'ping') return send(socket, { type: 'pong', now: msg.now });
  if (msg.type === 'create' && !socket.room) {
    if (rooms.size >= maxRooms) {
      counts.roomsRejected++;
      return error(socket, '房間數量已滿，請稍後重試。', 'room-capacity');
    }
    if ((onlineRooms || cloud) && msg.tournament) return error(socket, '公開房間只支援一般對戰；賽事請使用原有主辦端。');
    let roomCode;
    do roomCode = code((onlineRooms || cloud) ? 8 : 2); while (rooms.has(roomCode) || tournaments.get(roomCode));
    if (msg.tournament) {
      let event;
      try { event = createTournament(msg.tournament); } catch (problem) { return error(socket, problem.message); }
      const token = code(16);
      const record = { code: roomCode, event, organizer: { id: 'P-' + code(3), key: organizerKey(token) } };
      try { tournaments.save(record); } catch {
        return error(socket, '無法儲存賽事，請房主檢查伺服器的資料目錄。');
      }
      const room = makeTournamentRoom(record);
      rooms.set(room.code, room);
      return addPlayer(socket, room, token);
    }
    const competitive = cloud ? socket.cloudClaim.brand === 'league' : msg.competitive === true;
    if (cloud && (msg.size !== undefined && ![3, 5].includes(msg.size) ||
        msg.roundSeconds !== undefined && ![60, 120, 180].includes(msg.roundSeconds) ||
        msg.fillAI !== undefined && typeof msg.fillAI !== 'boolean')) {
      return error(socket, '請選擇 3 對 3 或 5 對 5，以及每局 1、2 或 3 分鐘。', 'invalid-format');
    }
    const size = (cloud || !competitive) && msg.size === 5 ? 5 : 3;
    const ranked = msg.ranked === true;
    if (ranked && (!cloud || !socket.cloudClaim.features.competitiveRooms || msg.fillAI !== false)) return error(socket,'排名賽僅限 K LEAGUE 玩家、全真人席位。','rank-ineligible');
    const fillAI = cloud ? msg.fillAI !== false : true;
    if (cloud && !fillAI && Math.min(maxRoomMembers, maxSockets) < size * 2) {
      return error(socket, '目前伺服器人數上限不足。請啟用 AI 補位或選擇較小的賽制。', 'room-capacity');
    }
    const room = { code: roomCode, size, competitive, fillAI,
      members: new Map(), created: Date.now(), ...(cloud ? {
        brand: socket.cloudClaim.brand, roundSeconds: msg.roundSeconds ?? 180, ranked,
      } : {}) };
    rooms.set(room.code, room);
    return addPlayer(socket, room, undefined, (competitive || cloud) ? { team: 0, role: 'striker' } : undefined);
  }
  if (msg.type === 'join' && !socket.room) {
    const roomCode = String(msg.room).toUpperCase();
    let room = rooms.get(roomCode);
    const record = onlineRooms || cloud ? undefined : tournaments.get(roomCode);
    if (!room && record) {
      if (rooms.size >= maxRooms) {
        counts.roomsRejected++;
        return error(socket, '房間數量已滿，請稍後重試。', 'room-capacity');
      }
      room = makeTournamentRoom(record);
      rooms.set(room.code, room);
    }
    if (!room || cloud && room.brand !== socket.cloudClaim.brand) return error(socket, '找不到房間。請核對房間代碼及開房裝置的網址。', 'room-missing');
    if (msg.intent === 'play' && !msg.token && !roomListing(room).canPlay) {
      return error(socket, '這間房目前沒有可選席位，可選擇觀戰。', 'seats-unavailable');
    }
    return addPlayer(socket, room, msg.token);
  }
  const { room, player } = socket;
  if (!player || player.socket !== socket) return;
  const running = room.game && room.game.phase !== 'finished';
  switch (msg.type) {
    case 'leave': leave(socket, true); break;
    case 'seat': {
      if (running || room.currentFixture) return error(socket, '比賽或結算進行中，席位已鎖定。');
      if (room.brushSeconds) return;
      if (room.record && room.nextFixture === null) return error(socket, '這個賽事已完成。');
      if (msg.team === null) {
        player.team = null; player.role = null; player.ready = false; lobby(room); break;
      }
      if (![0, 1].includes(msg.team) || !rolesFor(room.size).includes(msg.role)) return error(socket, '請選擇有效席位。');
      if ([...room.members.values()].some(member => member !== player && member.team === msg.team &&
          member.role === msg.role)) return error(socket, '這個席位已由其他選手選取。');
      player.team = msg.team; player.role = msg.role; player.ready = false;
      lobby(room);
      break;
    }
    case 'select-fixture':
      if (!room.record || player.id !== room.hostId || running || room.currentFixture) return;
      if (!room.record.event.fixtures.some(fixture => fixture.id === msg.id && !fixture.result)) return;
      if (msg.id !== room.nextFixture) {
        room.nextFixture = msg.id;
        for (const member of room.members.values()) {
          member.team = null;
          member.role = null;
          member.ready = false;
        }
        lobby(room);
      }
      break;
    case 'room-format': {
      if (!room.brand || player.id !== room.hostId || running || room.currentFixture || room.brushSeconds) {
        return error(socket, '目前無法變更比賽設定。', 'format-locked');
      }
      if (![3, 5].includes(msg.size) || ![60, 120, 180].includes(msg.roundSeconds)) {
        return error(socket, '請選擇 3 對 3 或 5 對 5，以及每局 1、2 或 3 分鐘。', 'invalid-format');
      }
      if (!room.fillAI && Math.min(maxRoomMembers, maxSockets) < msg.size * 2) {
        return error(socket, '目前伺服器人數上限不足。請啟用 AI 補位或選擇較小的賽制。', 'room-capacity');
      }
      if (room.size === msg.size && room.roundSeconds === msg.roundSeconds) break;
      room.size = msg.size;
      room.roundSeconds = msg.roundSeconds;
      for (const member of room.members.values()) {
        if (!rolesFor(room.size).includes(member.role)) { member.team = null; member.role = null; }
        member.ready = false;
      }
      lobby(room);
      break;
    }
    case 'size':
      if (room.brand || room.competitive || player.id !== room.hostId || running) return;
      room.size = msg.size === 5 ? 5 : 3;
      for (const member of room.members.values()) {
        if (!rolesFor(room.size).includes(member.role)) { member.team = null; member.role = null; }
        member.ready = false;
      }
      lobby(room);
      break;
    case 'ready':
      if (!running && !room.currentFixture && (room.brushSeconds ? player.id === room.hostId : player.team != null)) {
        player.ready = !player.ready;
        lobby(room);
      }
      break;
    case 'brush-format':
      if (!room.brand && player.id === room.hostId && !room.record && !running && [0, 60, 120].includes(msg.seconds)) {
        room.brushSeconds = msg.seconds;
        for (const member of room.members.values()) member.ready = false;
        lobby(room);
      }
      break;
    case 'fill-ai':
      if (player.id === room.hostId && (room.competitive || room.brand) && !room.record && !running && !room.brushSeconds && typeof msg.enabled === 'boolean') {
        if (room.ranked && msg.enabled) return error(socket,'排名賽不允許 AI 補位。','rank-ineligible');
        if (room.brand && !msg.enabled && Math.min(maxRoomMembers, maxSockets) < room.size * 2)
          return error(socket, '目前伺服器人數上限不足，必須使用 AI 補位。', 'room-capacity');
        if (room.brand && room.fillAI !== msg.enabled)
          for (const member of room.members.values()) member.ready = false;
        room.fillAI = msg.enabled;
        lobby(room);
      }
      break;
    case 'start': {
      if (player.id !== room.hostId || running || room.rankedMatch?.status === 'pending' || room.currentFixture || (room.record && room.nextFixture === null)) return;
      const brushSeconds = room.brushSeconds ?? 0;
      const roster = brushSeconds ? [player] : [...room.members.values()].filter(member => member.socket && member.team != null);
      if (!brushSeconds && (room.competitive || room.brand) && !room.fillAI && roster.length !== room.size * 2) {
        return error(socket, room.brand ? room.size + ' 對 ' + room.size + ' 對戰需 ' + room.size * 2 + ' 名線上飛手就位。' : '3 對 3 對戰需六名線上飛手就位。', 'seats-unready');
      }
      if (!roster.length || roster.some(member => !member.ready)) return error(socket, '至少一名飛手入席，且所有已入席的線上飛手都須準備。');
      if (runningMatches() >= maxMatches) {
        counts.matchesRejected++;
        return error(socket, '同時開賽已達上限。可留在房間，等其他比賽結束再開始。', 'match-capacity');
      }
      let rankedMatch = null;
      if (room.ranked) {
        if (room.fillAI || room.brand !== 'league' || roster.length !== room.size * 2 ||
            roster.some(member=>!member.socket?.cloudClaim?.features.competitiveRooms || !cloud.validRoom(member.socket.cloudClaim)))
          return error(socket,'排名賽須由所有仍有使用權限的真人飛手完成。','rank-ineligible');
        const teams = [0,1].map(team=>roster.filter(m=>m.team===team).map(m=>pilotId(m.accountId)).sort());
        if (new Set(teams.flat()).size !== room.size*2 || teams.some(t=>t.length!==room.size))
          return error(socket,'排名席位不完整。','rank-ineligible');
        const reject = league.eligibility(teams,Date.now());
        if (reject) return error(socket,'同一組隊伍每日僅計一次，每位玩家每日最多三場排名賽。',reject);
        rankedMatch = {teams, ids:roster.map(m=>m.id), status:'pending'};
      }
      const profileId = !room.brand && room.size === 3 && Object.hasOwn(profiles, msg.profileId) && msg.profileId === 'fai-f9ab-2026' ?
        msg.profileId : 'course-' + room.size + 'v' + room.size;
      const setSeconds = room.brand ? room.roundSeconds : [120, 180, 240, 300].includes(msg.setSeconds) ? msg.setSeconds : 180;
      const breakSeconds = !room.brand && [120, 150, 180, 240, 300].includes(msg.breakSeconds) ? msg.breakSeconds : 120;
      const tournamentFixture = room.record?.event.fixtures.find(fixture => fixture.id === room.nextFixture);
      room.game = gameCreate({ mode: 'lan', size: room.size, profileId, pilotId: brushSeconds ? player.id : undefined,
        settings: { height: !room.brand && msg.height === 4 ? 4 : 3, setSeconds, breakSeconds, brushSeconds },
        roster: roster.map(publicSeat), difficulty: room.brand ? 'normal' : msg.difficulty,
        teamNames: tournamentFixture?.teams.map(index => room.record.event.teams[index]) });
      room.rankedMatch = rankedMatch;
      if (room.record) room.currentFixture = room.nextFixture;
      lobby(room);
      break;
    }
    case 'input':
      if (running && (room.game.soloBrush ? player.id === room.game.pilotId : player.team != null)) {
        player.input = Object.fromEntries(Object.keys(neutral()).map(axis =>
          [axis, Number.isFinite(msg.input?.[axis]) ? clamp(msg.input[axis], -1, 1) : 0]));
        player.lastInput = Date.now();
      }
      break;
    case 'control':
      player.settings = limitedSettings(msg.settings);
      break;
    case 'action':
      if (running && ['arm', 'stop', 'turtle'].includes(msg.action)) doAction(room.game, player.id, msg.action);
      break;
    case 'summary':
      if (room.game) send(socket, { type: 'summary', trace: { ...room.game.trace, samples: [],
        strikerSamples: [], events: [], goals: room.game.trace.goals.map(goal => ({ ...goal, highlight: [] })) } });
      break;
    case 'trace': {
      if (!room.game) return;
      const trace = room.game.trace;
      const goal = trace.goals.find(goal => goal.goalId === msg.goalId);
      const start = goal ? Math.min(goal.start, goal.t - 8) : undefined;
      const end = goal ? goal.t + 2 : undefined;
      const window = frame => !goal || (frame.t >= start && frame.t <= end);
      send(socket, { type: 'trace', requestId: msg.requestId, full: !goal, trace: { ...trace, strikerSamples: [],
        samples: trace.samples.filter(window), events: trace.events.filter(window), goals: goal ? [goal] : trace.goals } });
      break;
    }
    default: break;
  }
}

sockets.on('connection', socket => {
  let budget = 0;
  let windowTime = Date.now();
  socket.on('error', () => {});
  socket.alive = true;
  socket.joinedBy = Date.now() + 20000;
  socket.on('pong', () => { socket.alive = true; });
  socket.on('message', raw => {
    if (access && !access.valid(socket.accessToken) || cloud && !cloud.validRoom(socket.cloudClaim)) return socket.close(4003, 'access expired');
    if (Date.now() - windowTime > 1000) { windowTime = Date.now(); budget = 0; }
    if (++budget > 85) return;
    try {
      const message = JSON.parse(raw.toString());
      if (message && typeof message === 'object') handle(socket, message);
    } catch {
      error(socket, '收到了無法處理的房間資料。');
    }
  });
  socket.on('close', () => { cloud?.releaseRoom(socket.cloudClaim); leave(socket, false); });
});

if (access || cloud) setInterval(() => {
  access?.prune(); cloud?.prune();
  for (const socket of sockets.clients) if (access && !access.valid(socket.accessToken) || cloud && !cloud.validRoom(socket.cloudClaim)) {
    leave(socket, true); socket.close(4003, 'access expired');
  }
}, 1000);

// Protocol pings detect connections that vanished without a close frame.
setInterval(() => {
  for (const socket of sockets.clients) {
    if (!socket.alive || (!socket.player && Date.now() > socket.joinedBy)) {
      socket.terminate();
      continue;
    }
    socket.alive = false;
    socket.ping();
  }
}, 10000).unref();

function settleTournament(room, now) {
  if (!room.currentFixture || room.game?.phase !== 'finished' || now < (room.retrySettlement ?? 0)) return false;
  const record = { ...room.record, event: recordTournamentResult(room.record.event, room.currentFixture, room.game) };
  try {
    tournaments.save(record);
  } catch (problem) {
    if (!room.retrySettlement) {
      console.error('Tournament result:', problem.message);
      for (const member of room.members.values()) error(member.socket, '比分尚未寫入。房主確認賽事資料目錄後，系統會自動重試。');
    }
    room.retrySettlement = now + 2000;
    return false;
  }
  room.record = record;
  room.nextFixture = firstPending(record.event);
  room.currentFixture = null;
  room.retrySettlement = null;
  for (const member of room.members.values()) {
    member.team = null;
    member.role = null;
    member.ready = false;
  }
  return true;
}

let previous = performance.now();
let accumulator = 0;
const snapshotInterval = 50;
let lastBroadcast = previous;
setInterval(() => {
  const now = performance.now();
  accumulator += Math.min(.1, (now - previous) / 1000);
  previous = now;
  const wallTime = Date.now();
  const steps = Math.floor(accumulator / STEP);
  accumulator -= steps * STEP;
  if (steps) for (const room of rooms.values()) {
    const {game,members} = room;
    if (!game || game.phase === 'finished') continue;
    const inputs = {};
    if (room.rankedMatch?.status === 'pending' && room.rankedMatch.ids.some(id=>{const member=members.get(id); return !member?.socket || !cloud.validRoom(member.socket.cloudClaim);})) room.rankedMatch.status = 'void-disconnect';
    for (const drone of game.drones) {
      const member = members.get(drone.id);
      drone.ai = !game.soloBrush && (!member || (!member.socket && wallTime - member.away > 750));
      if (!member) continue;
      if (member.settings) game.seatSettings[member.id] = member.settings;
      if (member.lastInput && wallTime - member.lastInput < 350) inputs[member.id] = member.input;
    }
    for (let step = 0; step < steps; step++) tickGame(game, inputs);
  }
  const elapsed = now - lastBroadcast;
  if (elapsed < snapshotInterval) return;
  lastBroadcast = now - elapsed % snapshotInterval;
  for (const [id, room] of rooms) {
    let changed = settleTournament(room, wallTime);
    if (room.rankedMatch?.status === 'pending' && room.game?.phase === 'finished') {
      const rank=room.rankedMatch;
      if (!rank.finishedAt) {
        rank.finishedAt=wallTime;
        rank.eligibleAtFinish = !rank.ids.some(id=>{const member=room.members.get(id);return !member?.socket || !cloud.validRoom(member.socket.cloudClaim);});
      }
      if (!rank.eligibleAtFinish) rank.status='void-disconnect';
      else if (wallTime >= (rank.retryAt??0)) {
        try {rank.status=league.record({game:room.game,teams:rank.teams,finishedAt:rank.finishedAt});if(rank.status==='duplicate')rank.status='recorded';}
        catch(problem){rank.retryAt=wallTime+2000;console.error('League result:',problem.message);}
      }
      if(rank.status!=='pending')changed=true;
    }
    const awaitingSave = (room.currentFixture || room.rankedMatch?.status === 'pending') && room.game?.phase === 'finished';
    if (!awaitingSave && ![...room.members.values()].some(member => member.socket) &&
      wallTime - Math.max(room.created, ...[...room.members.values()].map(member => member.away ?? 0)) > 150000) {
      rooms.delete(id);
      continue;
    }
    for (const [id, member] of room.members) {
      if (member.socket || wallTime - member.away < 120000) continue;
      room.members.delete(id);
      changed = true;
    }
    if (room.game && room.phase !== room.game.phase) {
      room.phase = room.game.phase;
      if (room.phase === 'finished') changed = true;
    }
    if (changed) lobby(room);
    if (!room.game) continue;
    const finished = room.game.phase === 'finished';
    let wire;
    let backlogLimit;
    let wireBytes;
    for (const { socket } of room.members.values()) {
      if (socket?.readyState !== WebSocket.OPEN || finished && socket.finishedState === room.game.id) continue;
      if (!wire) {
        wire = JSON.stringify({ type: 'state', state: snapshot(room.game) });
        wireBytes = Buffer.byteLength(wire);
        backlogLimit = Math.max(8192, wireBytes * 2);
      }
      // A newer state replaces skipped updates for a slow client.
      if (socket.bufferedAmount >= backlogLimit) { counts.slowFramesSkipped++; continue; }
      socket.send(wire, { compress: compressState });
      counts.stateFrames++;
      counts.stateBytes += wireBytes;
      if (finished) socket.finishedState = room.game.id;
    }
  }
}, 8);

server.listen(port, host, () => {
  const local = 'http://127.0.0.1:' + server.address().port + '/';
  console.log('Local: ' + local);
  if (lan) {
    for (const url of lanUrls()) console.log('Wi-Fi: ' + url);
  }
  if (process.argv.includes('--open')) {
    const page = new URL('?lan=1', local).href;
    const [command, ...args] = {
      darwin: ['open', page], win32: ['rundll32', 'url.dll,FileProtocolHandler', page],
    }[process.platform] ?? ['xdg-open', page];
    const opener = spawn(command, args, { stdio: 'ignore' });
    opener.on('error', () => console.log('Open: ' + page));
    opener.on('exit', code => { if (code) console.log('Open: ' + page); });
  }
});
