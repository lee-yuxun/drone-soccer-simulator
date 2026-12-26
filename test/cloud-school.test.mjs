import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { createHash, randomUUID } from 'node:crypto';
import { createCloudAccess } from '../scripts/cloud-access.mjs';
import { parseOperators } from '../scripts/cloud-operator.mjs';
const origin='https://candidate.invalid',clientId='test.apps.googleusercontent.com';
const credentials=[{brand:'league',id:'operator-a',secret:'a'.repeat(40)},
 {brand:'league',id:'operator-c',secret:'c'.repeat(40)},{brand:'creator',id:'operator-b',secret:'b'.repeat(40)}];
const userId=name=>createHash('sha256').update(name).digest('hex');
function fixture(){
  let clock=Date.UTC(2026,11,25,12),failure=false;
  let state={version:1,accounts:{},entitlements:{},orders:{}};
  const cloud=createCloudAccess({origin,secure:true,clientId,operatorWorkbench:true,operatorConfig:credentials,
    now:()=>clock,store:{load:()=>state,save:next=>{if(failure)throw Error('write failed');state=next;}},
    verifier:async credential=>{if(credential==='invalid')throw Error('invalid');return userId(credential);}});
  return {cloud,state:()=>state,advance:ms=>clock+=ms,fail:value=>failure=value};
}
async function req(cloud,path,input,headers={},method='POST'){
  const request=Readable.from([Buffer.from(JSON.stringify(input??{}))]);
  request.headers={origin,'content-type':'application/json',...headers};request.method=method;
  request.url=path;request.socket={remoteAddress:'127.0.0.1'};
  let output;const res={writeHead(status,headers){this.status=status;this.headers=headers;},
    end(body){output={status:this.status,headers:this.headers,body:JSON.parse(body)};}};
  await cloud.route(request,res,path.split('?')[0]);return output;
}
const firstCookie=r=>({cookie:(Array.isArray(r.headers['Set-Cookie'])?r.headers['Set-Cookie'][0]:r.headers['Set-Cookie']).split(';')[0]});
async function buyer(cloud,name='userA'){
  const n=await req(cloud,'/api/cloud/nonce',{});assert.equal(n.status,200);
  const s=await req(cloud,'/api/cloud/login',{credential:name},firstCookie(n));assert.equal(s.status,200);
  return {headers:firstCookie(s),id:s.body.account.id};
}
async function operator(cloud,index=0){
  const {brand,id:operatorId,secret}=credentials[index];
  const s=await req(cloud,'/api/cloud/operator/login',{brand,operatorId,secret});assert.equal(s.status,200);
  assert.match(s.headers['Set-Cookie'],/HttpOnly; SameSite=Strict; Max-Age=1800; Secure/);
  assert.equal(s.body.operator.operatorId,operatorId);
  return firstCookie(s);
}
const op=(cloud,path,input,headers,method='POST')=>req(cloud,'/api/cloud/operator/'+path,input,headers,method);
const draft=(id,patch={})=>({accountId:id,plan:'player',amountNTD:999,note:'internal QA',requestId:randomUUID(),...patch});
async function create(cloud,operator,buyer,patch){
  const r=await op(cloud,'order/create',draft(buyer.id,patch),operator);assert.equal(r.status,201);return r.body.order;
}
async function confirm(cloud,operator,order){
  return op(cloud,'order/confirm',{orderId:order.id,receivedNTD:order.amountNTD,receiptReference:'QA-receipt-private',confirmed:true},operator);
}
async function activate(cloud,operator,id){
  return op(cloud,'order/activate',{orderId:id,confirmed:true},operator);
}

test('school purchase gate, cap, isolated device seats, credential rotation and renewal',async()=>{
  const {cloud,state,advance}=fixture(), owner=await buyer(cloud,'schoolA'), other=await buyer(cloud,'schoolB');
  const league=await operator(cloud,0), creator=await operator(cloud,2);
  assert.equal((await op(cloud,'order/create',draft(owner.id,{schoolSeats:2}),league)).status,400);
  const input=draft(owner.id,{schoolSeats:2});
  const order=(await op(cloud,'order/create',input,creator)).body.order;
  assert.equal(order.schoolSeats,2);
  assert.equal((await op(cloud,'order/create',input,creator)).body.idempotent,true);
  assert.equal((await activate(cloud,creator,order.id)).status,409);
  await confirm(cloud,creator,order);await activate(cloud,creator,order.id);
  const expires=state().schools[owner.id].expiresAt;
  assert.equal((await activate(cloud,creator,order.id)).body.idempotent,true);
  assert.equal(state().schools[owner.id].expiresAt,expires);
  assert.equal((await req(cloud,'/api/cloud/play/start',{brand:'creator'},owner.headers)).status,403);
  const school=(name,body,headers=owner.headers,method='POST')=>req(cloud,'/api/cloud/school'+name,body,headers,method);
  const a=(await school('/seat/create',{name:'Desk A'})).body,b=(await school('/seat/create',{name:'Desk B'})).body;
  assert.equal((await school('/seat/create',{name:'Desk C'})).status,409);
  assert.equal((await school('/seat/create',{name:'Desk A'})).status,409);
  assert.equal((await school('/seat/reissue',{seatId:a.seat.seatId,confirmed:true},other.headers)).status,403);
  assert.ok(!JSON.stringify(state()).includes(a.credential));
  assert.ok(!JSON.stringify((await school('',{},owner.headers,'GET')).body).includes(a.credential));
  const device=async d=>school('/device/login',{seatId:d.seat.seatId,credential:d.credential},{});
  const da=await device(a),db=await device(b);
  assert.equal(da.status,200);assert.equal(db.status,200);
  const ah=firstCookie(da),bh=firstCookie(db);
  assert.equal((await school('',{},ah,'GET')).status,403);
  assert.equal((await req(cloud,'/api/cloud/orders',{},ah,'GET')).status,403);
  assert.equal((await req(cloud,'/api/cloud/play/start',{brand:'league'},ah)).status,403);
  const pa=await req(cloud,'/api/cloud/play/start',{brand:'creator'},ah);
  const pb=await req(cloud,'/api/cloud/play/start',{brand:'creator'},bh);
  assert.equal(pa.status,200);assert.equal(pb.status,200);
  const again=firstCookie(await device(a));
  assert.equal((await req(cloud,'/api/cloud/play/start',{brand:'creator'},again)).status,409);
  const reissued=(await school('/seat/reissue',{seatId:a.seat.seatId,confirmed:true})).body;
  assert.equal((await device(a)).status,401);
  assert.equal((await req(cloud,'/api/cloud/play/heartbeat',{lease:pa.body.lease},ah)).status,401);
  assert.equal((await device(reissued)).status,200);
  assert.equal((await school('/seat/revoke',{seatId:b.seat.seatId,confirmed:true})).status,200);
  assert.equal((await device(b)).status,401);
  assert.equal((await req(cloud,'/api/cloud/play/heartbeat',{lease:pb.body.lease},bh)).status,401);
  const renew=await create(cloud,creator,owner,{schoolSeats:1});
  await confirm(cloud,creator,renew);await activate(cloud,creator,renew.id);
  assert.equal(state().schools[owner.id].seatLimit,1);
  assert.equal(state().schools[owner.id].expiresAt,expires+365*86400000);
  advance(2*365*86400000+1);cloud.prune();
  assert.equal((await device(reissued)).status,401);
});
test('school operator revocation is separate from personal license, and isolates active schools',async()=>{
  const {cloud,state}=fixture(),a=await buyer(cloud,'owner1'),b=await buyer(cloud,'owner2');
  const league=await operator(cloud,0),creator=await operator(cloud,2);
  for(const owner of [a,b]){
    const o=await create(cloud,creator,owner,{schoolSeats:2});await confirm(cloud,creator,o);await activate(cloud,creator,o.id);
  }
  const personal=await create(cloud,creator,a);await confirm(cloud,creator,personal);await activate(cloud,creator,personal.id);
  const sr=(name,input,headers=a.headers)=>req(cloud,'/api/cloud/school'+name,input,headers);
  const seat=(await sr('/seat/create',{name:'First'})).body;
  await sr('/seat/create',{name:'Second'});
  assert.equal((await op(cloud,'order/create',draft(a.id,{schoolSeats:1}),creator)).status,409);
  assert.equal((await sr('/seat/revoke',{seatId:seat.seat.seatId,confirmed:true},b.headers)).status,404);
  const input={accountId:a.id,confirmed:true,reason:'synthetic only'};
  assert.equal((await op(cloud,'school/revoke',input,league)).status,403);
  assert.equal((await op(cloud,'school/revoke',input,creator)).status,200);
  assert.equal(state().schools[a.id].revoked,true);
  assert.equal(state().schools[b.id].revoked,false);
  assert.equal(state().entitlements[a.id+':creator'].revoked,false);
  assert.equal((await sr('/device/login',{seatId:seat.seat.seatId,credential:seat.credential},{})).status,401);
  const renew=await create(cloud,creator,a,{schoolSeats:1});await confirm(cloud,creator,renew);await activate(cloud,creator,renew.id);
  assert.equal((await sr('/device/login',{seatId:seat.seat.seatId,credential:seat.credential},{})).status,401);
});

test('batch school provisioning is all-or-nothing, bounded and credentials are shown once',async()=>{
  const {cloud,state,fail}=fixture(),owner=await buyer(cloud,'batch-owner'),other=await buyer(cloud,'batch-other');
  const creator=await operator(cloud,2);
  const order=await create(cloud,creator,owner,{schoolSeats:100});await confirm(cloud,creator,order);await activate(cloud,creator,order.id);
  const batch=(input,h=owner.headers)=>req(cloud,'/api/cloud/school/seat/batch-create',input,h);
  const createBatch={prefix:'電腦教室',start:1,count:30};
  assert.equal((await batch(createBatch,other.headers)).status,403);
  assert.equal((await batch({...createBatch,count:101})).status,400);
  assert.equal((await batch({...createBatch,start:99999})).status,400);
  assert.equal((await batch({...createBatch,prefix:'bad\nname'})).status,400);
  fail(true);await assert.rejects(batch(createBatch),/write failed/);fail(false);
  assert.equal(Object.keys(state().schoolSeats??{}).length,0);
  const issued=await batch(createBatch);assert.equal(issued.status,201);
  const devices=issued.body.devices;assert.equal(devices.length,30);
  assert.equal(devices[0].seat.name,'電腦教室-001');assert.equal(devices.at(-1).seat.name,'電腦教室-030');
  assert.equal(new Set(devices.map(d=>d.credential)).size,30);
  assert.equal(new Set(devices.map(d=>d.seat.seatId)).size,30);
  assert.equal((await batch(createBatch)).status,409);
  assert.equal((await batch({prefix:'電腦教室',start:30,count:2})).status,409);
  assert.equal((await batch({prefix:'電腦教室',start:31,count:71})).status,409);
  assert.equal(Object.keys(state().schoolSeats).length,30);
  const view=(await req(cloud,'/api/cloud/school',{},owner.headers,'GET')).body;
  assert.equal(view.seats.length,30);
  for(const d of devices){assert.ok(!JSON.stringify(state()).includes(d.credential));assert.ok(!JSON.stringify(view).includes(d.credential));}
  const {seat,credential}=devices[0];
  const login=await req(cloud,'/api/cloud/school/device/login',{seatId:seat.seatId,credential});assert.equal(login.status,200);
  assert.equal((await batch({prefix:'x',start:1,count:1},firstCookie(login))).status,403);
  const rest=await batch({prefix:'電腦教室',start:31,count:70});
  assert.equal(rest.status,201);assert.equal(rest.body.devices.length,70);
  assert.equal((await batch({prefix:'電腦教室',start:101,count:1})).status,409);
});
