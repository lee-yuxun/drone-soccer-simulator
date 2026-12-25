import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';

// No internet, existing account data, actual OAuth credentials, or formal rooms.
test('account-edition HTTP + real WebSocket upgrade and room isolation', { timeout: 25000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(),'soc-cloud-room-qa-'));
  const reserve = createServer();
  reserve.listen(0,'127.0.0.1');
  await once(reserve,'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const origin = 'http://127.0.0.1:'+port;
  const clientId = 'fixture.apps.googleusercontent.com';
  const tokens = { league: 'league-QA-only-'.padEnd(40,'x'), creator: 'creator-QA-only-'.padEnd(40,'y') };
  const { publicKey, privateKey } = generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk = { ...publicKey.export({format:'jwk'}), kid:'local-test-key',alg:'RS256',use:'sig' };
  const override = `const realFetch = globalThis.fetch;
    globalThis.fetch = (url, ...rest) => String(url) === 'https://www.googleapis.com/oauth2/v3/certs'
      ? Promise.resolve(new Response(JSON.stringify({keys:[${JSON.stringify(jwk)}]}), {headers:{'cache-control':'max-age=300'}}))
      : realFetch(url, ...rest);`;
  const preload = 'data:text/javascript;base64,'+Buffer.from(override).toString('base64');
  const env = { ...process.env, NODE_ENV:'test', SIM_CLOUD_ACCOUNTS:'1', SIM_CLOUD_LOOPBACK_QA:'1',
    SIM_PUBLIC_ORIGIN:origin, SIM_GOOGLE_CLIENT_ID:clientId, SIM_HOST:'127.0.0.1', SIM_PORT:String(port),
    SIM_LEAGUE_OPERATOR_TOKEN:tokens.league, SIM_CREATOR_OPERATOR_TOKEN:tokens.creator,
    SIM_CLOUD_ACCOUNT_FILE:join(dir,'accounts.json'), SIM_TOURNAMENT_FILE:join(dir,'tournaments.json'),
    SIM_METRICS_INTERVAL_SECONDS:'0' };
  delete env.SIM_CLOUD_LEGACY_ADMIN_QA;
  delete env.SIM_CLOUD_OPERATORS_JSON;
  for (const name of ['SIM_ADMIN_TOKEN','SIM_DEVICE_LICENSES','SIM_ONLINE_ROOMS','SIM_ALLOWED_ORIGINS']) delete env[name];
  const child = spawn(process.execPath,['--import',preload,'scripts/server.mjs'],{env,stdio:['ignore','pipe','pipe']});
  let logs=''; child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
  const clients = [];
  try {
    let ready = false;
    for (let i=0;i<100;i++) {
      if (child.exitCode !== null) throw Error('server exited: '+logs);
      try { ready = (await fetch(origin+'/healthz')).ok; if (ready) break; } catch {}
      await delay(50);
    }
    assert.ok(ready,'server ready: '+logs);
    async function post(path, input, cookie, headers = {}) {
      const res = await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',
        ...(cookie ? {cookie}:{}),...headers},body:JSON.stringify(input)});
      return { status:res.status, body:await res.json(), cookies:res.headers.getSetCookie() };
    }
    async function login(sub) {
      const nonce = await post('/api/cloud/nonce',{});
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const now = Math.floor(Date.now()/1000);
      const msg = encode({alg:'RS256',kid:jwk.kid})+'.'+encode({iss:'https://accounts.google.com',
        aud:clientId,sub,iat:now,exp:now+300,nonce:nonce.body.nonce});
      const credential = msg+'.'+sign('RSA-SHA256',Buffer.from(msg),privateKey).toString('base64url');
      const result = await post('/api/cloud/login',{credential},nonce.cookies[0].split(';')[0]);
      assert.equal(result.status,200);
      return { cookie:result.cookies[0].split(';')[0], id:result.body.account.id };
    }
    async function grant(account, brand, plan, orderId) {
      const legacy = await post('/api/cloud/admin/grant',{accountId:account.id,brand,plan,orderId},null,
        {authorization:'Bearer '+tokens[brand]});
      assert.equal(legacy.status,404);
      const op=await post('/api/cloud/operator/login',{brand,operatorId:brand+'-qa',secret:tokens[brand]});
      assert.equal(op.status,200);
      const cookie=op.cookies[0].split(';')[0];
      const created=await post('/api/cloud/operator/order/create',{accountId:account.id,plan,amountNTD:999,
        note:'synthetic',requestId:crypto.randomUUID()},cookie);
      assert.equal(created.status,201);
      const id=created.body.order.id;
      assert.equal((await post('/api/cloud/operator/order/activate',{orderId:id,confirmed:true},cookie)).status,409);
      assert.equal((await post('/api/cloud/operator/order/confirm',{orderId:id,receivedNTD:999,receiptReference:'QA',confirmed:true},cookie)).status,200);
      assert.equal((await post('/api/cloud/operator/order/activate',{orderId:id,confirmed:true},cookie)).status,200);
      const buyer=await fetch(origin+'/api/cloud/orders',{headers:{Cookie:account.cookie}});
      assert.equal(buyer.status,200);
      const own=await buyer.json();assert.ok(own.orders.some(o=>o.orderId===id&&o.status==='activated'));
      assert.ok(!JSON.stringify(own).includes('receiptReference'));
    }
    async function play(account, brand, takeOver=false) {
      return post('/api/cloud/play/start',{brand,takeOver},account.cookie);
    }
    async function connect(account, lease, expected=101) {
      return new Promise((resolve,reject)=>{
        const ws = new WebSocket(origin.replace('http','ws')+'/room',lease?['sim-play.'+lease]:undefined,
          {origin,headers:account?{Cookie:account.cookie}:{}});
        clients.push(ws);
        ws.once('open',()=>{try {assert.equal(expected,101);resolve(ws);}catch(e){reject(e);}});
        ws.once('unexpected-response',(_req,res)=>{res.resume();ws.terminate();try{assert.equal(res.statusCode,expected);resolve(null);}catch(e){reject(e);}});
        ws.on('error',e=>{if(expected===101)reject(e);});
      });
    }
    async function message(ws, packet, type) {
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{ws.off('message',handle);reject(Error('no '+type));},3000);
        function handle(raw){const msg=JSON.parse(raw);if(msg.type!==type)return;clearTimeout(timeout);ws.off('message',handle);resolve(msg);}
        ws.on('message',handle);ws.send(JSON.stringify(packet));
      });
    }
    assert.equal((await fetch(origin+'/index.html?edition=league',{redirect:'manual'})).status,303);
    await connect(null,null,403);
    const a=await login('A'),b=await login('B');
    await grant(a,'league','player','QA01'); await grant(a,'creator','player','QA02');
    await grant(b,'creator','player','QA03');
    const aPlay=await play(a,'league'),bPlay=await play(b,'creator');
    assert.equal(aPlay.status,200); assert.equal(bPlay.status,200);
    assert.equal((await fetch(origin+'/index.html?edition=league',{headers:{cookie:a.cookie}})).status,200);
    assert.equal((await fetch(origin+'/index.html?edition=creator',{headers:{cookie:a.cookie},redirect:'manual'})).status,303);
    const aWS=await connect(a,aPlay.body.lease);
    await connect(a,aPlay.body.lease,403); // identical lease cannot create another active socket
    const room=await message(aWS,{type:'create',competitive:true},'joined');
    const bWS=await connect(b,bPlay.body.lease);
    const denied=await message(bWS,{type:'join',room:room.room},'error');
    assert.equal(denied.code,'room-missing');
    const aSecond=await login('A');
    assert.equal((await play(aSecond,'creator')).status,409);
    const closed=once(aWS,'close');
    const replaced=await play(aSecond,'creator',true); assert.equal(replaced.status,200);
    assert.equal((await closed)[0],4003);
    await connect(a,aPlay.body.lease,403);
    const replacement=await connect(aSecond,replaced.body.lease);
    const newRoom=await message(replacement,{type:'create'},'joined');
    assert.notEqual(newRoom.room,room.room);
  } finally {
    for (const ws of clients) if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child,'exit'); }
    await rm(dir,{recursive:true,force:true});
  }
});
