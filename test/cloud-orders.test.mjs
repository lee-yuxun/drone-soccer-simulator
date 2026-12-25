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
test('named operator authentication, distinct roles and legacy direct grant disabled',async()=>{
  const {cloud}=fixture(),u=await buyer(cloud);
  assert.equal((await op(cloud,'orders',{},u.headers,'GET')).status,401);
  assert.equal((await req(cloud,'/api/cloud/orders',{}, {},'GET')).status,401);
  assert.equal((await req(cloud,'/api/cloud/admin/grant',{accountId:u.id,brand:'league',orderId:'OLD',plan:'player'})).status,404);
  const bad=await op(cloud,'login',{brand:'creator',operatorId:'operator-a',secret:credentials[0].secret});
  assert.equal(bad.status,401);
  const league=await operator(cloud,0);
  assert.equal((await op(cloud,'order/create',{...draft(u.id),brand:'creator'},league)).status,403);
  assert.equal((await op(cloud,'order/create',draft(u.id),{...league,origin:'https://bad.invalid'})).status,403);
  assert.equal((await op(cloud,'logout',{},league)).status,200);
  assert.equal((await op(cloud,'orders',{},league,'GET')).status,401);
});
test('order allocation, idempotence, pending conflict and buyer privacy',async()=>{
  const {cloud,state}=fixture(),a=await buyer(cloud),b=await buyer(cloud,'userB'),league=await operator(cloud,0);
  const input=draft(a.id);
  const r=await op(cloud,'order/create',input,league);assert.equal(r.status,201);
  assert.equal(r.body.order.id,'KLG-20261225-0001');
  assert.equal((await op(cloud,'order/create',input,league)).body.idempotent,true);
  assert.equal((await op(cloud,'order/create',{...input,amountNTD:200},league)).status,409);
  const second=await op(cloud,'order/create',draft(a.id),league);
  assert.equal(second.status,409);assert.equal(second.body.orderId,r.body.order.id);
  assert.equal(Object.keys(state().commerce.orders).length,1);
  const other=await create(cloud,league,b);
  assert.equal(other.id,'KLG-20261225-0002');
  const own=(await req(cloud,'/api/cloud/orders',{},a.headers,'GET')).body;
  assert.deepEqual(own.orders.map(o=>o.orderId),[r.body.order.id]);
  assert.equal(own.orders[0].status,'pending');
  assert.deepEqual(Object.keys(own.orders[0]).sort(),['activatedAt','amountNTD','brand','createdAt','expiresAt','orderId','plan','status'].sort());
  assert.ok(!JSON.stringify(own).includes('internal QA'));
  assert.ok(!JSON.stringify(own).includes('operator-a'));
  assert.equal(Object.keys(state().entitlements).length,0);
});
test('human payment gate, receipt idempotence, activation, audit and brand isolation',async()=>{
  const {cloud,state}=fixture(),a=await buyer(cloud),league=await operator(cloud,0),league2=await operator(cloud,1),creator=await operator(cloud,2);
  const order=await create(cloud,league,a);
  assert.equal((await activate(cloud,league,order.id)).status,409);
  assert.equal((await op(cloud,'order/status',{orderId:order.id},creator)).status,404);
  assert.equal((await op(cloud,'orders',{},creator,'GET')).body.orders.length,0);
  assert.equal((await op(cloud,'order/confirm',{orderId:order.id,receivedNTD:999,receiptReference:'QA'},league)).status,400);
  assert.equal((await op(cloud,'order/confirm',{orderId:order.id,receivedNTD:998,receiptReference:'QA',confirmed:true},league)).status,400);
  assert.equal((await confirm(cloud,league2,order)).body.order.state,'paid');
  assert.equal(Object.keys(state().entitlements).length,0);
  assert.equal((await confirm(cloud,league2,order)).body.idempotent,true);
  assert.equal((await op(cloud,'order/confirm',{orderId:order.id,receivedNTD:999,receiptReference:'OTHER',confirmed:true},league)).status,409);
  assert.equal((await op(cloud,'order/activate',{orderId:order.id},league)).status,400);
  const activation=await activate(cloud,league,order.id);
  assert.equal(activation.body.order.state,'activated');assert.equal(activation.body.entitlement.active,true);
  const expiry=activation.body.entitlement.expiresAt;
  assert.equal((await op(cloud,'order/create',draft(a.id,{plan:'learning'}),league)).status,409);
  assert.equal((await activate(cloud,league,order.id)).body.entitlement.expiresAt,expiry);
  assert.deepEqual(activation.body.history.map(a=>[a.type,a.operatorId]),[
    ['order-created','operator-a'],['payment-confirmed','operator-c'],['entitlement-activated','operator-a']]);
  assert.equal((await req(cloud,'/api/cloud/session',{},a.headers,'GET')).body.entitlements[0].plan,'player');
  const play=await req(cloud,'/api/cloud/play/start',{brand:'league'},a.headers);
  assert.equal(play.body.features.onlineRooms,true);
  const buyerOrders=(await req(cloud,'/api/cloud/orders',{},a.headers,'GET')).body;
  assert.equal(buyerOrders.orders[0].status,'activated');
  assert.ok(!JSON.stringify(buyerOrders).includes('QA-receipt-private'));
  const branded=await create(cloud,creator,a,{plan:'learning',amountNTD:499});
  assert.equal(branded.id,'S3D-20261225-0001');
  assert.equal((await op(cloud,'orders',{},league,'GET')).body.orders.length,1);
  assert.equal((await op(cloud,'account/status',{accountId:a.id},creator)).body.entitlement,null);
  assert.ok(!JSON.stringify(state().commerce.audit).includes(credentials[0].secret));
});
test('activation failure rollback, cancellation constraints and revocation replay',async()=>{
  const {cloud,state,fail}=fixture(),a=await buyer(cloud),league=await operator(cloud,0);
  const order=await create(cloud,league,a);await confirm(cloud,league,order);
  assert.equal((await op(cloud,'order/cancel',{orderId:order.id,confirmed:true,reason:'QA'},league)).status,409);
  const snapshot=JSON.stringify(state());
  fail(true);await assert.rejects(activate(cloud,league,order.id));fail(false);
  assert.equal(JSON.stringify(state()),snapshot);
  await activate(cloud,league,order.id);
  const revoke=()=>op(cloud,'entitlement/revoke',{accountId:a.id,confirmed:true,reason:'QA'},league);
  assert.equal((await revoke()).status,200);assert.equal((await revoke()).body.idempotent,true);
  assert.equal((await activate(cloud,league,order.id)).body.entitlement.revoked,true);
  assert.equal((await req(cloud,'/api/cloud/play/start',{brand:'league'},a.headers)).status,403);
  const pending=await create(cloud,league,a);
  const cancel=()=>op(cloud,'order/cancel',{orderId:pending.id,confirmed:true,reason:'QA'},league);
  assert.equal((await cancel()).body.order.state,'cancelled');assert.equal((await cancel()).body.idempotent,true);
  assert.equal((await confirm(cloud,league,pending)).status,409);
});
test('buyer available trial state and 30 legitimate same-IP logins, failed login throttled',async()=>{
  const {cloud,advance}=fixture();
  const users=await Promise.all(Array.from({length:30},(_,i)=>buyer(cloud,'student-'+i)));
  assert.equal(new Set(users.map(u=>u.id)).size,30);
  const a=users[0];
  assert.deepEqual((await req(cloud,'/api/cloud/session',{},a.headers,'GET')).body.trialAvailable,['league','creator']);
  await req(cloud,'/api/cloud/play/start',{brand:'league'},a.headers);
  advance(15*60000+1000);cloud.prune();
  assert.deepEqual((await req(cloud,'/api/cloud/session',{},a.headers,'GET')).body.trialAvailable,['creator']);
  for(let i=0;i<20;i++){
    const n=await req(cloud,'/api/cloud/nonce',{});
    assert.equal((await req(cloud,'/api/cloud/login',{credential:'invalid'},{...firstCookie(n),'x-forwarded-for':'1.2.3.'+i})).status,401);
  }
  const n=await req(cloud,'/api/cloud/nonce',{});
  assert.equal((await req(cloud,'/api/cloud/login',{credential:'invalid'},{...firstCookie(n),'x-forwarded-for':'9.9.9.9'})).status,429);
});
test('operator session expiry and credentials configuration fail closed',async()=>{
  const {cloud,advance}=fixture(),league=await operator(cloud,0);
  advance(30*60000+1);cloud.prune();
  assert.equal((await op(cloud,'orders',{},league,'GET')).status,401);
  assert.throws(()=>parseOperators(undefined,{fallbackTokens:{league:'a'.repeat(32),creator:'b'.repeat(32)}}));
  assert.throws(()=>parseOperators([{...credentials[0]},{...credentials[2],secret:credentials[0].secret}]));
});
