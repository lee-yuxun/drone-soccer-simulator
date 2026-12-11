import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess } from '../scripts/access.mjs';

test('managed access uses serials, enforces trial time across sessions, and persists accounts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'drone-access-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const origin = 'https://sim.example.test';
  const adminToken = 'a-test-key-for-the-admin-endpoint-123456';
  const path = join(directory, 'accounts.json');
  let now = 0;
  const config = { path, adminToken, origin, secure: true, now: () => now };
  let store = createAccess(config);
  async function request(route, payload, headers = {}) {
    const response = {};
    await store.route({ method: payload === undefined ? 'GET' : 'POST', headers: { origin, ...headers },
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() { yield JSON.stringify(payload); },
    }, {
      writeHead(status, returnedHeaders) { Object.assign(response, { status, headers: returnedHeaders }); },
      end(content) { response.body = JSON.parse(content); },
    }, route);
    return response;
  }

  const admin = '/api/admin/accounts';
  const login = '/api/access/login';
  const pulse = '/api/access/session';
  const bearer = { authorization: 'Bearer ' + adminToken };
  assert.equal((await request(admin)).status, 401);
  const account = { serial: 'fc-42', plan: 'trial', enabled: true, trialMinutes: 1 };
  assert.equal((await request(admin, account, { ...bearer, origin: 'https://elsewhere.test' })).status, 403);
  const created = await request(admin, account, bearer);
  assert.equal(created.body.accounts[0].serial, 'FC-42');
  const password = created.body.password;
  assert.ok(password && !readFileSync(path, 'utf8').includes(password));
  assert.equal((await request(login, { serial: 'FC-42', password: 'incorrect' })).status, 401);
  for (let attempt = 0; attempt < 19; attempt++) await request(login, { serial: 'FC-42', password: 'incorrect' });
  assert.equal((await request(login, { serial: 'FC-42', password: 'incorrect' })).status, 429);
  const first = await request(login, { serial: 'fc-42', password });
  assert.equal(first.body.validMs, 6000);
  assert.match(first.headers['Set-Cookie'], /HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
  const cookie = first.headers['Set-Cookie'].split(';')[0];
  const token = store.token({ headers: { cookie } });
  assert.equal(store.valid(token), true);
  for (now = 2500; now < 60000; now += 2500) await request(pulse, {}, { cookie });
  assert.equal(store.valid(token), false);
  assert.equal((await request(pulse, {}, { cookie })).status, 403);
  store = createAccess(config);
  assert.equal((await request(login, { serial: 'FC-42', password })).status, 403);
  assert.equal((await request(admin, undefined, bearer)).body.accounts[0].usedSeconds, 60);

  await request(admin, { ...account, plan: 'paid', trialMinutes: null }, bearer);
  const paid = await request(login, { serial: 'FC-42', password });
  assert.equal(paid.body.remainingSeconds, null);
  const paidCookie = paid.headers['Set-Cookie'].split(';')[0];
  const paidToken = store.token({ headers: { cookie: paidCookie } });
  await request(login, { serial: 'FC-42', password });
  assert.equal(store.valid(paidToken), false);
  await request(admin, { ...account, plan: 'paid', enabled: false, trialMinutes: null }, bearer);
  assert.equal((await request(login, { serial: 'FC-42', password })).status, 401);
});

test('sales license follows the issued serial, binds one installation and survives release changes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'drone-sales-license-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'licenses.json');
  const adminToken = 'synthetic-admin-token-for-automated-tests-only';
  const origin = 'https://sales.example.test';
  let now = 10_000;
  const config = { path, adminToken, origin, secure: true, deviceLicenses: true, now: () => now };
  let store = createAccess({ ...config, releaseVersion: '1.0.0' });
  const header = { authorization: 'Bearer ' + adminToken };
  const admin = '/api/admin/accounts';
  const login = '/api/access/login';
  const pulse = '/api/access/session';
  const serial = 'HOST-TEST-01';
  async function route(path, payload, headers = {}) {
    const result = {};
    await store.route({ method: payload === undefined ? 'GET' : 'POST', headers: { origin, ...headers },
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() { yield JSON.stringify(payload); },
    }, { writeHead(status, returned) { Object.assign(result, { status, headers: returned }); },
      end(content) { result.body = JSON.parse(content); },
    }, path);
    return result;
  }
  const rawCookie = r => [r.headers['Set-Cookie']].flat().map(s => s.split(';')[0]).join('; ');
  const field = (cookie, name) => cookie.split('; ').find(v => v.startsWith(name + '='));
  const change = (patch = {}) => route(admin, {
    serial, plan: 'paid', enabled: true, trialMinutes: null, recommendedRelease: '', ...patch,
  }, header);
  const use = (password, cookie) => route(login, { serial, password }, cookie ? { cookie } : {});
  assert.equal((await route(admin)).status, 401);
  assert.equal((await change({ plan: 'trial', trialMinutes: 16 })).status, 400);
  const issued = await change({ plan: 'trial' });
  const trialCode = issued.body.password;
  const first = await use(trialCode);
  assert.equal(first.body.remainingSeconds, 900);
  assert.equal(first.body.bound, false);
  assert.doesNotMatch(rawCookie(first), /drone_installation/);
  let cookie = rawCookie(first);
  const began = now;
  for (; now < began + 300_000; now += 2500) assert.equal((await route(pulse, {}, { cookie })).status, 200);
  store = createAccess({ ...config, releaseVersion: '1.0.0' });
  const resumed = await use(trialCode); // new browser/session does not reset server-held time
  assert.ok(resumed.body.remainingSeconds <= 600);
  assert.ok(resumed.body.remainingSeconds > 590);
  cookie = rawCookie(resumed);
  for (; now < began + 900_000; now += 2500) await route(pulse, {}, { cookie });
  assert.equal((await route(pulse, {}, { cookie })).status, 403);
  assert.equal((await use(trialCode)).status, 403);
  assert.equal((await route(admin, undefined, header)).body.accounts[0].usedSeconds, 900);

  const sold = await change({ resetPassword: true });
  const soldCode = sold.body.password;
  assert.notEqual(soldCode, trialCode);
  const paid = await use(soldCode);
  assert.equal(paid.body.bound, true);
  assert.equal(paid.body.remainingSeconds, null);
  cookie = rawCookie(paid);
  const machine = field(cookie, 'drone_installation');
  assert.ok(machine);
  for (const c of paid.headers['Set-Cookie']) assert.match(c, /HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
  assert.equal((await route(pulse, {}, { cookie: field(cookie, 'drone_access') })).status, 401);
  assert.equal((await use(soldCode)).status, 409);

  const sent = await change({ recommendedRelease: '1.1.0' });
  assert.ok(!sent.body.password);
  const stage = await route(pulse, {}, { cookie });
  assert.equal(stage.body.recommendedRelease, '1.1.0');
  assert.equal(stage.body.installedRelease, '1.0.0');
  const durable = readFileSync(path, 'utf8');
  assert.ok(!durable.includes(machine.split('=')[1]) && !durable.includes(soldCode));
  store = createAccess({ ...config, releaseVersion: '1.1.0' });
  const upgraded = await use(soldCode, machine);
  assert.equal(upgraded.body.bound, true);
  assert.equal(upgraded.body.installedRelease, '1.1.0');
  assert.equal(upgraded.body.recommendedRelease, '1.1.0');

  const transfer = await change({ rebind: true });
  const replacementCode = transfer.body.password;
  assert.equal((await route(pulse, {}, { cookie: rawCookie(upgraded) })).status, 401);
  assert.equal((await use(soldCode, machine)).status, 401);
  const newHost = await use(replacementCode);
  assert.equal(newHost.body.bound, true);
  assert.equal((await use(replacementCode, machine)).status, 409);
  await change({ enabled: false });
  assert.equal((await route(pulse, {}, { cookie: rawCookie(newHost) })).status, 401);
  assert.equal((await use(replacementCode)).status, 401);
  assert.equal((await change({ plan: 'trial' })).body.accounts[0].trialSeconds, 0);
  assert.equal((await use(replacementCode)).status, 403);
});
