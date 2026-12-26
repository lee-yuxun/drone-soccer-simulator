import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backupLeagueBundle,inspectLeagueBundle,restoreLeagueBundle} from '../scripts/cloud-league-backup.mjs';
const accounts={version:1,accounts:{},entitlements:{},orders:{}};
const league={version:1,results:[{id:'qa-league-001',finishedAt:Date.UTC(2026,11,25,8),size:3,
  teams:[[1,2,3],[4,5,6]].map(t=>t.map(i=>'P-'+i.toString(16).padStart(24,'0'))),wins:[2,0],sets:[[1,0],[2,1]]}]};
test('coordinated snapshot restores both original private stores, never replaces existing files',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cloud-league-backup-qa-'));
 try{
  const source=join(dir,'source'),backup=join(dir,'backup'),restored=join(dir,'restored');
  await mkdir(source,{mode:0o700});
  await writeFile(join(source,'cloud-accounts.json'),JSON.stringify(accounts),{mode:0o600});
  await writeFile(join(source,'league-results.json'),JSON.stringify(league),{mode:0o600});
  const m=await backupLeagueBundle(source,backup);assert.equal(m.files.length,2);
  await inspectLeagueBundle(backup);await restoreLeagueBundle(backup,restored);
  for(const f of m.files){assert.deepEqual(await readFile(join(restored,f.name)),await readFile(join(source,f.name)));assert.equal((await stat(join(restored,f.name))).mode&0o777,0o600);}
  await assert.rejects(restoreLeagueBundle(backup,restored),{code:'EEXIST'});
  // Even a semantically valid edited JSON cannot pass checksum verification.
  await writeFile(join(backup,'league-results.json'),JSON.stringify(league)+' ');
  await assert.rejects(inspectLeagueBundle(backup),/integrity/);
  assert.deepEqual(JSON.parse(await readFile(join(source,'league-results.json'),'utf8')),league);
 }finally{await rm(dir,{recursive:true,force:true})}
});
test('missing or malformed league store fails before writing a new backup directory',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cloud-league-backup-bad-'));
 try{
  const source=join(dir,'source'),backup=join(dir,'backup');await mkdir(source);
  await writeFile(join(source,'cloud-accounts.json'),JSON.stringify(accounts));await assert.rejects(backupLeagueBundle(source,backup),{code:'ENOENT'});
  await assert.rejects(stat(backup),{code:'ENOENT'});
  await writeFile(join(source,'league-results.json'),JSON.stringify({version:1,results:[{id:'fake'}]}));
  await assert.rejects(backupLeagueBundle(source,backup));await assert.rejects(stat(backup),{code:'ENOENT'});
 }finally{await rm(dir,{recursive:true,force:true})}
});
