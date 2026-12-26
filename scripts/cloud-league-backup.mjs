// Maintenance-only backup for both private account and league stores.
// Pause writes/stop the server before each coordinated snapshot.
// Restore targets a NEW directory; this code never overwrites existing data.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateLeagueResults} from './league-standings.mjs';
const names=['cloud-accounts.json','league-results.json'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function directory(path){const i=await lstat(path);if(!i.isDirectory()||i.isSymbolicLink())throw Error('Not a normal directory');}
async function readNormal(path){const i=await lstat(path);if(!i.isFile()||i.isSymbolicLink())throw Error('Not a normal file');return readFile(path);}
async function writeNew(path,bytes){const h=await open(path,'wx',0o600);try{await h.writeFile(bytes);await h.sync()}finally{await h.close()}}
function validate(name,bytes){
 const value=JSON.parse(bytes.toString('utf8'));
 if(name===names[0]){
  if(value?.version!==1||!['accounts','entitlements','orders'].every(k=>value[k]&&typeof value[k]==='object'&&!Array.isArray(value[k])))
   throw Error('Not a supported account store');
 }else{
  if(validateLeagueResults(value)===false)throw Error('Not a supported league store');
 }
}
async function readStores(source){
 await directory(source);const out=new Map();
 for(const name of names){const bytes=await readNormal(join(source,name));validate(name,bytes);out.set(name,bytes);}
 return out;
}
export async function backupLeagueBundle(source,dest){
 source=resolve(source);dest=resolve(dest);
 // Read and validate BOTH stores before creating the destination.
 const data=await readStores(source);
 const manifest={format:1,createdAt:new Date().toISOString(),files:names.map(name=>({name,bytes:data.get(name).length,sha256:hash(data.get(name))}))};
 await mkdir(dest,{recursive:false,mode:0o700});await directory(dest);
 for(const name of names)await writeNew(join(dest,name),data.get(name));
 await writeNew(join(dest,'manifest.json'),Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
 await inspectLeagueBundle(dest);return manifest;
}
export async function inspectLeagueBundle(dir){
 dir=resolve(dir);await directory(dir);
 const manifest=JSON.parse((await readNormal(join(dir,'manifest.json'))).toString('utf8'));
 if(manifest?.format!==1||!Array.isArray(manifest.files)||manifest.files.length!==names.length||
   names.some((name,i)=>{const f=manifest.files[i];return f?.name!==name||!Number.isSafeInteger(f.bytes)||f.bytes<1||!/^[a-f0-9]{64}$/.test(f.sha256)}))
  throw Error('Invalid manifest');
 const data=await readStores(dir);
 for(const item of manifest.files){const bytes=data.get(item.name);if(bytes.length!==item.bytes||hash(bytes)!==item.sha256)throw Error('Backup integrity check failed');}
 return {manifest,data};
}
export async function restoreLeagueBundle(dir,dest){
 dest=resolve(dest);const {manifest,data}=await inspectLeagueBundle(dir);
 await mkdir(dest,{recursive:false,mode:0o700});await directory(dest);
 for(const name of names){await writeNew(join(dest,name),data.get(name));if(hash(await readNormal(join(dest,name)))!==hash(data.get(name)))throw Error('Restore readback failed');}
 return manifest;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const [verb,source,dest]=process.argv.slice(2);
 try{
  let manifest;
  if(verb==='backup'&&source&&dest)manifest=await backupLeagueBundle(source,dest);
  else if(verb==='verify'&&source&&!dest)manifest=(await inspectLeagueBundle(source)).manifest;
  else if(verb==='restore-new'&&source&&dest)manifest=await restoreLeagueBundle(source,dest);
  else throw Error('Usage: cloud-league-backup.mjs backup DATA_DIR NEW_BACKUP_DIR | verify BACKUP_DIR | restore-new BACKUP_DIR NEW_DATA_DIR');
  console.log(JSON.stringify({ok:true,files:manifest.files}));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
