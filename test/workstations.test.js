import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess } from '../scripts/access.mjs';

test('workstation membership and equipment licenses are separately managed and durable', async t => {
  const dir = mkdtempSync(join(tmpdir(),'soc-stations-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'auth.json');
  const key = 'synthetic-admin-token-for-workstation-tests';
  const origin = 'https://test.example';
  writeFileSync(path, JSON.stringify({version:1,accounts:[{serial:'OLD-01',plan:'trial',enabled:true,
    usedMs:120000,trialMs:780000,passwordHash:'0'.repeat(64)}]}));
  const settings = {path,adminToken:key,origin,secure:true,deviceLicenses:true};
  let access = createAccess(settings);
  const auth = {authorization:'Bearer '+key};
  async function call(endpoint, payload, headers = auth) {
    const result = {};
    await access.route({method:payload === undefined ? 'GET' : 'POST',headers:{origin,...headers},
      socket:{remoteAddress:'127.0.0.1'},async *[Symbol.asyncIterator]() {yield JSON.stringify(payload);}},
    {writeHead(code,headers){Object.assign(result,{code,headers});},end(data){result.body=JSON.parse(data);}},endpoint);
    return result;
  }
  const accounts = '/api/admin/accounts', stations='/api/admin/workstations';
  const action = body => call(stations,body);
  assert.equal((await call(stations,undefined,{})).code,401);
  assert.equal((await call(stations,{action:'create',name:'未授權'},{...auth,origin:'https://elsewhere.example'})).code,403);
  let r = await call(accounts);
  assert.deepEqual(r.body.workstations,[{id:null,name:'未分組',total:1,enabled:1}]);
  assert.equal(r.body.accounts[0].stationId,null);
  const a = (await action({action:'create',name:' 五結教室 A '})).body.selectedStationId;
  const b = (await action({action:'create',name:'校管 Chromebook '})).body.selectedStationId;
  assert.ok(a && b && a!==b);
  assert.equal((await action({action:'create',name:'五結教室 A'})).code,409);
  assert.equal((await action({action:'rename',stationId:b,name:'校管 Chromebook B'})).code,200);
  const draft = {serial:'NEW-01',plan:'paid',enabled:true,trialMinutes:null,recommendedRelease:'1.2.0',stationId:a,createOnly:true};
  assert.equal((await call(accounts,{...draft,stationId:'missing'})).code,400);
  const created = await call(accounts,draft);
  assert.ok(created.body.password);
  assert.equal((await call(accounts,draft)).code,409);
  assert.equal((await call(accounts,{...draft,stationId:b,createOnly:false})).code,409);
  const login=await call('/api/access/login',{serial:draft.serial,password:created.body.password},{});
  const cookie=[login.headers['Set-Cookie']].flat().map(c=>c.split(';')[0]).join('; ');
  assert.equal(login.body.bound,true);
  const move = (serials,src,dest) => action({action:'move',serials,expectedStationId:src,stationId:dest});
  assert.equal((await action({action:'remove',stationId:a})).code,409);
  assert.equal((await move(['NEW-01','OLD-01'],a,b)).code,409);
  assert.equal((await call(accounts)).body.accounts.find(a=>a.serial==='NEW-01').stationId,a);
  assert.equal((await move(['NEW-01'],a,b)).code,200);
  assert.equal((await move(['OLD-01'],null,b)).code,200);
  const retained = await call('/api/access/session',{}, {cookie});
  assert.equal(retained.code,200);
  assert.equal(retained.body.recommendedRelease,'1.2.0');
  r=await call(accounts);
  assert.equal(r.body.workstations.find(row=>row.id===b).total,2);
  assert.equal((await action({action:'remove',stationId:a})).code,200);
  assert.equal((await move(['NEW-01','OLD-01'],b,null)).code,200);
  access=createAccess(settings);
  r=await call(accounts);
  assert.equal(r.body.workstations[0].total,2);
  assert.deepEqual(r.body.accounts.map(a=>[a.serial,a.stationId,a.plan,a.enabled,a.bound]),[
    ['NEW-01',null,'paid',true,true],['OLD-01',null,'trial',true,false],
  ]);
  assert.equal(r.body.accounts.find(a=>a.serial==='OLD-01').usedSeconds,120);
  assert.equal(r.body.workstations[1].name,'校管 Chromebook B');
  assert.equal(r.body.workstations[1].total,0);
});
