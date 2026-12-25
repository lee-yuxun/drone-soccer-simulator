import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';
import { createVoiceSpritePlayer, validateVoicePack } from '../src/sim/voice-pack.js';
import { voicePackIndex } from '../src/sim/voice-pack-data.js';
const keys=['goal','goalHome','returned','striker','defender','support','left','right','sweeper','spectator'];
test('all four actual packaged MP3s have complete cue indexes, matching bytes and SHA-256',async()=>{
 assert.deepEqual(Object.keys(voicePackIndex).sort(),['en','nan-TW','vi','zh-TW'].sort());
 for(const [lang,pack] of Object.entries(voicePackIndex)){
   const raw=await readFile(new URL('../src/sim/'+pack.file,import.meta.url));
   assert.equal(raw.byteLength,pack.bytes,lang);
   assert.equal(createHash('sha256').update(raw).digest('hex'),pack.sha256,lang);
   assert.deepEqual(Object.keys(pack.segments).sort(),keys.slice().sort(),lang);
   assert.ok(raw.length>1000&&validateVoicePack(pack,{duration:pack.duration}),lang);
   for(let i=1;i<keys.length;i++) {
     const a=pack.segments[keys[i-1]],b=pack.segments[keys[i]];
     assert.ok(a[0]+a[1]<b[0],lang+' overlaps');
   }
 }
});
test('verified sprite loads same origin, decodes, plays exact segment, stops previous clip',async()=>{
 const pack=voicePackIndex.en, bytes=await readFile(new URL('../src/sim/'+pack.file,import.meta.url));
 let started=[],stopped=0,fetched=0;
 class Audio{
   constructor(){this.state='running';this.destination={};}
   decodeAudioData(){return Promise.resolve({duration:pack.duration});}
   createBufferSource(){return{connect(){return this;},start(...a){started.push(a);},stop(){stopped++;}};}
   createGain(){return{connect(){return this;},gain:{value:0}};}
 }
 const fakeFetch=async(url,options)=>{
   fetched++;assert.ok(url.endsWith('/voices/en.mp3'));assert.equal(options.redirect,'error');assert.equal(options.credentials,'same-origin');
   return{ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
 };
 const player=createVoiceSpritePlayer({Audio,fetcher:fakeFetch,crypto:webcrypto});
 assert.equal(await player.prepare('en'),true);assert.equal(await player.prepare('en'),true);assert.equal(fetched,1);
 assert.equal(player.state('en'),'ready');
 assert.equal(player.play('en','goalHome',.4),true);
 assert.deepEqual(started[0],[0,...pack.segments.goalHome]);
 assert.equal(player.play('en','returned',.4),true);assert.equal(stopped,1);
 player.stop();assert.equal(stopped,2);
});
test('wrong or missing clip bytes fail closed to the existing voice/text fallback',async()=>{
 class Audio {constructor(){this.state='running';} decodeAudioData(){throw Error('must not decode');}}
 const p=createVoiceSpritePlayer({Audio,crypto:webcrypto,fetcher:async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(16)})});
 assert.equal(await p.prepare('nan-TW'),false);assert.equal(p.state('nan-TW'),'failed');
 assert.equal(p.play('nan-TW','goal',1),false);
 assert.equal(await p.prepare('off'),false);
});
