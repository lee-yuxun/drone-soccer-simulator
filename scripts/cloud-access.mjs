// Account-edition candidate. Separate from the device/offline licence store.
// Single Node process only: play leases and rooms are process-local.
import { createHash, createPublicKey, randomBytes, verify, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createOperatorWorkflow, parseOperators } from './cloud-operator.mjs';

const SESSION_MS = 12 * 60 * 60 * 1000;
const LEASE_MS = 75_000;
const NONCE_MS = 5 * 60 * 1000;
const TRIAL_MS = 15 * 60 * 1000;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
export const BRANDS = Object.freeze(['league', 'creator']);
const PLANS = ['learning', 'player'];
const COOKIE = 'dss_cloud';
const NONCE_COOKIE = 'dss_nonce';
const opaque = () => randomBytes(32).toString('hex');
const sha = value => createHash('sha256').update(value).digest();
const idPattern = /^[a-f0-9]{64}$/;
const orderPattern = /^[A-Za-z0-9_.-]{1,80}$/;
const equals = (a, b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(sha(a), sha(b));
const isBrand = value => BRANDS.includes(value);
function features(brand, plan) {
  return { training: true, onlineRooms: plan === 'player',
    competitiveRooms: brand === 'league' && plan === 'player',
    casualRooms: brand === 'creator' && plan === 'player' };
}
function readCookie(req, name) {
  const found = (req.headers.cookie ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(name + '='));
  if (found.length !== 1) return null;
  const val = found[0].slice(name.length + 1);
  return idPattern.test(val) ? val : null;
}
const cookie = (name, value, age, secure) =>
  name + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : '');
function json(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(value));
}
async function body(req) {
  if ((req.headers['content-type'] ?? '').split(';')[0].trim() !== 'application/json') throw Error('JSON required');
  const chunks = []; let count = 0;
  for await (const chunk of req) {
    count += chunk.length;
    if (count > 8192) throw Error('body too long');
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('object required');
  return value;
}

// Public keys fetched ONLY from Google's fixed endpoint. JWT header URLs are ignored.
// Dependency injection is for isolated unit tests; server never accepts verifier from a request.
export function googleVerifier({ clientId, fetcher = fetch, now = Date.now }) {
  if (typeof clientId !== 'string' || !/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(clientId))
    throw Error('SIM_GOOGLE_CLIENT_ID must be a web OAuth client ID');
  let keys = []; let validUntil = 0; let inflight;
  async function loadKeys() {
    if (!inflight) inflight = (async () => {
      const res = await fetcher('https://www.googleapis.com/oauth2/v3/certs', {
        redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw Error('Google keys unavailable');
      const data = await res.json();
      if (!Array.isArray(data.keys) || !data.keys.length) throw Error('Google keys invalid');
      keys = data.keys.filter(k => k.kty === 'RSA' && k.alg === 'RS256' && k.use === 'sig' && typeof k.kid === 'string');
      if (!keys.length) throw Error('Google keys invalid');
      const age = Number((res.headers.get('cache-control') ?? '').match(/(?:^|,)\s*max-age=(\d+)/i)?.[1] ?? 300);
      validUntil = now() + Math.max(1000, Math.min(age * 1000, 3600000));
    })().finally(() => { inflight = null; });
    await inflight;
  }
  return async (token, nonce) => {
    if (typeof token !== 'string' || token.length > 7000 || !idPattern.test(nonce)) throw Error('invalid token');
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) throw Error('invalid JWT');
    const [h, p, sig] = parts;
    const header = JSON.parse(Buffer.from(h, 'base64url'));
    const claims = JSON.parse(Buffer.from(p, 'base64url'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit !== undefined) throw Error('invalid JWT header');
    if (validUntil <= now()) await loadKeys();
    const key = keys.find(k => k.kid === header.kid);
    if (!key || !verify('RSA-SHA256', Buffer.from(h + '.' + p), createPublicKey({ key, format: 'jwk' }), Buffer.from(sig, 'base64url')))
      throw Error('invalid JWT signature');
    const current = Math.floor(now() / 1000);
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) ||
        claims.aud !== clientId || (claims.azp !== undefined && claims.azp !== clientId) ||
        !Number.isInteger(claims.exp) || claims.exp <= current ||
        !Number.isInteger(claims.iat) || claims.iat > current + 60 ||
        claims.iat < current - 3600 || typeof claims.sub !== 'string' ||
        claims.sub.length < 1 || claims.sub.length > 255 || !equals(claims.nonce, nonce))
      throw Error('invalid JWT claims');
    return sha('google:' + claims.sub).toString('hex');
  };
}
function fileStore(path) {
  let state = { version: 1, accounts: {}, entitlements: {}, orders: {} };
  try { state = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (state.version !== 1 || ['accounts','entitlements','orders'].some(k =>
    !state[k] || typeof state[k] !== 'object' || Array.isArray(state[k]))) throw Error('Invalid cloud account store');
  if (state.commerce !== undefined && (!state.commerce || !Array.isArray(state.commerce.audit) ||
      ['orders','requests','sequence'].some(k=>!state.commerce[k]||typeof state.commerce[k]!=='object'||Array.isArray(state.commerce[k]))))
    throw Error('Invalid commerce store');
  return { load: () => state, save(next) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path + '.tmp', JSON.stringify(next), { mode: 0o600 });
    renameSync(path + '.tmp', path);
    state = next;
  } };
}

export function createCloudAccess({ path, origin, secure, clientId, operatorTokens, legacyAdmin = false,
    operatorWorkbench = false, operatorConfig, loopbackQA = false,
    now = Date.now, verifier = googleVerifier({ clientId, now }), store = fileStore(path) }) {
  if (!origin || !/^https?:\/\//.test(origin)) throw Error('Cloud account service requires an origin');
  if (legacyAdmin && (!operatorTokens || BRANDS.some(b => typeof operatorTokens[b] !== 'string' || operatorTokens[b].length < 32) ||
      equals(operatorTokens.league, operatorTokens.creator))) throw Error('Each QA brand needs a distinct token (32+ characters)');
  let state = store.load();
  const sessions = new Map(), challenges = new Map(), leases = new Map(), attempts = new Map();
  const key = (id, brand) => id + ':' + brand;
  function update(mutator) {
    const next = structuredClone(state);
    mutator(next);
    store.save(next);
    state = next;
  }
  const workbench = operatorWorkbench ? createOperatorWorkflow({ origin, secure,
    operators: parseOperators(operatorConfig, {loopbackQA, fallbackTokens: operatorTokens}), now,
    getState:()=>state, update }) : null;
  function prune() {
    workbench?.prune();
    const time = now();
    for (const [k, v] of challenges) if (v <= time) challenges.delete(k);
    for (const [k, v] of sessions) if (v.expires <= time) sessions.delete(k);
    for (const [k, v] of leases) if (!session(v.sid) || !validLease(v.sid, v.secret)) leases.delete(k);
    for (const [k, v] of attempts) if (v.expires <= time) attempts.delete(k);
  }
  // Keep nonce and valid-login budgets distinct. A shared school NAT / HTTPS proxy
  // can handle a 30-seat class with headroom. Forwarded headers are never trusted here.
  function bucketLimited(req, category, max, consume = true) {
    const addr = req.socket.remoteAddress ?? '?';
    const k = category+':'+addr, global = category+':global';
    if (attempts.size >= 4000 && !attempts.has(k)) return true;
    const entryFor = name => {
      let value = attempts.get(name);
      if (!value || value.expires <= now()) value = {count:0,expires:now()+60_000};
      return value;
    };
    const local = entryFor(k), total = entryFor(global);
    const globalMax = category === 'failed' ? 240 : 2000;
    if (local.count >= max || total.count >= globalMax) return true;
    if (consume) { local.count++;total.count++;attempts.set(k,local);attempts.set(global,total); }
    return false;
  }
  const failLogin = (req,res,message) => {
    bucketLimited(req,'failed',20,true);
    return json(res,401,{error:message});
  };
  function schoolOf(id) { const x=state.schools?.[id]; return x&&!x.revoked&&x.expiresAt>now()?x:null; }
  function deviceOf(id) { const seat=state.schoolSeats?.[id];return seat&&!seat.revoked&&schoolOf(seat.ownerId)?seat:null; }
  function session(sid) {
    const s = sessions.get(sid);
    if(!s||s.expires<=now())return null;
    if(s.device){const seat=deviceOf(s.id);if(!seat||seat.generation!==s.generation)return null;}
    return s;
  }
  const seatView=s=>({seatId:s.id,name:s.name,revoked:!!s.revoked,createdAt:s.createdAt});
  function schoolView(id){
    const school=state.schools?.[id];
    const seats=Object.values(state.schoolSeats??{}).filter(x=>x.ownerId===id).map(seatView);
    return {school:school?{seatLimit:school.seatLimit,expiresAt:school.expiresAt,orderId:school.orderId,active:!!schoolOf(id)}:null,seats};
  }
  function entitlement(id, brand) {
    if(state.schoolSeats?.[id]){const seat=deviceOf(id);return seat&&brand==='creator'?{brand,plan:'player',expiresAt:schoolOf(seat.ownerId).expiresAt}:null;}
    const paid = state.entitlements[key(id, brand)];
    if (paid && !paid.revoked && paid.expiresAt > now() && PLANS.includes(paid.plan)) return paid;
    if(brand==='creator'&&state.schools?.[id])return null;
    const until = state.accounts[id]?.trials?.[brand];
    return !paid && until > now() ? { plan: 'trial', expiresAt: until, brand } : null;
  }
  function validLease(sid, secret, online = false) {
    const s = session(sid);
    if (!s || !idPattern.test(secret)) return null;
    const l = leases.get(s.id);
    const e = l && entitlement(s.id, l.brand);
    if (!l || l.sid !== sid || !equals(l.secret, secret) || l.until <= now() || !e ||
        (online && !features(l.brand, e.plan).onlineRooms)) return null;
    return l;
  }
  function describe(sid) {
    const s = session(sid);
    if (!s) return { account: null, entitlements: [], trialAvailable: [], play: null, googleClientId: clientId };
    const active = leases.get(s.id);
    const l = active && validLease(active.sid, active.secret);
    return { account: { id: s.id, ...(s.device?{device:true,name:deviceOf(s.id)?.name}:{schoolOwner:!!state.schools?.[s.id]}) }, googleClientId: clientId,
      trialAvailable: s.device?[]:BRANDS.filter(brand=>!(brand==='creator'&&state.schools?.[s.id])&&!state.entitlements[key(s.id,brand)] && state.accounts[s.id]?.trials?.[brand]===undefined),
      entitlements: BRANDS.flatMap(brand => {
        const e = entitlement(s.id, brand);
        return e ? [{ brand, plan: e.plan, expiresAt: e.expiresAt }] : [];
      }),
      play: l ? { brand: l.brand, expiresAt: l.until } : null };
  }
  function playResult(l) {
    const e = entitlement(session(l.sid).id, l.brand);
    return { lease: l.secret, brand: l.brand, expiresAt: l.until, features: features(l.brand, e.plan) };
  }
  function operator(req, brand) {
    const authorization = req.headers.authorization;
    return isBrand(brand) && typeof authorization === 'string' && authorization.startsWith('Bearer ') &&
      equals(authorization.slice(7), operatorTokens[brand]);
  }
  return {
    currentAccountId(req) { return session(readCookie(req, COOKIE))?.id ?? null; },
    canLoad(req, requestedBrand) {
      const sid = readCookie(req, COOKIE);
      const s = session(sid);
      const l = s && leases.get(s.id);
      return Boolean(l && (!requestedBrand || l.brand === requestedBrand) && validLease(sid, l.secret));
    },
    canPlayRooms(req) {
      const sid = readCookie(req, COOKIE);
      const s = session(sid);
      const l = s && leases.get(s.id);
      return Boolean(l && validLease(sid, l.secret, true));
    },
    claimRoom(req) {
      const sid = readCookie(req, COOKIE);
      const protocol = req.headers['sec-websocket-protocol'];
      const secret = typeof protocol === 'string' && protocol.match(/^sim-play\.([a-f0-9]{64})$/)?.[1];
      const l = secret && validLease(sid, secret, true);
      if (!l || l.connection) return null;
      const connection = opaque();
      l.connection = connection;
      return { sid, secret, connection, accountId: session(sid).id, brand: l.brand,
        features: features(l.brand, entitlement(session(sid).id, l.brand).plan) };
    },
    validRoom(claim) {
      if (!claim) return false;
      const l = validLease(claim.sid, claim.secret, true);
      return Boolean(l && l.connection === claim.connection);
    },
    releaseRoom(claim) {
      if (!claim) return;
      const l = validLease(claim.sid, claim.secret, true);
      if (l?.connection === claim.connection) delete l.connection;
    },
    prune,
    async route(req, res, route) {
      const sid = readCookie(req, COOKIE);
      if (req.method === 'POST' && req.headers.origin !== origin)
        return json(res, 403, { error: '來源不符。' });
      if (route.startsWith('/api/cloud/operator/')) {
        if (!workbench) return json(res,404,{error:'營運工作台未開啟。'});
        return workbench.route(req,res,route);
      }
      if(route==='/api/cloud/school/device/login'&&req.method==='POST'){
        if(bucketLimited(req,'device-login',120)||bucketLimited(req,'device-failed',20,false))return json(res,429,{error:'稍後再試。'});
        const input=await body(req),seat=typeof input.seatId==='string'&&idPattern.test(input.seatId)?deviceOf(input.seatId):null;
        const match=typeof input.credential==='string'&&idPattern.test(input.credential)&&equals(sha(input.credential).toString('hex'),seat?.credentialHash??'0'.repeat(64));
        if(!seat||!match){bucketLimited(req,'device-failed',20);return json(res,401,{error:'設備驗證失敗。'});}
        if(sessions.size>=10000)return json(res,503,{error:'登入容量已滿。'});
        if(sid)sessions.delete(sid);
        const value=opaque();sessions.set(value,{id:seat.id,device:true,generation:seat.generation,expires:Math.min(now()+SESSION_MS,schoolOf(seat.ownerId).expiresAt)});
        return json(res,200,describe(value),{'Set-Cookie':cookie(COOKIE,value,SESSION_MS/1000,secure)});
      }
      if(route==='/api/cloud/school'||route.startsWith('/api/cloud/school/seat/')){
        const s=session(sid);
        if(!s||s.device||!state.accounts[s.id])return json(res,403,{error:'僅學校主管理帳號可操作。'});
        if(route==='/api/cloud/school'&&req.method==='GET')return json(res,200,schoolView(s.id));
        const cleanup=route==='/api/cloud/school/seat/revoke'&&!!state.schools?.[s.id];
        if(req.method!=='POST'||(!schoolOf(s.id)&&!cleanup))return json(res,403,{error:'學校授權未開通或已到期。'});
        const input=await body(req);
        if((!schoolOf(s.id)&&!cleanup)||!session(sid))return json(res,403,{error:'學校授權已失效。'});
        if(route==='/api/cloud/school/seat/batch-create'){
          const prefix=typeof input.prefix==='string'?input.prefix.trim():'';
          const {count,start}=input;
          if(!prefix||prefix.length>72||/[\u0000-\u001f\u007f]/.test(prefix)||
            !Number.isInteger(count)||count<1||count>100||
            !Number.isInteger(start)||start<1||start+count-1>99999)
            return json(res,400,{error:'請核對設備前綴、數量與起始編號。'});
          const rows=Object.values(state.schoolSeats??{}).filter(x=>x.ownerId===s.id&&!x.revoked);
          if(rows.length+count>schoolOf(s.id).seatLimit)return json(res,409,{error:'批次數量超過剩餘席位。'});
          const names=Array.from({length:count},(_,i)=>prefix+'-'+String(start+i).padStart(3,'0'));
          const existing=new Set(rows.map(x=>x.name));
          if(names.some(name=>existing.has(name)))return json(res,409,{error:'批次設備名稱重複，未建立任何帳號。'});
          const created=names.map(name=>{
            const id=opaque(),credential=opaque();
            return {seat:{id,ownerId:s.id,name,credentialHash:sha(credential).toString('hex'),createdAt:now(),generation:1,revoked:false},credential};
          });
          update(next=>{next.schoolSeats??={};for(const {seat} of created)next.schoolSeats[seat.id]=seat;});
          return json(res,201,{devices:created.map(({seat,credential})=>({seat:seatView(seat),credential}))});
        }
        if(route==='/api/cloud/school/seat/create'){
          const name=typeof input.name==='string'?input.name.trim():'';
          if(!name||name.length>80||/[\u0000-\u001f\u007f]/.test(name))return json(res,400,{error:'須填寫設備名稱。'});
          const rows=Object.values(state.schoolSeats??{}).filter(x=>x.ownerId===s.id&&!x.revoked);
          if(rows.some(x=>x.name===name))return json(res,409,{error:'此設備名稱已存在，請查詢或重新發證。'});
          if(rows.length>=schoolOf(s.id).seatLimit)return json(res,409,{error:'已達採購席位上限。'});
          const id=opaque(),credential=opaque(),seat={id,ownerId:s.id,name,credentialHash:sha(credential).toString('hex'),createdAt:now(),generation:1,revoked:false};
          update(next=>{next.schoolSeats??={};next.schoolSeats[id]=seat;});
          return json(res,201,{seat:seatView(seat),credential});
        }
        const seat=typeof input.seatId==='string'&&idPattern.test(input.seatId)?state.schoolSeats?.[input.seatId]:null;
        if(!seat||seat.ownerId!==s.id)return json(res,404,{error:'找不到設備。'});
        if(input.confirmed!==true)return json(res,400,{error:'須確認操作。'});
        if(route==='/api/cloud/school/seat/revoke'){
          if(!seat.revoked)update(next=>{next.schoolSeats[seat.id].revoked=true;next.schoolSeats[seat.id].generation++;});
          return json(res,200,{seat:seatView(state.schoolSeats[seat.id])});
        }
        if(route==='/api/cloud/school/seat/reissue'){
          if(seat.revoked)return json(res,409,{error:'已撤銷的設備需重新建立。'});
          const credential=opaque();
          update(next=>{next.schoolSeats[seat.id].credentialHash=sha(credential).toString('hex');next.schoolSeats[seat.id].generation++;});
          return json(res,200,{seat:seatView(state.schoolSeats[seat.id]),credential});
        }
        return json(res,404,{error:'找不到操作。'});
      }
      if (req.method === 'GET' && route === '/api/cloud/session') return json(res, 200, describe(sid));
      if (req.method === 'GET' && route === '/api/cloud/orders') {
        const s=session(sid);
        if(!s)return json(res,401,{error:'請先登入。'});
        if(s.device)return json(res,403,{error:'設備帳號沒有訂單權限。'});
        const rows=Object.values(state.commerce?.orders??{}).filter(o=>o.accountId===s.id)
          .sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id));
        const cursor=new URL(req.url??route, origin).searchParams.get('cursor');
        const start=cursor?rows.findIndex(o=>o.id===cursor)+1:0;
        if(cursor&&!start)return json(res,400,{error:'查詢游標無效。'});
        const page=rows.slice(start,start+50);
        return json(res,200,{orders:page.map(o=>({brand:o.brand,orderId:o.id,plan:o.plan,amountNTD:o.amountNTD,
          status:o.state,createdAt:o.createdAt,activatedAt:o.activatedAt??null,expiresAt:o.expiresAt??null,...(o.schoolSeats?{schoolSeats:o.schoolSeats}:{})})),
          nextCursor:rows.length>start+page.length?page.at(-1).id:null});
      }
      if (route === '/api/cloud/nonce' && req.method === 'POST') {
        if (bucketLimited(req,'nonce',120) || challenges.size >= 2000) return json(res, 429, { error: '稍後再試。' });
        challenges.delete(readCookie(req, NONCE_COOKIE));
        const nonce = opaque();
        challenges.set(nonce, now() + NONCE_MS);
        return json(res, 200, { nonce }, { 'Set-Cookie': cookie(NONCE_COOKIE, nonce, NONCE_MS / 1000, secure) });
      }
      if (route === '/api/cloud/login' && req.method === 'POST') {
        if (bucketLimited(req,'login',120) || bucketLimited(req,'failed',20,false)) return json(res, 429, { error: '稍後再試。' });
        const { credential } = await body(req);
        const nonce = readCookie(req, NONCE_COOKIE);
        const deadline = challenges.get(nonce);
        challenges.delete(nonce); // consume before awaiting signature checks; replay fails
        if (!deadline || deadline <= now()) return failLogin(req,res,'請重新登入。');
        let id;
        try { id = await verifier(credential, nonce); } catch { return failLogin(req,res,'登入驗證失敗。'); }
        if (!idPattern.test(id)) return failLogin(req,res,'登入驗證失敗。');
        if (!state.accounts[id]) update(next => { next.accounts[id] = { id, trials: {} }; });
        if (sessions.size >= 10000) return json(res, 503, { error: '登入容量已滿。' });
        if (sid) sessions.delete(sid);
        const value = opaque();
        sessions.set(value, { id, expires: now() + SESSION_MS });
        return json(res, 200, describe(value), { 'Set-Cookie': [
          cookie(COOKIE, value, SESSION_MS / 1000, secure), cookie(NONCE_COOKIE, '', 0, secure)] });
      }
      // Operator endpoints never accept a customer's session as authorization.
      if (route === '/api/cloud/admin/grant' || route === '/api/cloud/admin/revoke' || route === '/api/cloud/admin/status') {
        if (!legacyAdmin) return json(res,404,{error:'舊直接發證 API 已停用。'});
        if (req.method !== 'POST') return json(res, 405, { error: '僅接受 POST。' });
        const input = await body(req);
        const { accountId, brand, orderId, plan } = input;
        if (!operator(req, brand)) return json(res, 403, { error: '無此營運權限。' });
        if (route.endsWith('/status')) {
          // Exact-key lookup, not a global account directory. Operators see only their brand.
          if (accountId !== undefined && (typeof accountId !== 'string' || !idPattern.test(accountId)) ||
              orderId !== undefined && (typeof orderId !== 'string' || !orderPattern.test(orderId)) ||
              accountId === undefined && orderId === undefined)
            return json(res, 400, { error: '請輸入完整帳號或訂單編號。' });
          const order = orderId === undefined ? null : state.orders[brand + ':' + orderId];
          if (orderId !== undefined && (!order || accountId !== undefined && order.accountId !== accountId))
            return json(res, 404, { error: '找不到指定訂單。' });
          const id = accountId ?? order.accountId;
          if (!state.accounts[id]) return json(res, 404, { error: '找不到帳號。' });
          const paid = state.entitlements[key(id, brand)];
          return json(res, 200, { account: { id }, brand,
            entitlement: paid ? { ...paid, active: Boolean(!paid.revoked && paid.expiresAt > now()) } : null,
            order: order ?? (paid ? state.orders[brand + ':' + paid.orderId] ?? null : null),
            trialExpiresAt: state.accounts[id].trials[brand] ?? null });
        }
        if (!idPattern.test(accountId) || !state.accounts[accountId]) return json(res, 404, { error: '找不到帳號。' });
        const k = key(accountId, brand);
        if (route.endsWith('/revoke')) {
          if (!state.entitlements[k]) return json(res, 404, { error: '授權不存在。' });
          update(next => { next.entitlements[k].revoked = true; });
          return json(res, 200, { ok: true });
        }
        if (typeof orderId !== 'string' || !orderPattern.test(orderId) || !PLANS.includes(plan))
          return json(res, 400, { error: '訂單或方案不符。' });
        const orderKey = brand + ':' + orderId;
        const old = state.orders[orderKey];
        if (old) {
          if (old.accountId !== accountId || old.plan !== plan) return json(res, 409, { error: '訂單已使用。' });
          return json(res, 200, { ...old, idempotent: true });
        }
        const existing = state.entitlements[k];
        const expiresAt = Math.max(now(), existing?.revoked ? 0 : existing?.expiresAt ?? 0) + YEAR_MS;
        const grant = { accountId, brand, plan, orderId, expiresAt };
        update(next => { next.orders[orderKey] = grant; next.entitlements[k] = { ...grant, revoked: false }; });
        return json(res, 200, grant);
      }
      if (req.method !== 'POST') return json(res, 404, { error: '功能不存在。' });
      const s = session(sid);
      if (!s) return json(res, 401, { error: '請先登入。' });
      if (route === '/api/cloud/logout') {
        sessions.delete(sid);
        const l = leases.get(s.id); if (l?.sid === sid) leases.delete(s.id);
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(COOKIE, '', 0, secure) });
      }
      const input = await body(req);
      if (route === '/api/cloud/play/start') {
        if (!isBrand(input.brand)) return json(res, 400, { error: '版本錯誤。' });
        const prior = leases.get(s.id);
        if (prior && validLease(prior.sid, prior.secret) && input.takeOver !== true)
          return json(res, 409, { error: '另一個遊玩工作階段使用中。', brand: prior.brand, expiresAt: prior.until });
        let e = entitlement(s.id, input.brand);
        if (!e && !s.device && !(input.brand==='creator'&&state.schools?.[s.id]) && !state.entitlements[key(s.id, input.brand)] && state.accounts[s.id].trials[input.brand] === undefined) {
          const brand = input.brand;
          update(next => { next.accounts[s.id].trials[brand] = now() + TRIAL_MS; });
          e = entitlement(s.id, brand);
        }
        if (!e) return json(res, 403, { error: '此版本沒有有效授權。' });
        // No awaits between checking and acquiring the single account-wide lease.
        const l = { sid, secret: opaque(), brand: input.brand, until: Math.min(now() + LEASE_MS, e.expiresAt, s.expires) };
        leases.set(s.id, l);
        return json(res, 200, playResult(l));
      }
      const l = validLease(sid, input.lease);
      if (!l) return json(res, 409, { error: '遊玩授權已失效，請重新開啟。' });
      if (route === '/api/cloud/play/heartbeat') {
        l.until = Math.min(now() + LEASE_MS, entitlement(s.id, l.brand).expiresAt, s.expires);
        return json(res, 200, playResult(l));
      }
      if (route === '/api/cloud/play/stop') {
        leases.delete(s.id);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: '功能不存在。' });
    }
  };
}
