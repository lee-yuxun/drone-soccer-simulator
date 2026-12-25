import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backupStore,inspectBackup,restoreStore} from '../scripts/cloud-store-backup.mjs';
test('synthetic cloud store backup verifies and restores exact bytes without writing over an existing store',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'soc-backup-fixture-'));try{
  const source=join(dir,'source.json'),backup=join(dir,'backup'),restored=join(dir,'restored.json');
  const fake=JSON.stringify({version:1,accounts:{fake:{id:'fake'}},entitlements:{},orders:{},audit:[]});
  await writeFile(source,fake,{mode:0o600});const manifest=await backupStore(source,backup);
  assert.equal((await inspectBackup(backup)).manifest.sha256,manifest.sha256);
  await restoreStore(backup,restored);assert.equal(await readFile(restored,'utf8'),fake);
  assert.equal((await stat(restored)).mode&0o777,0o600);
  await assert.rejects(restoreStore(backup,restored),{code:'EEXIST'});
  await assert.rejects(backupStore(source,backup),{code:'EEXIST'});
  await writeFile(join(backup,'cloud-accounts.json'),fake+' ');await assert.rejects(inspectBackup(backup),/integrity/);
  assert.equal(await readFile(source,'utf8'),fake);
 }finally{await rm(dir,{recursive:true,force:true})}
});
