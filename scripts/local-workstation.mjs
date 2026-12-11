import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const mode = process.argv[2];
if (!['admin','lan'].includes(mode)) {
  console.error('請指定 admin（本機授權測試）或 lan（區網對戰／賽事）。');
  process.exit(2);
}
const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.KLEAGUE_LOCAL_PORT ?? (mode === 'admin' ? 8771 : 8766));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('本機服務連接埠必須在 1024–65535。');
const base = process.platform === 'darwin' ? join(homedir(),'Library','Application Support') :
  process.platform === 'win32' ? (process.env.LOCALAPPDATA || homedir()) :
    process.env.XDG_DATA_HOME || join(homedir(),'.local','share');
const data = resolve(process.env.KLEAGUE_QA_DATA_DIR ?? join(base,'KLeague 模擬器驗收'));
mkdirSync(data,{recursive:true,mode:0o700});
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !/^(?:SIM_|NODE_ENV$|NODE_OPTIONS$|NODE_PATH$|PORT$)/.test(name)));
env.SIM_PORT = String(port);
if (mode === 'admin') {
  const file = join(data,'admin-key.txt');
  try { writeFileSync(file,randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600}); }
  catch (problem) { if (problem.code !== 'EEXIST') throw problem; }
  const key = readFileSync(file,'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('本機金鑰檔格式不符。請先備份資料，再聯絡管理員。');
  Object.assign(env,{SIM_HOST:'127.0.0.1',SIM_DEVICE_LICENSES:'1',SIM_BROWSER_LICENSE_QA:'1',
    SIM_ADMIN_TOKEN:key,SIM_ACCOUNT_FILE:join(data,'qa-accounts.json'),SIM_TOURNAMENT_FILE:join(data,'qa-admin-tournaments.json'),
    SIM_RELEASE_VERSION:process.env.KLEAGUE_QA_RELEASE ?? 'qa-2026.12.11'});
  console.log('本機測試後台：http://127.0.0.1:'+port+'/admin.html');
  console.log('初次啟動會建立專用管理金鑰；請從下列本機檔案複製，勿傳給玩家：');
  console.log(file);
} else {
  Object.assign(env,{SIM_HOST:'0.0.0.0',SIM_TOURNAMENT_FILE:join(data,'lan-tournaments.json')});
  console.log('只在信任的區網開啟，不設定公網轉發。玩家請用房主視窗顯示的 Wi-Fi 網址。');
}
const args = mode === 'lan' ? ['scripts/server.mjs','--lan'] : ['scripts/server.mjs'];
const child = spawn(process.execPath,args,{cwd:root,env,stdio:'inherit'});
child.on('error',e=>{console.error(e.message);process.exitCode=1;});
for (const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>{ if (child.exitCode === null) child.kill(sig); });
child.on('exit',(code,sig)=>{process.exitCode=code ?? (sig==='SIGINT'?130:143);});
