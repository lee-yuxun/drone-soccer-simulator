import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const sessionCookie = 'drone_access';
const leaseMs = 6000;
const sessionMs = 12 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest();
const matches = (value, hash) => typeof value === 'string' && timingSafeEqual(digest(value), Buffer.from(hash, 'hex'));
const serialNumber = value => typeof value === 'string' ? value.trim().toUpperCase() : '';
const identifier = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function body(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) throw Error('資料太長。');
  }
  return JSON.parse(raw);
}

export function createAccess({ path, adminToken, origin, secure, now = Date.now }) {
  if (typeof adminToken !== 'string' || adminToken.length < 32) throw Error('SIM_ADMIN_TOKEN 至少需 32 個字元。');
  const adminHash = digest(adminToken).toString('hex');
  let initial = [];
  try {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    if (file.version !== 1 || !Array.isArray(file.accounts)) throw Error('無法識別帳號資料格式。');
    initial = file.accounts;
  } catch (problem) {
    if (problem.code !== 'ENOENT') throw problem;
  }
  let accounts = new Map(initial.map(account => [account.serial, account]));
  const sessions = new Map();
  const attempts = new Map();

  function save(account) {
    const next = new Map(accounts).set(account.serial, account);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path + '.tmp', JSON.stringify({ version: 1, accounts: [...next.values()] }), { mode: 0o600 });
    renameSync(path + '.tmp', path);
    accounts = next;
  }

  function token(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)drone_access=([a-f0-9]{64})(?:;|$)/)?.[1];
  }

  function current(value) {
    const session = sessions.get(value);
    const account = accounts.get(session?.serial);
    if (!account?.enabled || session.expires <= now()) return null;
    return { session, account };
  }

  function renew(session, account) {
    const time = now();
    const start = Math.max(time, session.until);
    const duration = Math.min(Math.max(0, time + leaseMs - start), account.plan === 'trial' ? account.trialMs : Infinity);
    if (!duration) return;
    save({ ...account, usedMs: account.usedMs + duration,
      trialMs: account.trialMs - (account.plan === 'trial' ? duration : 0) });
    session.until = start + duration;
  }

  function status(session, account) {
    const validMs = Math.max(0, session.until - now());
    return { serial: account.serial, plan: account.plan, validMs,
      usedSeconds: Math.floor((account.usedMs - validMs) / 1000),
      remainingSeconds: account.plan === 'trial' ? Math.ceil((account.trialMs + validMs) / 1000) : null };
  }

  function cookie(value, age) {
    return { 'Set-Cookie': sessionCookie + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : '') };
  }

  function limited(req) {
    const time = now();
    const address = req.socket.remoteAddress;
    for (const [key, bucket] of attempts) if (bucket.end <= time) attempts.delete(key);
    if (attempts.size >= 2000 && !attempts.has(address)) return true;
    const bucket = attempts.get(address) ?? { end: time + 60000, count: 0 };
    attempts.set(address, bucket);
    return ++bucket.count > 20;
  }

  function sessionsFor(serial) {
    return [...sessions].filter(([, session]) => session.serial === serial);
  }

  function revoke(serial) {
    for (const [key] of sessionsFor(serial)) sessions.delete(key);
  }

  function list() {
    return [...accounts.values()].map(({ serial, plan, enabled, trialMs, usedMs }) => {
      const [, session] = sessionsFor(serial)[0] ?? [];
      const activeMs = Math.max(0, (session?.until ?? 0) - now());
      return { serial, plan, enabled, trialSeconds: Math.ceil((trialMs + (plan === 'trial' ? activeMs : 0)) / 1000),
        usedSeconds: Math.floor((usedMs - activeMs) / 1000) };
    }).sort((left, right) => left.serial.localeCompare(right.serial));
  }

  return {
    token,
    canLoad(value) {
      const access = current(value);
      return Boolean(access && (access.session.until > now() || access.account.plan === 'paid' || access.account.trialMs > 0));
    },
    valid(value) {
      const access = current(value);
      return Boolean(access && access.session.until > now());
    },
    prune() {
      for (const [value, session] of sessions) if (session.expires <= now()) sessions.delete(value);
    },
    async route(req, res, route) {
      if (req.method === 'POST' && req.headers.origin !== (origin ?? 'http://' + req.headers.host)) {
        return json(res, 403, { error: '來源不符。' });
      }
      if (route === '/api/admin/accounts') {
        if (!matches(req.headers.authorization?.slice(7), adminHash) || !req.headers.authorization.startsWith('Bearer ')) {
          return json(res, 401, { error: '管理金鑰錯誤。' });
        }
        if (req.method === 'GET') return json(res, 200, { accounts: list() });
        if (req.method === 'POST') {
          const patch = await body(req);
          const serial = serialNumber(patch?.serial);
          const existing = accounts.get(serial);
          if (!identifier.test(serial) || !['trial', 'paid'].includes(patch.plan) || typeof patch.enabled !== 'boolean' ||
              !(patch.trialMinutes === null && existing ||
                Number.isSafeInteger(patch.trialMinutes) && patch.trialMinutes >= 0 && Number.isSafeInteger(patch.trialMinutes * 60000))) {
            return json(res, 400, { error: '請確認主板編號、方案及試用分鐘數。' });
          }
          const password = !existing || patch.resetPassword === true ? randomBytes(18).toString('base64url') : undefined;
          save({ serial, plan: patch.plan, enabled: patch.enabled,
            trialMs: patch.trialMinutes === null ? existing.trialMs : patch.trialMinutes * 60000,
            usedMs: existing?.usedMs ?? 0, passwordHash: password ? digest(password).toString('hex') : existing.passwordHash });
          revoke(serial);
          return json(res, 200, { accounts: list(), password });
        }
      }
      if (route === '/api/access/login' && req.method === 'POST') {
        const { serial, password } = await body(req);
        const account = accounts.get(serialNumber(serial));
        if (!account?.enabled || !matches(password, account.passwordHash)) {
          if (limited(req)) return json(res, 429, { error: '嘗試次數過多，請稍後再試。' });
          return json(res, 401, { error: '主板編號或密碼錯誤，或帳號已停用。' });
        }
        if (account.plan === 'trial' && !account.trialMs) return json(res, 403, { error: '體驗時數已用完，請聯絡管理員。' });
        revoke(account.serial);
        const value = randomBytes(32).toString('hex');
        const session = { serial: account.serial, expires: now() + sessionMs, until: 0 };
        renew(session, account);
        sessions.set(value, session);
        return json(res, 200, status(session, accounts.get(account.serial)), cookie(value, sessionMs / 1000));
      }
      if (route === '/api/access/logout' && req.method === 'POST') {
        sessions.delete(token(req));
        return json(res, 200, { ok: true }, cookie('', 0));
      }
      if (route === '/api/access/session' && req.method === 'POST') {
        const access = current(token(req));
        if (!access) return json(res, 401, { error: '請重新登入。' });
        renew(access.session, access.account);
        const result = status(access.session, accounts.get(access.account.serial));
        if (!result.validMs) return json(res, 403, { error: '體驗時數已用完，請聯絡管理員。' });
        return json(res, 200, result);
      }
      return json(res, 404, { error: '功能未開啟。' });
    },
  };
}
