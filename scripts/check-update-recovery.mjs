import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdir, mkdtemp, rm, readFile, copyFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

if (!process.argv[2]) throw Error('Pass a checkout of the previous browser QA version before workstations.');
const previous = resolve(process.argv[2]);
const data = await mkdtemp(join(tmpdir(),'soccer-update-test-'));
const file = join(data,'qa-accounts.json');
const portProbe = createServer().listen(0,'127.0.0.1');
await once(portProbe,'listening');
const port = portProbe.address().port;
await new Promise(r=>portProbe.close(r));
const origin = 'http://127.0.0.1:'+port;
const fakeKey = 'qa-only-fake-token-for-the-prior-release';
let child, adminKey;
async function open(version, opts={}) {
  const cwd = opts.old ? previous : process.cwd();
  const env = {PATH:process.env.PATH,HOME:process.env.HOME,
    ...(opts.old ? {SIM_HOST:'127.0.0.1',SIM_PORT:String(port),SIM_DEVICE_LICENSES:'1',SIM_BROWSER_LICENSE_QA:'1',
      SIM_ACCOUNT_FILE:opts.file ?? file,SIM_TOURNAMENT_FILE:join(data,'old-tournaments.json'),SIM_ADMIN_TOKEN:fakeKey,SIM_RELEASE_VERSION:version} :
      {KLEAGUE_LOCAL_PORT:String(port),KLEAGUE_QA_DATA_DIR:data,KLEAGUE_QA_RELEASE:version})};
  child = spawn(process.execPath, opts.old ? ['scripts/server.mjs'] : ['scripts/local-workstation.mjs','admin'],
    {cwd, env,stdio:['ignore','pipe','inherit']});
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('server exited');})]);
  for (let i=0;i<100;i++) {
    if (await fetch(origin+'/healthz').then(r=>r.ok,()=>false)) {
      if (opts.old) adminKey=fakeKey;
      else adminKey = (await readFile(join(data,'admin-key.txt'),'utf8')).trim();
      return;
    }
    await wait(40);
  }
  throw Error('health check failed');
}
async function close(){
  if (!child || child.exitCode!==null || child.signalCode!==null)return;
  const done=once(child,'exit'); child.kill(); await done;
}
async function call(path, options={}){
  const headers={origin};
  if(options.admin)headers.authorization='Bearer '+adminKey;
  if(options.cookie)headers.cookie=options.cookie;
  if(options.data)headers['content-type']='application/json';
  const res=await fetch(origin+path,{headers,method:options.data?'POST':'GET',body:options.data && JSON.stringify(options.data)});
  return{code:res.status,body:await res.json(),cookie:res.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ')};
}
const account='/api/admin/accounts';
const login='/api/access/login';
const get=()=>call(account,{admin:true});
try{
  await open('qa-previous',{old:true});
  const old=await call(account,{admin:true,data:{serial:'UPDATE-TEST-01',plan:'paid',enabled:true,trialMinutes:null,recommendedRelease:'qa-candidate'}});
  assert.equal(old.code,200);
  const password=old.body.password;
  const first=await call(login,{data:{serial:'UPDATE-TEST-01',password}});
  assert.equal(first.body.installedRelease,'qa-previous');
  assert.equal(first.body.bound,true);
  const installation=first.cookie.split('; ').find(s=>s.startsWith('drone_installation='));
  await close();
  const backup = join(data,'before-update.json'); await copyFile(file,backup);

  await open('qa-candidate');
  const admin=await fetch(origin+'/admin.html');assert.equal(admin.status,200);
  assert.match(await admin.text(),/工作站管理/);
  assert.equal((await call(account)).code,401);
  assert.match(adminKey,/^[a-f0-9]{64}$/);
  if (process.platform!=='win32')assert.equal((await stat(join(data,'admin-key.txt'))).mode & 0o777,0o600);
  assert.equal((await get()).body.workstations[0].total,1);
  const newLogin=await call(login,{cookie:installation,data:{serial:'UPDATE-TEST-01',password}});
  assert.equal(newLogin.body.installedRelease,'qa-candidate');
  assert.equal(newLogin.body.bound,true);
  const station=(await call('/api/admin/workstations',{admin:true,data:{action:'create',name:'更新驗收工作站'}})).body.selectedStationId;
  assert.ok(station);
  const moved=await call('/api/admin/workstations',{admin:true,data:{action:'move',stationId:station,expectedStationId:null,serials:['UPDATE-TEST-01']}});
  assert.equal(moved.code,200);
  await close();
  const candidateBackup=join(data,'candidate-backup.json');await copyFile(file,candidateBackup);

  const rollback=join(data,'rollback','qa-accounts.json');
  await mkdir(join(data,'rollback'));await copyFile(backup,rollback);
  await open('qa-previous',{old:true,file:rollback});
  assert.equal((await call(login,{cookie:installation,data:{serial:'UPDATE-TEST-01',password}})).code,200);
  assert.equal((await get()).body.accounts[0].bound,true);
  await close();

  await rm(file);await copyFile(candidateBackup,file);
  await open('qa-candidate');
  assert.equal((await get()).body.workstations.find(s=>s.id===station).total,1);
  assert.equal((await call(login,{cookie:installation,data:{serial:'UPDATE-TEST-01',password}})).body.bound,true);
  console.log('Previous release → candidate: binding, workstation assignment, localhost admin, private key permissions, paired rollback, and candidate backup restore verified.');
} finally {await close();await rm(data,{recursive:true,force:true});}
