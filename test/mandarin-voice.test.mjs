import test from 'node:test';
import assert from 'node:assert/strict';
import {pickGoogleMandarinVoice,createVoiceCue} from '../public-trial-release/src/sim/locale.js';
const google={name:'Google 國語（臺灣）',lang:'zh-TW',localService:false};
const mei={name:'Meijia (中文（台灣）)',lang:'zh-TW',localService:true};
const male={name:'男性',lang:'zh-TW',localService:true,default:true};
const cn={name:'Google 中文（中國）',lang:'zh-CN',localService:false};
function setup(list){
 const spoken=[],calls=[];
 class U{constructor(text){this.text=text;}}
 const speech={getVoices:()=>list,speak:u=>spoken.push(u),cancel:()=>{},addEventListener:()=>{},removeEventListener:()=>{}};
 const sprite={stop:()=>{},prepare:()=>{calls.push('prepare');return Promise.resolve(true)},play:()=>{calls.push('play');return true},has:()=>true,state:()=> 'ready',watch:()=>{}};
 const cue=createVoiceCue({volume:1,effects:1,muted:false},{speech,Utterance:U,sprite});
 return {cue,spoken,calls};
}
test('Google Taiwan first, not mainland or explicitly male',()=>{
 assert.equal(pickGoogleMandarinVoice([cn,{...google,name:'Google 國語 男性'},male,mei,google]),google);
 const {cue,spoken,calls}=setup([male,mei,google]);
 assert.equal(cue.cue('goal'),true);assert.equal(spoken[0].voice,google);assert.deepEqual(calls,[]);
});
test('device female fallback, never default male or eSpeak',()=>{
 let s=setup([male,mei]);assert.equal(s.cue.cue('foul'),true);assert.equal(s.spoken[0].voice,mei);assert.deepEqual(s.calls,[]);
 s=setup([male,cn]);assert.equal(s.cue.cue('returned'),false);assert.deepEqual(s.spoken,[]);assert.deepEqual(s.calls,[]);
});
test('Google failure falls back only to a recognized female voice',()=>{
 const s=setup([google,mei,male]);let effects=0;
 s.cue.cue('striker',undefined,{onFallback:()=>effects++});
 s.spoken[0].onerror({error:'network'});assert.equal(s.spoken[1].voice,mei);
 s.spoken[1].onerror({error:'network'});assert.equal(effects,1);assert.deepEqual(s.calls,[]);
});
test('all Mandarin cues and preview use the same selection',async()=>{
 const s=setup([google,mei]);
 for(const type of ['goal','goalHome','returned','foul','striker','defender','support','left','right','sweeper','spectator'])
  assert.equal(s.cue.cue(type,undefined,{preview:true}),true);
 await s.cue.preview();assert(s.spoken.every(u=>u.voice===google));assert.deepEqual(s.calls,[]);
});
