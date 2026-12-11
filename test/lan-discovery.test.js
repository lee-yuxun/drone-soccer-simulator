import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

test('LAN discovery permission failure keeps the host and game service alive', {timeout:7000}, async t => {
  const dir=await mkdtemp(join(tmpdir(),'soccer-lan-no-iface-'));
  const fixture=join(dir,'fixture.mjs');
  await writeFile(fixture,"import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module'; os.networkInterfaces=()=>{throw Error('test: enumeration denied');}; syncBuiltinESMExports();");
  const child=spawn(process.execPath,['--import',fixture,'scripts/server.mjs','--lan'],{
    stdio:['ignore','pipe','inherit'],env:{PATH:process.env.PATH,SIM_HOST:'127.0.0.1',SIM_PORT:'0',SIM_TOURNAMENT_FILE:join(dir,'test.json')}});
  let socket;
  t.after(async()=>{socket?.terminate();if(child.exitCode===null&&child.signalCode===null){
    const exit=once(child,'exit');child.kill();await exit;}await rm(dir,{recursive:true,force:true});});
  const url=await new Promise((resolve,reject)=>{
    child.stdout.on('data',b=>{const found=String(b).match(/http:\/\/127\.0\.0\.1:\d+/);if(found)resolve(found[0]);});
    child.once('exit',code=>reject(Error('server exited '+code)));
  });
  assert.equal((await fetch(url+'/healthz')).status,200);
  assert.deepEqual(await (await fetch(url+'/lan-addresses')).json(),[]);
  socket=new WebSocket(url.replace('http','ws')+'/room');
  await once(socket,'open');
  const joined=new Promise(resolve=>{socket.on('message',data=>{const m=JSON.parse(data);if(m.type==='joined')resolve(m);});});
  socket.send(JSON.stringify({type:'create',competitive:true}));
  assert.deepEqual((await joined).lanUrls,[]);
});
