// Real local process restart + restore of synthetic commerce records.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {backupStore,restoreStore} from '../scripts/cloud-store-backup.mjs';
test('restored empty environment retains real synthetic order, entitlement and audit but not session', {timeout:30000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cloud-recovery-qa-'));
 let child;
 try{
  const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
  const port=reserve.address().port;await new Promise(r=>reserve.close(r));
  const origin='http://127.0.0.1:'+port,clientId='recovery-fixture.apps.googleusercontent.com';
  const tokens={league:'recovery-league-qa-'.padEnd(40,'x'),creator:'recovery-creator-qa-'.padEnd(40,'y')};
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk={...publicKey.export({format:'jwk'}),kid:'recovery-fixture',alg:'RS256',use:'sig'};
  const override=`const realFetch=globalThis.fetch;globalThis.fetch=(url,...rest)=>String(url)==='https://www.googleapis.com/oauth2/v3/certs'?Promise.resolve(new Response(JSON.stringify({keys:[${JSON.stringify(jwk)}]}),{headers:{'cache-control':'max-age=300'}})):realFetch(url,...rest)`;
  const preload='data:text/javascript;base64,'+Buffer.from(override).toString('base64');
  async function start(path){
    const env={PATH:process.env.PATH,NODE_ENV:'test',SIM_CLOUD_ACCOUNTS:'1',SIM_CLOUD_LOOPBACK_QA:'1',
      SIM_PUBLIC_ORIGIN:origin,SIM_GOOGLE_CLIENT_ID:clientId,SIM_HOST:'127.0.0.1',SIM_PORT:String(port),
      SIM_LEAGUE_OPERATOR_TOKEN:tokens.league,SIM_CREATOR_OPERATOR_TOKEN:tokens.creator,
      SIM_CLOUD_ACCOUNT_FILE:path,SIM_TOURNAMENT_FILE:join(dir,'tournaments.json'),SIM_METRICS_INTERVAL_SECONDS:'0'};
    child=spawn(process.execPath,['--import',preload,'scripts/server.mjs'],{env,stdio:['ignore','pipe','pipe']});
    let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
    for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error(logs);try{if((await fetch(origin+'/healthz')).ok)return}catch{}await delay(50);}
    throw Error('server unavailable '+logs);
  }
  async function stop(){if(child&&child.exitCode===null){child.kill();await once(child,'exit')}child=null;}
  async function post(path,input,cookie){const res=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(input)});
    return {status:res.status,body:await res.json(),cookies:res.headers.getSetCookie()};}
  async function get(path,cookie){const res=await fetch(origin+path,{headers:cookie?{cookie}:{}});return {status:res.status,body:await res.json()};}
  async function login(){
    const nonce=await post('/api/cloud/nonce',{}),encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),t=Math.floor(Date.now()/1000);
    const data=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({iss:'https://accounts.google.com',aud:clientId,sub:'same-synthetic-buyer',iat:t,exp:t+300,nonce:nonce.body.nonce});
    const credential=data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
    const r=await post('/api/cloud/login',{credential},nonce.cookies[0].split(';')[0]);assert.equal(r.status,200);
    return {id:r.body.account.id,cookie:r.cookies[0].split(';')[0]};
  }
  async function operator(){const r=await post('/api/cloud/operator/login',{brand:'league',operatorId:'league-qa',secret:tokens.league});
    assert.equal(r.status,200);return r.cookies[0].split(';')[0];}
  const source=join(dir,'source.json'),backup=join(dir,'backup'),restored=join(dir,'restored.json');
  await start(source);const buyer=await login(),op=await operator();
  const made=await post('/api/cloud/operator/order/create',{accountId:buyer.id,plan:'player',amountNTD:999,requestId:randomUUID(),note:'recovery test'},op);
  assert.equal(made.status,201);const orderId=made.body.order.id;
  assert.equal((await post('/api/cloud/operator/order/confirm',{orderId,receivedNTD:999,receiptReference:'QA-recovery',confirmed:true},op)).status,200);
  assert.equal((await post('/api/cloud/operator/order/activate',{orderId,confirmed:true},op)).status,200);
  const before=(await get('/api/cloud/orders',buyer.cookie)).body.orders;assert.equal(before[0].status,'activated');
  const play=await post('/api/cloud/play/start',{brand:'league'},buyer.cookie);assert.equal(play.status,200);
  await backupStore(source,backup);await stop();await restoreStore(backup,restored);await start(restored);
  assert.equal((await get('/api/cloud/session',buyer.cookie)).body.account,null);
  assert.equal((await post('/api/cloud/play/heartbeat',{lease:play.body.lease},buyer.cookie)).status,401);
  const again=await login();assert.equal(again.id,buyer.id);
  assert.deepEqual((await get('/api/cloud/orders',again.cookie)).body.orders,before);
  assert.equal((await get('/api/cloud/session',again.cookie)).body.entitlements[0].expiresAt,before[0].expiresAt);
  const opAgain=await operator();
  const detail=await post('/api/cloud/operator/order/status',{orderId},opAgain);
  assert.equal(detail.status,200);assert.equal(detail.body.history.length,3);
  const next=await post('/api/cloud/operator/order/create',{accountId:again.id,plan:'player',amountNTD:999,requestId:randomUUID()},opAgain);
  assert.equal(next.status,201);assert.notEqual(next.body.order.id,orderId);
  await stop();
 }finally{if(child&&child.exitCode===null){child.kill();await once(child,'exit')}await rm(dir,{recursive:true,force:true});}
});
