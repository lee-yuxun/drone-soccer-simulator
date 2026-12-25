import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createCloudAccess, googleVerifier } from '../scripts/cloud-access.mjs';

const origin = 'https://test.invalid';
const clientId = 'test.apps.googleusercontent.com';
const tokens = { league: 'league-test-operator-'.padEnd(40, '1'), creator: 'creator-test-operator-'.padEnd(40, '2') };
const accountId = 'a'.repeat(64), strangerId = 'b'.repeat(64);
function fixture() {
  let clock = 10_000_000;
  let state = { version: 1, accounts: {}, entitlements: {}, orders: {} };
  const cloud = createCloudAccess({ clientId, origin, secure: true, operatorTokens: tokens, legacyAdmin: true,
    now: () => clock, store: { load: () => state, save: value => { state = value; } },
    verifier: async credential => { if (credential === 'alpha') return accountId; if (credential === 'beta') return strangerId; throw Error('bad'); } });
  return { cloud, advance: ms => { clock += ms; }, state: () => state };
}
async function request(cloud, path, input, headers = {}, method = 'POST') {
  const raw = Buffer.from(JSON.stringify(input ?? {}));
  const req = Readable.from([raw]);
  req.headers = { origin, 'content-type': 'application/json', ...headers };
  req.method = method; req.socket = { remoteAddress: '127.0.0.1' };
  let output;
  const res = { writeHead(status, hdr) { this.status = status; this.headers = hdr; },
    end(value) { output = { status: this.status, headers: this.headers, body: JSON.parse(value) }; } };
  await cloud.route(req, res, path);
  return output;
}
const firstCookie = result => (Array.isArray(result.headers['Set-Cookie']) ? result.headers['Set-Cookie'][0] :
  result.headers['Set-Cookie']).split(';')[0];
async function login(cloud, credential = 'alpha') {
  const nonce = await request(cloud, '/api/cloud/nonce', {});
  assert.equal(nonce.status, 200);
  const result = await request(cloud, '/api/cloud/login', { credential }, { cookie: firstCookie(nonce) });
  assert.equal(result.status, 200);
  assert.match(result.headers['Set-Cookie'][0], /HttpOnly; SameSite=Strict; Max-Age=43200; Secure/);
  return { cookie: firstCookie(result), nonce: firstCookie(nonce) };
}
async function grant(cloud, brand, plan, id = accountId, orderId = 'T-001', token = tokens[brand]) {
  return request(cloud, '/api/cloud/admin/grant', { accountId: id, brand, plan, orderId }, { authorization: 'Bearer ' + token });
}
const start = (cloud, cookie, brand, takeOver = false) =>
  request(cloud, '/api/cloud/play/start', { brand, takeOver }, cookie);
const roomReq = (cookie, lease) => ({headers: { ...cookie, 'sec-websocket-protocol': 'sim-play.' + lease }});
test('login requires nonce, verifies identity, consumes nonce, refuses cross-origin', async () => {
  const { cloud } = fixture();
  assert.equal((await request(cloud, '/api/cloud/login', { credential:'alpha' })).status, 401);
  assert.equal((await request(cloud, '/api/cloud/nonce', {}, { origin:'https://other.invalid' })).status, 403);
  const loginA = await login(cloud);
  assert.equal((await request(cloud, '/api/cloud/login', { credential:'alpha' }, { cookie: loginA.nonce })).status, 401);
  assert.equal((await request(cloud, '/api/cloud/session', {}, loginA, 'GET')).body.account.id, accountId);
  const nonce = await request(cloud, '/api/cloud/nonce', {});
  assert.equal((await request(cloud, '/api/cloud/login', { credential:'forged' }, { cookie:firstCookie(nonce) })).status, 401);
});
test('brand operator grant is scoped and order idempotence does not extend duration', async () => {
  const { cloud, state } = fixture(); await login(cloud);
  assert.equal((await grant(cloud, 'creator', 'player', accountId, 'T-001', tokens.league)).status, 403);
  const first = await grant(cloud, 'league', 'player');
  assert.equal(first.status, 200);
  const replay = await grant(cloud, 'league', 'player');
  assert.equal(replay.body.expiresAt, first.body.expiresAt);
  assert.equal(replay.body.idempotent, true);
  assert.equal((await grant(cloud, 'league', 'learning')).status, 409);
  assert.equal(Object.keys(state().entitlements).length, 1);
});
test('anonymous and cross-brand room access refused, paid player room accepted', async () => {
  const { cloud } = fixture(); const s = await login(cloud);
  assert.equal(cloud.claimRoom({ headers:{} }), null);
  assert.equal((await start(cloud, {}, 'league')).status, 401);
  await grant(cloud,'league','player');
  const creator = await start(cloud,s,'creator');
  assert.equal(creator.body.features.onlineRooms,false);
  assert.equal(cloud.claimRoom(roomReq(s,creator.body.lease)),null);
  assert.equal(cloud.canLoad({ headers:s }, 'league'),false);
  const league = await start(cloud,s,'league',true);
  assert.equal(league.body.features.onlineRooms,true);
  assert.equal(cloud.canLoad({ headers:s }, 'league'),true);
  assert.equal(cloud.canLoad({ headers:s }, 'creator'),false);
  const claim = cloud.claimRoom(roomReq(s,league.body.lease));
  assert.equal(claim.brand,'league'); assert.equal(claim.accountId,accountId);
  assert.equal(cloud.validRoom(claim),true);
  assert.equal(cloud.claimRoom(roomReq(s,league.body.lease)),null);
  cloud.releaseRoom(claim);
  assert.ok(cloud.claimRoom(roomReq(s,league.body.lease)));
});
test('concurrent acquisition atomic across devices and brands; explicit takeover terminates old claim', async () => {
  const { cloud } = fixture(); const a = await login(cloud), b = await login(cloud);
  await grant(cloud, 'league', 'player'); await grant(cloud, 'creator', 'player');
  const [x,y] = await Promise.all([start(cloud,a,'league'),start(cloud,b,'creator')]);
  assert.deepEqual([x.status,y.status].sort(),[200,409]);
  const first = x.status === 200 ? [a,x,'league'] : [b,y,'creator'];
  const other = x.status === 200 ? [b,'creator'] : [a,'league'];
  const claim = cloud.claimRoom(roomReq(first[0],first[1].body.lease));
  assert.ok(claim);
  assert.equal((await request(cloud,'/api/cloud/play/heartbeat',{lease:first[1].body.lease},other[0])).status,409);
  const takeover = await start(cloud,other[0],other[1],true);
  assert.equal(takeover.status,200);
  assert.equal(cloud.validRoom(claim),false);
  assert.equal((await request(cloud,'/api/cloud/play/heartbeat',{lease:first[1].body.lease},first[0])).status,409);
  assert.ok(cloud.claimRoom(roomReq(other[0],takeover.body.lease)));
});
test('expiry, learning-only, revocation and logout eliminate room access', async () => {
  const { cloud, advance } = fixture(); const a = await login(cloud);
  await grant(cloud,'league','learning');
  let play = await start(cloud,a,'league');
  assert.equal(play.body.features.onlineRooms,false);
  assert.equal(cloud.claimRoom(roomReq(a,play.body.lease)),null);
  await grant(cloud,'creator','player');
  play = await start(cloud,a,'creator',true);
  const claim = cloud.claimRoom(roomReq(a,play.body.lease));
  assert.ok(claim);
  advance(76_000);
  cloud.prune();
  assert.equal(cloud.validRoom(claim),false);
  assert.equal((await request(cloud,'/api/cloud/play/heartbeat',{lease:play.body.lease},a)).status,409);
  play = await start(cloud,a,'creator');
  const claim2 = cloud.claimRoom(roomReq(a,play.body.lease));
  assert.equal((await request(cloud,'/api/cloud/admin/revoke',{accountId,brand:'creator'},
    {authorization:'Bearer '+tokens.creator})).status,200);
  assert.equal(cloud.validRoom(claim2),false);
  assert.equal((await request(cloud,'/api/cloud/logout',{},a)).status,200);
  assert.equal((await request(cloud,'/api/cloud/session',{},a,'GET')).body.account,null);
});
test('trial is at most 15 minutes and cannot reset by new browser session', async () => {
  const { cloud, advance } = fixture(); const a = await login(cloud);
  const play = await start(cloud,a,'league');
  advance(15*60*1000 + 1000); cloud.prune();
  const b = await login(cloud);
  assert.equal((await start(cloud,b,'league')).status,403);
  assert.equal((await request(cloud,'/api/cloud/play/heartbeat',{lease:play.body.lease},a)).status,409);
});
test('JWT verification pins signature key, audience, issuer, expiration and nonce', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa',{modulusLength:2048});
  const key = {...publicKey.export({format:'jwk'}), kid:'local', alg:'RS256', use:'sig'};
  const now = () => 2_000_000;
  const verifier = googleVerifier({clientId,now,fetcher: async (url) => {
    assert.equal(url,'https://www.googleapis.com/oauth2/v3/certs');
    return new Response(JSON.stringify({keys:[key]}),{headers:{'cache-control':'max-age=300'}});
  }});
  const nonce = 'a'.repeat(64);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const make = (patch = {}, headerPatch = {}, signingKey = privateKey) => {
    const msg = encode({alg:'RS256',kid:'local',...headerPatch})+'.'+encode({
      sub:'TEST-IDENTITY',iss:'https://accounts.google.com',aud:clientId,exp:3000,iat:2000,nonce,...patch
    });
    return msg+'.'+sign('RSA-SHA256',Buffer.from(msg),signingKey).toString('base64url');
  };
  assert.match(await verifier(make(),nonce),/^[a-f0-9]{64}$/);
  for (const patch of [{aud:'other'},{iss:'https://other.invalid'},{exp:2000},{nonce:'b'.repeat(64)},{iat:2100}])
    await assert.rejects(verifier(make(patch),nonce));
  await assert.rejects(verifier(make({}, {alg:'none'}),nonce));
  const otherKey = generateKeyPairSync('rsa',{modulusLength:2048}).privateKey;
  await assert.rejects(verifier(make({}, {}, otherKey),nonce));
});

test('operator status lookup is exact, brand-scoped and does not mutate state', async () => {
  const { cloud, state } = fixture();
  await login(cloud); await login(cloud,'beta');
  await grant(cloud,'league','player',accountId,'A-1');
  await grant(cloud,'creator','learning',accountId,'B-1');
  const status=(brand,input,token=tokens[brand])=>request(cloud,'/api/cloud/admin/status',
    {brand,...input},{authorization:'Bearer '+token});
  const before=JSON.stringify(state());
  assert.equal((await status('creator',{accountId},tokens.league)).status,403);
  assert.equal((await status('creator',{orderId:'A-1'})).status,404);
  assert.equal((await status('league',{orderId:'A-1',accountId:strangerId})).status,404);
  assert.equal((await status('league',{})).status,400);
  const league=await status('league',{accountId});
  assert.equal(league.status,200);
  assert.equal(league.body.entitlement.orderId,'A-1');
  assert.equal(league.body.entitlement.active,true);
  assert.equal(league.body.order.brand,'league');
  assert.equal(JSON.stringify(league.body).includes('B-1'),false);
  const creator=await status('creator',{orderId:'B-1'});
  assert.equal(creator.body.account.id,accountId);
  assert.equal(creator.body.entitlement.plan,'learning');
  assert.equal(JSON.stringify(creator.body).includes('A-1'),false);
  assert.equal(JSON.stringify(state()),before);
});
