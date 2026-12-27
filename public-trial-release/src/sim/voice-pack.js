// Original recorded cue sprites are generated at build time; no TTS service at runtime.
import { voicePackIndex } from './voice-pack-data.js';

export function validateVoicePack(pack, buffer) {
  if (!pack || !Number.isFinite(buffer?.duration) || buffer.duration <= 0 ||
      !Number.isSafeInteger(pack.bytes) || !/^[a-f0-9]{64}$/.test(pack.sha256)) return false;
  const segments=Object.values(pack.segments??{});
  return segments.length>0 && segments.every(s=>Array.isArray(s)&&s.length===2&&
    s.every(Number.isFinite)&&s[0]>=0&&s[1]>0&&s[0]+s[1]<=buffer.duration+.05);
}
export function createVoiceSpritePlayer({Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext,
  fetcher = globalThis.fetch?.bind(globalThis), crypto = globalThis.crypto, index = voicePackIndex} = {}) {
  let context, active;
  const cache=new Map(), watchers=new Set();
  const notify=()=>{for(const watch of watchers)try{watch();}catch{}};
  function stop(){try{active?.stop();}catch{}active=undefined;}
  async function prepare(lang) {
    const pack=index[lang];
    if (!pack||!Audio||!fetcher) return false;
    try {
      context??=new Audio();
      // Invoke resume immediately inside the user's click. Loading alone does not unlock playback.
      var resumed=context.state!=='running' && context.state!=='closed' ? context.resume().catch(()=>{}) : Promise.resolve();
    } catch {return false;}
    if(cache.get(lang)?.state==='failed')cache.delete(lang);
    // A browser may suspend audio until another trusted click. Do not hang
    // the preview forever when autoplay is blocked.
    const waitForResume=()=>Promise.race([resumed,new Promise(resolve=>setTimeout(resolve,800))]);
    if(cache.has(lang)){const ok=await cache.get(lang).promise;await waitForResume();return ok;}
    const record={state:'loading'};
    cache.set(lang,record);notify();
    record.promise=(async()=>{
      try {
        // All URLs resolve to the same simulator origin, not an external speech API.
        const url=new URL(pack.file,import.meta.url), origin=new URL(import.meta.url).origin;
        if(url.origin!==origin||url.protocol!=='https:'&&url.protocol!=='http:'&&url.protocol!=='file:')throw Error('invalid voice asset URL');
        const response=await fetcher(url.href,{credentials:'same-origin',redirect:'error'});
        if(!response.ok)throw Error('missing voice asset');
        const bytes=await response.arrayBuffer();
        if(bytes.byteLength!==pack.bytes)throw Error('wrong voice asset size');
        if(crypto?.subtle){
          const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
          if(hash!==pack.sha256)throw Error('voice checksum mismatch');
        }
        const buffer=await context.decodeAudioData(bytes);
        if(!validateVoicePack(pack,buffer))throw Error('invalid voice asset duration');
        record.buffer=buffer;record.state='ready';notify();return true;
      } catch {record.state='failed';notify();return false;}
    })();
    const ok=await record.promise;await waitForResume();return ok;
  }
  function play(lang,type,volume) {
    const record=cache.get(lang), offset=index[lang]?.segments?.[type];
    if(!offset||record?.state!=='ready'||context?.state!=='running')return false;
    try{
      stop();const source=context.createBufferSource(),gain=context.createGain();
      source.buffer=record.buffer;gain.gain.value=Math.max(0,Math.min(1,volume));source.connect(gain).connect(context.destination);
      source.start(0,offset[0],offset[1]);active=source;source.onended=()=>{if(active===source)active=undefined;};
      return true;
    }catch{return false;}
  }
  return {prepare,play,stop,has:(lang,type)=>Boolean(Audio&&fetcher&&index[lang]?.segments?.[type]),state:lang=>!index[lang]?'absent':cache.get(lang)?.state??'idle',
    watch:callback=>watchers.add(callback)};
}
