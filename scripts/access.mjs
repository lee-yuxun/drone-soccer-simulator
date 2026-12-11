import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const sessionCookie = 'drone_access';
const deviceCookie = 'drone_installation';
const deviceAge = 365 * 24 * 60 * 60;
const trialBudget = 15 * 60 * 1000;
const releasePattern = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,31}$/;
const leaseMs = 6000;
const sessionMs = 12 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest();
const matches = (value, hash) => typeof value === 'string' && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) && timingSafeEqual(digest(value), Buffer.from(hash, 'hex'));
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

export function createAccess({ path, adminToken, origin, secure, deviceLicenses = false, releaseVersion = '', now = Date.now }) {
  if (typeof adminToken !== 'string' || adminToken.length < 32) throw Error('SIM_ADMIN_TOKEN 至少需 32 個字元。');
  if (deviceLicenses && releaseVersion && !releasePattern.test(releaseVersion)) throw Error('SIM_RELEASE_VERSION 格式錯誤。');
  const adminHash = digest(adminToken).toString('hex');
  let initial = [], initialStations = [];
  try {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    if (file.version !== 1 || !Array.isArray(file.accounts)) throw Error('無法識別帳號資料格式。');
    initial = file.accounts;
    if (file.workstations !== undefined && !Array.isArray(file.workstations)) throw Error('無法識別工作站資料格式。');
    initialStations = file.workstations ?? [];
  } catch (problem) {
    if (problem.code !== 'ENOENT') throw problem;
  }
  let accounts = new Map(initial.map(account => [account.serial, account]));
  let stations = new Map(initialStations.map(station => [station.id, station]));
  const sessions = new Map();
  const attempts = new Map();

  function persist(nextAccounts, nextStations) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path + '.tmp', JSON.stringify({ version: 1, accounts: [...nextAccounts.values()],
      workstations: [...nextStations.values()] }), { mode: 0o600 });
    renameSync(path + '.tmp', path);
    accounts = nextAccounts;
    stations = nextStations;
  }

  function save(account) {
    persist(new Map(accounts).set(account.serial, account), stations);
  }

  const stationOf = account => stations.has(account?.stationId) ? account.stationId : null;
  const stationTarget = id => id === null || typeof id === 'string' && stations.has(id);
  function stationList() {
    const result = [...stations.values()].map(({ id, name }) => ({ id, name, total: 0, enabled: 0 }));
    result.sort((a,b) => a.name.localeCompare(b.name, 'zh-Hant'));
    const unassigned = { id: null, name: '未分組', total: 0, enabled: 0 };
    const lookup = new Map([unassigned, ...result].map(row => [row.id,row]));
    for (const a of accounts.values()) {
      const counts = lookup.get(stationOf(a));
      counts.total++;
      if (a.enabled) counts.enabled++;
    }
    return [unassigned, ...result];
  }
  const snapshot = () => ({ accounts: list(), deviceLicenses, releaseVersion,
    ...(deviceLicenses ? { workstations: stationList() } : {}) });

  function stationMutation(res, input) {
    const { action, stationId, expectedStationId, serials } = input ?? {};
    const name = typeof input?.name === 'string' ? input.name.trim().normalize('NFC') : '';
    if (action === 'create' || action === 'rename') {
      const old = action === 'rename' ? stations.get(stationId) : undefined;
      if (action === 'rename' && !old) return json(res, 404, { error: '找不到工作站。' });
      if (!name || [...name].length > 48 || /[\p{Cc}\p{Cf}]/u.test(name) || name === '未分組') {
        return json(res, 400, { error: '工作站名稱須為 1–48 個字，且不能使用「未分組」。' });
      }
      if ([...stations.values()].some(s => s.id !== old?.id && s.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        return json(res, 409, { error: '已有同名工作站。' });
      }
      const id = old?.id ?? randomBytes(12).toString('hex');
      persist(accounts, new Map(stations).set(id, { id, name }));
      return json(res, 200, { ...snapshot(), selectedStationId: id });
    }
    if (action === 'remove') {
      if (!stations.has(stationId)) return json(res, 404, { error: '找不到工作站。' });
      if ([...accounts.values()].some(a => stationOf(a) === stationId)) {
        return json(res, 409, { error: '此站仍有設備。請先調站或移到未分組。' });
      }
      const next = new Map(stations);
      next.delete(stationId);
      persist(accounts, next);
      return json(res, 200, { ...snapshot(), selectedStationId: null });
    }
    if (action === 'move') {
      if (!stationTarget(stationId) || !stationTarget(expectedStationId) || stationId === expectedStationId ||
          !Array.isArray(serials) || !serials.length || serials.length > 50 ||
          serials.some(s => typeof s !== 'string' || !identifier.test(s)) || new Set(serials).size !== serials.length) {
        return json(res, 400, { error: '請確認工作站和設備清單，每次最多移動 50 台。' });
      }
      const moved = serials.map(serial => accounts.get(serial));
      if (moved.some(a => !a || stationOf(a) !== expectedStationId)) {
        return json(res, 409, { error: '設備歸屬已變更，請重新整理後再操作。沒有移動任何設備。' });
      }
      const next = new Map(accounts);
      for (const a of moved) next.set(a.serial, { ...a, stationId });
      persist(next, stations);
      return json(res, 200, { ...snapshot(), selectedStationId: expectedStationId });
    }
    return json(res, 400, { error: '工作站操作不支援。' });
  }

  function token(req) {
    const value = req.headers.cookie?.match(/(?:^|;\s*)drone_access=([a-f0-9]{64})(?:;|$)/)?.[1];
    const claim = deviceLicenses && accounts.get(sessions.get(value)?.serial);
    if (claim?.plan === 'paid' && !matches(installation(req), claim.installationHash)) return undefined;
    return value;
  }

  function installation(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)drone_installation=([a-f0-9]{64})(?:;|$)/)?.[1];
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
      remainingSeconds: account.plan === 'trial' ? Math.ceil((account.trialMs + validMs) / 1000) : null,
      ...(deviceLicenses ? { bound: account.plan === 'paid' && Boolean(account.installationHash),
        installedRelease: releaseVersion, recommendedRelease: account.plan === 'paid' ? account.recommendedRelease ?? '' : '' } : {}) };
  }

  function cookie(value, age) {
    return { 'Set-Cookie': cookieValue(sessionCookie, value, age) };
  }

  function cookieValue(name, value, age) {
    return name + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : '');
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
    return [...accounts.values()].map(({ serial, plan, enabled, trialMs, usedMs, installationHash, recommendedRelease }) => {
      const [, session] = sessionsFor(serial)[0] ?? [];
      const activeMs = Math.max(0, (session?.until ?? 0) - now());
      return { serial, plan, enabled, trialSeconds: Math.ceil((trialMs + (plan === 'trial' ? activeMs : 0)) / 1000),
        usedSeconds: Math.floor((usedMs - activeMs) / 1000),
        ...(deviceLicenses ? { bound: Boolean(installationHash), recommendedRelease: recommendedRelease ?? '',
          stationId: stationOf(accounts.get(serial)) } : {}) };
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
      if (route === '/api/admin/accounts' || deviceLicenses && route === '/api/admin/workstations') {
        if (!matches(req.headers.authorization?.slice(7), adminHash) || !req.headers.authorization.startsWith('Bearer ')) {
          return json(res, 401, { error: '管理金鑰錯誤。' });
        }
        if (req.method === 'GET') return json(res, 200, snapshot());
        if (req.method === 'POST' && route === '/api/admin/workstations') return stationMutation(res, await body(req));
        if (req.method === 'POST') {
          const patch = await body(req);
          const serial = serialNumber(patch?.serial);
          const existing = accounts.get(serial);
          const validMinutes = deviceLicenses
            ? patch?.trialMinutes === null
            : patch?.trialMinutes === null && existing ||
              Number.isSafeInteger(patch?.trialMinutes) && patch.trialMinutes >= 0 && Number.isSafeInteger(patch.trialMinutes * 60000);
          const recommendedRelease = patch?.recommendedRelease;
          if (!identifier.test(serial) || !['trial', 'paid'].includes(patch?.plan) || typeof patch.enabled !== 'boolean' ||
              !validMinutes || (deviceLicenses && !(recommendedRelease === '' ||
              typeof recommendedRelease === 'string' && releasePattern.test(recommendedRelease)))) {
            return json(res, 400, { error: '請確認主機編號、方案及版本。' });
          }
          const requestedStation = patch?.stationId;
          if (deviceLicenses && requestedStation !== undefined) {
            if (!stationTarget(requestedStation)) return json(res, 400, { error: '找不到指定工作站。' });
            if (existing && (patch.createOnly === true || stationOf(existing) !== requestedStation)) {
              return json(res, 409, { error: '設備已存在或已調站，請回設備清單處理。' });
            }
            if (!existing && patch.createOnly !== true) return json(res, 409, { error: '找不到此設備，請使用新增設備。' });
          }
          const relocate = deviceLicenses && patch.rebind === true;
          const password = !existing || relocate || patch.resetPassword === true ? randomBytes(18).toString('base64url') : undefined;
          save({ serial, plan: patch.plan, enabled: patch.enabled,
            trialMs: deviceLicenses ? Math.min(trialBudget, existing?.trialMs ?? trialBudget) :
              patch.trialMinutes === null ? existing.trialMs : patch.trialMinutes * 60000,
            usedMs: existing?.usedMs ?? 0, passwordHash: password ? digest(password).toString('hex') : existing.passwordHash,
            ...(deviceLicenses ? { installationHash: relocate ? null : existing?.installationHash ?? null, recommendedRelease,
              stationId: existing ? stationOf(existing) : requestedStation ?? null } : {}) });
          if (!deviceLicenses || password || existing?.plan !== patch.plan || existing?.enabled !== patch.enabled) revoke(serial);
          return json(res, 200, { ...snapshot(), password });
        }
      }
      if (route === '/api/access/login' && req.method === 'POST') {
        const { serial, password } = await body(req);
        let account = accounts.get(serialNumber(serial));
        if (!account?.enabled || !matches(password, account.passwordHash)) {
          if (limited(req)) return json(res, 429, { error: '嘗試次數過多，請稍後再試。' });
          return json(res, 401, { error: '主板編號或密碼錯誤，或帳號已停用。' });
        }
        if (account.plan === 'trial' && !account.trialMs) return json(res, 403, { error: '體驗時數已用完，請聯絡管理員。' });
        let install;
        if (deviceLicenses && account.plan === 'paid') {
          const claimed = installation(req);
          if (account.installationHash && !matches(claimed, account.installationHash)) {
            return json(res, 409, { error: '此主機授權已綁定另一個瀏覽器。換機或清除網站資料後，請聯絡管理員換綁。' });
          }
          install = claimed ?? randomBytes(32).toString('hex');
          if (!account.installationHash) {
            account = { ...account, installationHash: digest(install).toString('hex') };
            save(account);
          }
        }
        revoke(account.serial);
        const value = randomBytes(32).toString('hex');
        const session = { serial: account.serial, expires: now() + sessionMs, until: 0 };
        renew(session, account);
        sessions.set(value, session);
        const headers = cookie(value, sessionMs / 1000);
        if (install) headers['Set-Cookie'] = [headers['Set-Cookie'], cookieValue(deviceCookie, install, deviceAge)];
        return json(res, 200, status(session, accounts.get(account.serial)), headers);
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
