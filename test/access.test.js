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
