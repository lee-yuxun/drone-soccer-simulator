import { uiStrings } from './locale-strings.js';

export const uiLanguages = Object.freeze({'zh-Hant':'繁體中文', en:'English', vi:'Tiếng Việt'});
export const voiceLanguages = Object.freeze({'zh-TW':'國語・Mandarin', 'nan-TW':'台語・Tâi-gí', 'en':'English', 'vi':'Tiếng Việt', off:'關閉語音'});
export const voicePhrases = Object.freeze({
  'zh-TW': {goal:'進球！', goalHome:'進球！請回到己方半場。', returned:'已回到己方半場，可以再次進攻。', striker:'已選擇得分手。', defender:'已選擇防守手。', support:'已選擇支援手。', left:'已選擇左翼支援。', right:'已選擇右翼支援。', sweeper:'已選擇清道夫。', spectator:'已選擇觀戰。'},
  'nan-TW': {goal:'入球矣！', goalHome:'入球矣！請轉去家己的半場。', returned:'轉來家己的半場矣，會使閣進攻。', striker:'揀進攻手。', defender:'揀防守手。', support:'揀支援手。', left:'揀左翼支援。', right:'揀右翼支援。', sweeper:'揀清道夫。', spectator:'揀觀戰。'},
  en: {goal:'Goal!', goalHome:'Goal! Return to your own half.', returned:'Back in your own half. You can attack again.', striker:'Striker selected.', defender:'Defender selected.', support:'Support selected.', left:'Left wing selected.', right:'Right wing selected.', sweeper:'Sweeper selected.', spectator:'Spectator selected.'},
  vi: {goal:'Vào!', goalHome:'Vào! Hãy về nửa sân nhà.', returned:'Đã về nửa sân nhà. Có thể tấn công lại.', striker:'Đã chọn tiền đạo.', defender:'Đã chọn hậu vệ.', support:'Đã chọn hỗ trợ.', left:'Đã chọn cánh trái.', right:'Đã chọn cánh phải.', sweeper:'Đã chọn hậu vệ quét.', spectator:'Đã chọn quan sát.'}
});
const voiceTags = {'zh-TW': /^zh[-_]tw(?:$|[-_])/i, 'nan-TW': /^(nan(?:$|[-_])|zh[-_]nan(?:$|[-_]))/i, en:/^en(?:$|[-_])/i, vi:/^vi(?:$|[-_])/i};
export function pickLocalVoice(voices, lang) {
  const pattern = voiceTags[lang];
  if (!pattern || !Array.isArray(voices)) return null;
  const candidates = voices.filter(v => v.localService === true && pattern.test(String(v.lang)));
  // A Mandarin zh-TW voice must never substitute for Taiwanese Hokkien.
  return candidates.find(v => v.default) ?? candidates[0] ?? null;
}
export function translateText(value, lang = 'zh-Hant') {
  const raw = String(value ?? '');
  if (!Object.hasOwn(uiLanguages, lang) || lang === 'zh-Hant' || !raw.trim()) return raw;
  const text = raw.trim();
  let translated = Object.hasOwn(uiStrings, text) ? uiStrings[text][lang] : null;
  // Dynamic text: translate known fragments only; preserve the user's chosen team names.
  if (!translated) {
    const rules = [
      [/^(紅隊|藍隊|玩家 [1-4])進球！(.*)$/, (m) => translateText(m[1],lang) + (lang==='en'?' scored!':' ghi bàn!') + m[2]],
      [/^(.+)已回半場，可以再次進攻$/, m=>m[1] + (lang==='en'?' returned to its half and may attack again.':' đã về nửa sân nhà và có thể tấn công lại.')],
      [/^(.+?)\s*獲勝(.*)$/, m=>translateText(m[1].trim(),lang)+(lang==='en'?' wins':' thắng')+m[2]],
      [/^準備起飛(\s*\d+)$/, m=>(lang==='en'?'Ready for takeoff':'Chuẩn bị cất cánh')+m[1]],
      [/^局間休息(\s.*)$/, m=>translateText('局間休息',lang)+m[1]],
      [/^挑戰完成 · (\d+) 分$/, m=>(lang==='en'?'Challenge complete · ':'Hoàn thành thử thách · ')+m[1]+(lang==='en'?' points':' điểm')],
      [/^玩家 ([1-4]) (.+)$/, m=>(lang==='en'?'Player ':'Người chơi ')+m[1]+' '+translateText(m[2],lang)],
      [/^SET (\d+) · 局勝 (.+)$/, m=>'SET '+m[1]+(lang==='en'?' · wins ':' · số hiệp thắng ')+m[2]],
      [/^犯規 (.+)$/, m=>(lang==='en'?'Fouls ':'Phạm lỗi ')+m[1]],
      [/^(.+)（([^）]+)）$/, m=>translateText(m[1],lang)+' ('+m[2]+')'],
    ];
    for (const [p, render] of rules) { const match=text.match(p); if(match){translated=render(match);break;} }
  }
  if (!translated && text.startsWith('⚠ 回場提醒 ·')) translated=translateText('⚠ 回場提醒 ·',lang)+ ' ' + translateText(text.slice('⚠ 回場提醒 ·'.length).trim(),lang);
  if (!translated && text.includes(' · ')) {
    translated=text.split(' · ').map(part=>translateText(part,lang)).join(' · ');
  }
  return translated == null ? raw : raw.replace(text,()=>translated);
}
function safeRead(storage,key,fallback,allowed) {
  try {const value=storage?.getItem('drone-soccer:'+key);return allowed.includes(value)?value:fallback;} catch { return fallback; }
}
function safeWrite(storage,key,value) {
  try { storage?.setItem('drone-soccer:'+key,value); } catch { /* session works without storage */ }
}
export function createVoiceCue(settings, { speech = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance, storage } = {}) {
  let lang = safeRead(storage,'voice-language','zh-TW',Object.keys(voiceLanguages));
  let lastId = '', lastType = '', lastAt = 0;
  const local = () => {try {return pickLocalVoice(speech?.getVoices()??[],lang);}catch{return null;}};
  function cue(type,id,{preview=false}={}) {
    const phrase=voicePhrases[lang]?.[type], voice=local(), now=Date.now();
    if (!phrase || !voice || !Utterance || settings.muted || Number(settings.volume)<=0 || Number(settings.effects)<=0) return false;
    if (!preview && ((id && id===lastId) || (type===lastType && now-lastAt<900))) return false;
    try {
      // Don't accumulate obsolete callouts during rapid scoring or role changes.
      if (speech.speaking || speech.pending) speech.cancel();
      const utterance = new Utterance(phrase);
      utterance.lang = voice.lang;
      utterance.voice = voice;
      utterance.volume = Math.min(1,Math.max(0,Number(settings.volume??1)*Number(settings.effects??1)));
      utterance.rate = 1;
      speech.speak(utterance);
      lastId=id??'';lastType=type;lastAt=now;
      return true;
    } catch { return false; }
  }
  return {
    cue, local,
    get language(){return lang;},
    setLanguage(value){if(!Object.hasOwn(voiceLanguages,value))return;lang=value;safeWrite(storage,'voice-language',value);try{speech?.cancel();}catch{}},
    watch(callback){speech?.addEventListener?.('voiceschanged',callback);},
    stop(){try{speech?.cancel();}catch{}},
  };
}
export function createLocale({ doc = globalThis.document, storage } = {}) {
  let lang=safeRead(storage,'ui-language','zh-Hant',Object.keys(uiLanguages));
  const source=new WeakMap(), attributes=new WeakMap(), dynamic=new WeakMap();
  let observer;
  const tr=value=>translateText(value,lang);
  function setText(node,value) {
    if (!node) return;
    const raw=String(value??'');
    dynamic.set(node,raw);
    const next=tr(raw);
    if (node.textContent!==next) node.textContent=next;
  }
  function walk(node) {
    if (node.nodeType===3) {
      // HUD values set by app.js are already translated; dynamic user data is not rewritten.
      if (!node.parentElement || node.parentElement.closest('script,style,textarea,code,pre,[contenteditable="true"],[data-locale-skip]')) return;
      if (dynamic.has(node.parentElement)) return;
      const previous=source.get(node), current=node.nodeValue;
      const raw=previous && previous.rendered===current ? previous.raw : current;
      const next=tr(raw);
      source.set(node,{raw,rendered:next});
      if (current!==next) node.nodeValue=next;
      return;
    }
    if (node.nodeType!==1) return;
    if (node.matches('script,style,textarea,code,pre,[contenteditable="true"],[data-locale-skip]')) return;
    const oldAttrs=attributes.get(node)??{};
    for(const attr of ['aria-label','title','placeholder','alt']) {
      if(!node.hasAttribute(attr)) continue;
      const value=node.getAttribute(attr), old=oldAttrs[attr];
      const raw=old&&old.rendered===value?old.raw:value, next=tr(raw);
      oldAttrs[attr]={raw,rendered:next};
      if(value!==next) node.setAttribute(attr,next);
    }
    attributes.set(node,oldAttrs);
    if(dynamic.has(node)) {setText(node,dynamic.get(node));return;}
    for(const child of node.childNodes) walk(child);
  }
  function setLanguage(value) {
    if(!Object.hasOwn(uiLanguages,value))return;
    lang=value;safeWrite(storage,'ui-language',lang);
    if(doc?.documentElement) doc.documentElement.lang=lang;
    if(doc) doc.title=tr('足球無人機模擬器');
    if(doc?.body)walk(doc.body);
  }
  function mount(voice, onPreview) {
    if(!doc?.body||doc.getElementById('sim-ui-language'))return;
    const el=(tag,text)=>{const n=doc.createElement(tag);if(text)n.textContent=text;return n;};
    const select=(id,values,current)=>{
      const node=el('select');node.id=id;node.dataset.localeSkip='';
      for(const [value,label] of Object.entries(values)){const option=el('option',label);option.value=value;node.append(option);}
      node.value=current;return node;
    };
    const uiLabel=el('label');uiLabel.style.cssText='display:inline-flex;gap:.35rem;align-items:center;font-size:.85rem;white-space:nowrap';
    const title=el('span','操作語言');
    const uiChoice=select('sim-ui-language',uiLanguages,lang);
    uiChoice.setAttribute('aria-label','Interface language');uiLabel.append(title,uiChoice);
    doc.querySelector('.utilities')?.append(uiLabel);
    const media=doc.getElementById('settings-media');
    const panel=el('div');panel.style.cssText='display:grid;gap:.6rem;margin-top:1rem';
    const voiceLabel=el('label','語音提示語言 ');
    const choice=select('sim-voice-language',voiceLanguages,voice.language);
    voiceLabel.append(choice);
    const detail=el('small','只使用本機語音；沒有相符語音時保留提示音及文字。');
    const status=el('p');status.setAttribute('role','status');
    const preview=el('button','試聽語音');preview.type='button';
    panel.append(voiceLabel,detail,status,preview);media?.append(panel);
    function updateStatus(){setText(status,voice.language==='off'?'語音提示關閉':voice.local()?'本機語音可用':'找不到相符本機語音，使用提示音及文字。');}
    uiChoice.addEventListener('change',()=>{setLanguage(uiChoice.value);updateStatus();});
    choice.addEventListener('change',()=>{voice.setLanguage(choice.value);updateStatus();});
    preview.addEventListener('click',()=>{onPreview?.();voice.cue('goal',undefined,{preview:true});updateStatus();});
    voice.watch(updateStatus);
    setLanguage(lang);updateStatus();
    // Watch newly appended menus and dialogs, not frequent gameplay frame attributes.
    if(typeof MutationObserver==='function'){
      observer=new MutationObserver(records=>{
        if(lang==='zh-Hant')return;
        for(const r of records) for(const n of r.addedNodes) walk(n);
      });
      observer.observe(doc.body,{childList:true,subtree:true});
    }
  }
  return {get language(){return lang;},translate:tr,setText,setLanguage,mount};
}
