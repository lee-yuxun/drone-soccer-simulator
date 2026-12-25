// Local filesystem only. No network transfers, deletion, or production writeback.
// A restore must target a NEW file; stop the server separately before using it.
import {createHash} from 'node:crypto';
import {mkdir,open,readFile,lstat} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function schema(bytes){
 const value=JSON.parse(bytes.toString('utf8'));
 if(value?.version!==1||!['accounts','entitlements','orders'].every(k=>value[k]&&typeof value[k]==='object'&&!Array.isArray(value[k])))
  throw Error('Not a supported cloud account store');
 return value;
}
async function privateFile(path,bytes){
 const handle=await open(path,'wx',0o600);
 try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
}
async function verifyDirectory(path){const info=await lstat(path);if(!info.isDirectory()||info.isSymbolicLink())throw Error('Backup must be a normal directory');}
async function verifyFile(path){const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink())throw Error('Not a normal file');}
export async function backupStore(source,dest){
 source=resolve(source);dest=resolve(dest);
 await verifyFile(source);
 // The server persists via atomic rename, so a single read obtains an entire committed snapshot.
 const bytes=await readFile(source);schema(bytes);
 await mkdir(dest,{recursive:false,mode:0o700});await verifyDirectory(dest);
 const manifest={format:1,createdAt:new Date().toISOString(),file:'cloud-accounts.json',bytes:bytes.length,sha256:hash(bytes)};
 await privateFile(join(dest,manifest.file),bytes);
 await privateFile(join(dest,'manifest.json'),Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
 await inspectBackup(dest);
 return manifest;
}
export async function inspectBackup(dir){
 dir=resolve(dir);await verifyDirectory(dir);
 await verifyFile(join(dir,'manifest.json'));
 const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
 if(manifest?.format!==1||manifest.file!=='cloud-accounts.json'||!Number.isSafeInteger(manifest.bytes)||!/^[a-f0-9]{64}$/.test(manifest.sha256))
  throw Error('Invalid backup manifest');
 const file=join(dir,manifest.file);await verifyFile(file);
 const bytes=await readFile(file);
 if(bytes.length!==manifest.bytes||hash(bytes)!==manifest.sha256)throw Error('Backup integrity check failed');
 schema(bytes);return {manifest,bytes};
}
export async function restoreStore(dir,dest){
 dest=resolve(dest);const {manifest,bytes}=await inspectBackup(dir);
 await verifyDirectory(dirname(dest));
 await privateFile(dest,bytes);await verifyFile(dest);
 if(hash(await readFile(dest))!==manifest.sha256)throw Error('Restore readback failed');
 return manifest;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const [verb,source,destination]=process.argv.slice(2);
 try{
  let result;
  if(verb==='backup'&&source&&destination)result=await backupStore(source,destination);
  else if(verb==='verify'&&source&&!destination)result=(await inspectBackup(source)).manifest;
  else if(verb==='restore-new'&&source&&destination)result=await restoreStore(source,destination);
  else throw Error('Usage: cloud-store-backup.mjs backup INPUT NEW_DIR | verify BACKUP_DIR | restore-new BACKUP_DIR NEW_FILE');
  console.log(JSON.stringify({ok:true,sha256:result.sha256,bytes:result.bytes}));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
