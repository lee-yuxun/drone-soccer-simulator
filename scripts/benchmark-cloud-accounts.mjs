// Local-only, synthetic 30-player cloud-account load. Never targets a deployed service.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
const seconds=Number(process.argv[2]??90);
if(!Number.isInteger(seconds)||seconds<10||seconds>180)throw Error('duration 10–180 seconds');
const dir=await mkdtemp(join(tmpdir(),'soc-cloud-bench-'));
const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const origin='http://127.0.0.1:'+port;
const clientId='benchmark-fixture.apps.googleusercontent.com';
const tokens={league:'league-bench-fixture-'.padEnd(40,'x'),creator:'creator-bench-fixture-'.padEnd(40,'y')};
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'bench-fixture',alg:'RS256',use:'sig'};
const override=`const realFetch=globalThis.fetch;
globalThis.fetch=(url,...rest)=>String(url)==='https://www.googleapis.com/oauth2/v3/certs'
? Promise.resolve(new Response(JSON.stringify({keys:[${JSON.stringify(jwk)}]}),{headers:{'cache-control':'max-age=300'}})):realFetch(url,...rest);`;
const preload='data:text/javascript;base64,'+Buffer.from(override).toString('base64');
const environment={PATH:process.env.PATH,NODE_ENV:'test',SIM_CLOUD_ACCOUNTS:'1',SIM_CLOUD_LOOPBACK_QA:'1',
 SIM_PUBLIC_ORIGIN:origin,SIM_GOOGLE_CLIENT_ID:clientId,SIM_HOST:'127.0.0.1',SIM_PORT:String(port),
 SIM_LEAGUE_OPERATOR_TOKEN:tokens.league,SIM_CREATOR_OPERATOR_TOKEN:tokens.creator,
 SIM_CLOUD_ACCOUNT_FILE:join(dir,'accounts.json'),SIM_TOURNAMENT_FILE:join(dir,'tournaments.json'),
 SIM_MAX_ROOMS:'5',SIM_MAX_ACTIVE_MATCHES:'5',SIM_MAX_CONNECTIONS:'40',SIM_COMPRESS_STATE:'1',SIM_METRICS_INTERVAL_SECONDS:'5'};
const child=spawn(process.execPath,['--max-old-space-size=384','--import',preload,'scripts/server.mjs'],{env:environment,stdio:['ignore','pipe','pipe']});
let logs='',lineBuf='',timer,heartTimer,measuring=false,measureFrom=Infinity,unexpectedDisconnects=0,heartbeatFailures=0;
const metrics=[],peers=[],players=[],operatorCookies={};
child.stdout.on('data',chunk=>{logs+=chunk;lineBuf+=chunk;const lines=lineBuf.split('\n');lineBuf=lines.pop();
 for(const line of lines)if(line.startsWith('{'))try{const obj=JSON.parse(line);if(obj.event==='room-capacity')metrics.push(obj)}catch{}});
child.stderr.on('data',chunk=>logs+=chunk);
const now=()=>performance.now();
const roles=['striker','support','defender'];
async function post(path,input,cookie,headers={}) {
 const res=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...headers},body:JSON.stringify(input),signal:AbortSignal.timeout(6000)});
 return {status:res.status,body:await res.json(),cookies:res.headers.getSetCookie()};
}
async function login(sub) {
 const nonce=await post('/api/cloud/nonce',{});assert.equal(nonce.status,200,'nonce: '+JSON.stringify(nonce.body));
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url'),t=Math.floor(Date.now()/1000);
 const data=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({iss:'https://accounts.google.com',aud:clientId,sub,iat:t,exp:t+300,nonce:nonce.body.nonce});
 const credential=data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
 const result=await post('/api/cloud/login',{credential},nonce.cookies[0].split(';')[0]);
 assert.equal(result.status,200,'login: '+JSON.stringify(result.body));
 return {cookie:result.cookies[0].split(';')[0],id:result.body.account.id};
}
async function player(index) {
 const brand=Math.floor(index/6)<3?'league':'creator';
 const account=await login('synthetic-load-'+index);
 const operator=operatorCookies[brand];
 const order=await post('/api/cloud/operator/order/create',{accountId:account.id,plan:'player',amountNTD:999,requestId:crypto.randomUUID(),note:'synthetic load only'},operator);
 assert.equal(order.status,201,'synthetic order '+JSON.stringify(order.body));
 const orderId=order.body.order.id;
 const confirm=await post('/api/cloud/operator/order/confirm',{orderId,receivedNTD:999,receiptReference:'LOADQA-'+index,confirmed:true},operator);
 assert.equal(confirm.status,200,'synthetic payment '+JSON.stringify(confirm.body));
 const activated=await post('/api/cloud/operator/order/activate',{orderId,confirmed:true},operator);
 assert.equal(activated.status,200,'synthetic activation '+JSON.stringify(activated.body));
 const play=await post('/api/cloud/play/start',{brand,takeOver:false},account.cookie);
 assert.equal(play.status,200);return {...account,brand,lease:play.body.lease};
}
async function until(predicate,label,timeout=16000) {
 const end=now()+timeout;while(now()<end){if(predicate())return;await delay(25);}
 throw Error(label+'; '+peers.map(p=>p.error).filter(Boolean).join(', '));
}
async function connect(account) {
 const ws=new WebSocket(origin.replace('http','ws')+'/room',['sim-play.'+account.lease],{origin,headers:{Cookie:account.cookie}});
 const peer={account,ws,gaps:[],pings:[],lastState:0,states:0,bytes:0,
  send(message){ws.send(JSON.stringify(message))}};
 peers.push(peer);
 ws.on('upgrade',r=>{peer.transport=r.socket});
 ws.on('close',()=>{if(measuring&&peer.joined)unexpectedDisconnects++});
 ws.on('error',()=>{});
 ws.on('message',raw=>{
  const msg=JSON.parse(raw);
  if(msg.type==='lobby')peer.lobby=msg;
  if(msg.type==='joined')peer.joined=msg;
  if(msg.type==='error')peer.error=msg.code??msg.message;
  if(msg.type==='pong'&&msg.now>=measureFrom)peer.pings.push(now()-msg.now);
  if(msg.type==='state'){
   peer.phase=msg.state.phase;if(!measuring)return;
   const t=now();if(peer.lastState)peer.gaps.push(t-peer.lastState);peer.lastState=t;peer.states++;peer.bytes+=raw.byteLength;
  }
 });
 await once(ws,'open');return peer;
}
async function startRoom(group) {
 const owner=await connect(group[0]);owner.send({type:'create',size:3,roundSeconds:180,fillAI:false,competitive:true});
 await until(()=>owner.joined,'room creation');
 const room=[owner,...await Promise.all(group.slice(1).map(connect))];
 for(const [i,peer] of room.entries()){
  if(i)peer.send({type:'join',room:owner.joined.room});
  await until(()=>peer.joined,'join');peer.send({type:'seat',team:Math.floor(i/3),role:roles[i%3]});
 }
 await until(()=>owner.lobby.members.filter(m=>m.team!==null).length===6,'six distinct seats');
 owner.send({type:'fill-ai',enabled:false});room.forEach(p=>p.send({type:'ready'}));
 await until(()=>owner.lobby.members.every(m=>m.ready),'ready');
 owner.send({type:'start',setSeconds:300});
 await until(()=>room.every(p=>p.phase),'start');
 return room;
}
const percentile=(values,p)=>{const v=values.toSorted((a,b)=>a-b);return v.length?+v[Math.floor((v.length-1)*p)].toFixed(1):null};
try {
 let ready=false;
 for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error(logs);try{if((await fetch(origin+'/healthz')).ok){ready=true;break}}catch{}await delay(50);}
 assert(ready,logs);
 for(const brand of Object.keys(tokens)){const op=await post('/api/cloud/operator/login',{brand,operatorId:brand+'-qa',secret:tokens[brand]});assert.equal(op.status,200);operatorCookies[brand]=op.cookies[0].split(';')[0];}
 const begin=now();
 // All peers share loopback IP, reproducing a school behind a single NAT.
 players.push(...await Promise.all(Array.from({length:30},(_,i)=>player(i))));
 const loginAndActivationMs=Math.round(now()-begin);
 assert.equal(new Set(players.map(p=>p.id)).size,30);
 const rooms=await Promise.all(Array.from({length:5},(_,i)=>startRoom(players.slice(i*6,i*6+6))));
 const live=rooms.flat();
 assert.equal(live.length,30);
 const overflowAccount=await player(30);const overflow=await connect(overflowAccount);
 overflow.send({type:'create',size:3});await until(()=>overflow.error==='room-capacity','extra room rejection');overflow.ws.terminate();
 const heartbeat=async()=>{const statuses=await Promise.all(players.map(p=>post('/api/cloud/play/heartbeat',{lease:p.lease},p.cookie).catch(()=>({status:0}))));heartbeatFailures+=statuses.filter(r=>r.status!==200).length};
 await heartbeat();heartTimer=setInterval(heartbeat,15000);
 await delay(5000);
 for(const peer of live){peer.send({type:'action',action:'arm'});peer.startRead=peer.transport.bytesRead;}
 measureFrom=now();measuring=true;let beat=0;
 timer=setInterval(()=>{beat++;for(const [index,peer] of live.entries()){
  if(peer.ws.readyState!==WebSocket.OPEN)continue;
  peer.send({type:'input',input:{yaw:.15*Math.sin(beat/21+index),pitch:.38,roll:.14*Math.cos(beat/32+index),throttle:beat<60?.43:0}});
  if(beat%30===0)peer.send({type:'ping',now:now()});
 }},34);
 await delay(seconds*1000);measuring=false;clearInterval(timer);clearInterval(heartTimer);
 const steady=metrics.filter(p=>p.activeMatches===5);
 assert(steady.length);assert(live.every(p=>!p.error&&p.states>seconds*10));assert.equal(unexpectedDisconnects,0);assert.equal(heartbeatFailures,0);
 console.log(JSON.stringify({rooms:5,simulatedPlayers:30,leagueRooms:3,creatorRooms:2,seconds,loginAndActivationMs,
   heartbeatFailures,unexpectedDisconnects,rejectedExtraRoom:true,compression:true,
   websocketWireMbps:+(live.reduce((n,p)=>n+p.transport.bytesRead-p.startRead,0)*8/seconds/1e6).toFixed(2),
   stateGapP95Ms:percentile(live.flatMap(p=>p.gaps),.95),localPingP95Ms:percentile(live.flatMap(p=>p.pings),.95),
   minStateRate:+(Math.min(...live.map(p=>p.states))/seconds).toFixed(1),
   peakCpuPercent:Math.max(...steady.map(p=>p.oneCpuPercent)),peakRssMiB:Math.max(...steady.map(p=>p.rssMiB))}));
} finally {
 measuring=false;clearInterval(timer);clearInterval(heartTimer);
 for(const p of peers)p.ws.terminate();
 if(child.exitCode===null){child.kill();await once(child,'exit')}
 await rm(dir,{recursive:true,force:true});
}
