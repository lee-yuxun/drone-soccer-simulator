import { uiStrings as baseStrings } from './locale-strings.js';
import { productStrings } from './locale-product-strings.js';
export const uiStrings = Object.freeze({...baseStrings,...productStrings});
import { createVoiceSpritePlayer } from './voice-pack.js';

export const uiLanguages = Object.freeze({'zh-Hant':'繁體中文', en:'English', vi:'Tiếng Việt'});
export const voiceLanguages = Object.freeze({'zh-TW':'國語・Mandarin', 'nan-TW':'台語・Tâi-gí', 'en':'English', 'vi':'Tiếng Việt', off:'關閉語音'});
export const voicePhrases = Object.freeze({
  'zh-TW': {goal:'進球！', goalHome:'進球！請回到己方半場。', returned:'已回到己方半場，可以再次進攻。', foul:'犯規！請注意比賽規則。', striker:'已選擇得分手。', defender:'已選擇防守手。', support:'已選擇支援手。', left:'已選擇左翼支援。', right:'已選擇右翼支援。', sweeper:'已選擇清道夫。', spectator:'已選擇觀戰。'},
  'nan-TW': {goal:'入球矣！', goalHome:'得分矣！緊轉去家己的半場！', returned:'轉來矣！會使閣進攻！', striker:'進攻手！', defender:'防守手！', support:'支援手！', left:'倒爿支援！', right:'正爿支援！', sweeper:'後衛！', spectator:'看比賽！', foul:'犯規矣！'},
  en: {goal:'Goal!', goalHome:'Goal! Return to your own half.', returned:'Back in your own half. You can attack again.', foul:'Foul! Watch the rules!', striker:'Striker selected.', defender:'Defender selected.', support:'Support selected.', left:'Left wing selected.', right:'Right wing selected.', sweeper:'Sweeper selected.', spectator:'Spectator selected.'},
  vi: {goal:'Vào!', goalHome:'Vào! Hãy về nửa sân nhà.', returned:'Đã về nửa sân nhà. Có thể tấn công lại.', foul:'Phạm lỗi! Hãy chú ý luật thi đấu!', striker:'Đã chọn tiền đạo.', defender:'Đã chọn hậu vệ.', support:'Đã chọn hỗ trợ.', left:'Đã chọn cánh trái.', right:'Đã chọn cánh phải.', sweeper:'Đã chọn hậu vệ quét.', spectator:'Đã chọn quan sát.'}
});
const voiceTags = {'zh-TW': /^(?:zh|cmn)[-_]tw(?:$|[-_])/i, 'nan-TW': /^(nan(?:$|[-_])|zh[-_]nan(?:$|[-_]))/i, en:/^en(?:$|[-_])/i, vi:/^vi(?:$|[-_])/i};
export function pickLocalVoice(voices, lang) {
  const pattern = voiceTags[lang];
  if (!pattern || !Array.isArray(voices)) return null;
  const candidates = voices.filter(v => v.localService === true && pattern.test(String(v.lang)));
  // A Mandarin zh-TW voice must never substitute for Taiwanese Hokkien.
  return candidates.find(v => v.default) ?? candidates[0] ?? null;
}
// The Web Speech API has no reliable gender field. Prefer recognized local
// female voice names; do not substitute a different spoken language.
export function pickFemaleLocalVoice(voices,lang){
  const pattern=voiceTags[lang];
  if(!pattern||!Array.isArray(voices))return null;
  const names=/female|samantha|karen|moira|tessa|victoria|ava|allison|jenny|aria|michelle|meijia|mei[ -]?jia|ting[ -]?ting|tingting|hsiao[ -]?chen|曉臻|美佳|婷婷|linh|hoai[ -]?my|hoài my/i;
  return voices.find(v=>v.localService===true&&pattern.test(String(v.lang))&&(v.gender==='female'||names.test(String(v.name))))??null;
}
// Chrome exposes its own Google voices through Web Speech. The user explicitly
// chose Google English; only fixed game announcements are sent, never player data.
export function pickGoogleEnglishVoice(voices){
  const english=(voices??[]).filter(v=>/^en(?:$|[-_])/i.test(String(v.lang)));
  return english.find(v=>/^Google.*English.*Female/i.test(v.name))
    ??english.find(v=>/^Google US English$/i.test(v.name))??null;
}
// Browser-provided Google Taiwan Mandarin, when available. The Web Speech
// API does not expose reliable gender metadata; prefer explicitly female
// entries and reject voices explicitly identified as male.
export function pickGoogleMandarinVoice(voices){
  if(!Array.isArray(voices))return null;
  const candidates=voices.filter(v=>voiceTags['zh-TW'].test(String(v.lang))&&
    /^Google(?:\s|[-–])/i.test(String(v.name))&&v.gender!=='male'&&
    !/\bmale\b|男聲|男声|男性/i.test(String(v.name)));
  return candidates.find(v=>v.gender==='female'||/\bfemale\b|女聲|女声|女性/i.test(String(v.name)))
    ??candidates.find(v=>/^Google\s+(?:國語|国语|中文|Mandarin|Chinese)/i.test(String(v.name)))??null;
}
const voiceUiTranslations={
  '國語：Google 語音可用':{en:'Mandarin: Google voice available',vi:'Quan thoại: có giọng Google'},
  '國語：使用裝置臺灣女聲（非 Google）':{en:'Mandarin: device Taiwan female voice (not Google)',vi:'Quan thoại: giọng nữ Đài Loan trên thiết bị (không phải Google)'},
  '國語：此裝置未提供可辨識女聲，使用提示音與文字。':{en:'Mandarin: no recognized female voice; using sound and text.',vi:'Quan thoại: không có giọng nữ phù hợp; dùng âm báo và văn bản.'},
  '國語與英文優先使用瀏覽器提供的 Google 語音（可能需要連網）。國語無 Google 時使用可辨識的臺灣女聲；若無可用女聲則僅提示音與文字。':{
    en:'Mandarin and English prefer the browser’s Google voice (may need internet). Mandarin falls back to a recognized Taiwan female device voice, or sound and text.',
    vi:'Quan thoại và tiếng Anh ưu tiên giọng Google của trình duyệt (có thể cần mạng). Quan thoại dùng giọng nữ Đài Loan trên thiết bị nếu không có Google; nếu không có thì dùng âm báo và văn bản.'
  }
};
const energeticCues=new Set(['goal','goalHome','returned','foul','striker','defender','support','left','right','sweeper','spectator']);
export function translateText(value, lang = 'zh-Hant') {
  const raw = String(value ?? '');
  if (!Object.hasOwn(uiLanguages, lang) || lang === 'zh-Hant' || !raw.trim()) return raw;
  const text = raw.trim();
  let translated = voiceUiTranslations[text]?.[lang] ?? (Object.hasOwn(uiStrings, text) ? uiStrings[text][lang] : null);
  // Dynamic text: translate known fragments only; preserve the user's chosen team names.
  if (!translated) {
    const rules = [
      [/^趣味模式｜(單人|雙人)障礙賽訓練場$/,m=>lang==='en'?'Obstacle training · '+(m[1]==='單人'?'Solo':'Two players'):'Sân vượt chướng ngại · '+(m[1]==='單人'?'Một người':'Hai người')],
      [/^(高低交錯|S 型繞行|綜合穿越) · (\d+) 個環 · (\d+) 秒。依序通過亮色球門，撞框扣分；雙人比較淨分，同分比較完賽時間。$/,m=>translateText(m[1],lang)+' · '+translateText(m[2]+' 個環',lang)+' · '+translateText(m[3]+' 秒',lang)+' · '+translateText('依序通過亮色球門，撞框扣分；雙人比較淨分，同分比較完賽時間。',lang)],
      [/^通過球門：(.+?)｜撞框扣分 (.+?)｜本機最高 (\d+) 分$/,m=>translateText('通過球門：',lang)+m[1]+' · '+translateText('撞框扣分',lang)+' '+m[2]+' · '+translateText('本機最高',lang)+' '+translateText(m[3]+' 分',lang)],

      [/^(紅隊|藍隊|玩家 [1-4])進球！(.*)$/, (m) => translateText(m[1],lang) + (lang==='en'?' scored!':' ghi bàn!') + m[2]],
      [/^(.+)已回半場，可以再次進攻$/, m=>m[1] + (lang==='en'?' returned to its half and may attack again.':' đã về nửa sân nhà và có thể tấn công lại.')],
      [/^(.+?)\s*獲勝(.*)$/, m=>translateText(m[1].trim(),lang)+(lang==='en'?' wins':' thắng')+m[2]],
      [/^點球決勝 · 第 (\d+) 輪 · (.+)進攻\s+(\d+) 秒$/,m=>lang==='en'?'Shootout · Round '+m[1]+' · '+translateText(m[2],lang)+' attacks '+m[3]+' s':'Luân lưu · Vòng '+m[1]+' · '+translateText(m[2],lang)+' tấn công '+m[3]+' giây'],
      [/^(.+)｜(得分後反穿球門返場|己方球門停留達3秒)$/,m=>translateText(m[1],lang)+' · '+translateText(m[2],lang)],
      [/^(.+)點球進攻 · 10 秒$/,m=>translateText(m[1],lang)+(lang==='en'?' penalty attack · 10 s':' tấn công luân lưu · 10 giây')],
      [/^停留秒數 (\d+)$/,m=>lang==='en'?'Occupancy '+m[1]+' s':'Thời gian trong vòng '+m[1]+' giây'],
      [/^準備起飛(\s*\d+)$/, m=>(lang==='en'?'Ready for takeoff':'Chuẩn bị cất cánh')+m[1]],
      [/^局間休息(\s.*)$/, m=>translateText('局間休息',lang)+m[1]],
      [/^挑戰完成 · (\d+) 分$/, m=>(lang==='en'?'Challenge complete · ':'Hoàn thành thử thách · ')+m[1]+(lang==='en'?' points':' điểm')],
      [/^玩家 ([1-4]) (.+)$/, m=>(lang==='en'?'Player ':'Người chơi ')+m[1]+' '+translateText(m[2],lang)],
      [/^SET (\d+) · 局勝 (.+)$/, m=>'SET '+m[1]+(lang==='en'?' · wins ':' · số hiệp thắng ')+m[2]],
      [/^犯規 (.+)$/, m=>(lang==='en'?'Fouls ':'Phạm lỗi ')+m[1]],
      [/^(快速體驗) · (\d+) 人$/,m=>translateText(m[1],lang)+' · '+m[2]+(lang==='en'?' players':' người')],
      [/^玩家 ([1-4]) 遙控器$/,m=>(lang==='en'?'Player ':'Người chơi ')+m[1]+(lang==='en'?' controller':' bộ điều khiển')],
      [/^(\d+) 支四軸控制器已辨識；需要 (\d+) 支不同裝置。$/,m=>lang==='en'?m[1]+' four-axis controllers detected; '+m[2]+' distinct devices required.':'Đã nhận '+m[1]+' bộ điều khiển bốn trục; cần '+m[2]+' thiết bị khác nhau.'],
      [/^第 (\d+)／4 步：各玩家依卡片方向操作並回中；完成後自動進入下一步。$/,m=>lang==='en'?'Step '+m[1]+'/4: each player moves the indicated stick and returns it to center. Next step follows automatically.':'Bước '+m[1]+'/4: mỗi người di chuyển cần theo hướng chỉ dẫn rồi đưa về giữa. Tự chuyển bước tiếp.'],
      [/^遙控器 (\d+)／(\d+) 已就緒$/,m=>lang==='en'?'Controllers ready: '+m[1]+'/'+m[2]:'Điều khiển sẵn sàng: '+m[1]+'/'+m[2]],
      [/^玩家 ([1-4])：(.+)$/,m=>(lang==='en'?'Player ':'Người chơi ')+m[1]+': '+translateText(m[2],lang)],
      [/^完成校正 (\d+)[／\/](\d+)；逐格按控制器設定。$/,m=>lang==='en'?'Calibrated '+m[1]+'/'+m[2]+'. Select controller settings in each panel.':'Đã hiệu chỉnh '+m[1]+'/'+m[2]+'. Chọn cài đặt bộ điều khiển ở từng ô.'],
      [/^(玩家 [1-4]) 快速體驗$/,m=>translateText(m[1],lang)+' · '+translateText('快速體驗',lang)],
      [/^第 (\d+) 關 · (.+)$/,m=>(lang==='en'?'Level ':'Cấp độ ')+m[1]+' · '+translateText(m[2],lang)],
      [/^操控練習 · 完成 (\d+) 項$/,m=>lang==='en'?'Control practice · '+m[1]+' completed':'Luyện điều khiển · đã hoàn thành '+m[1]+' mục'],
      [/^解鎖後垂直起飛，先到 ([\d.]+) m 的提示圈$/,m=>lang==='en'?'Arm and take off vertically to the '+m[1]+' m marker.':'Mở khóa và cất cánh thẳng đứng đến vòng '+m[1]+' m.'],
      [/^本局由(.+)獲勝$/,m=>lang==='en'?'Set won by '+translateText(m[1],lang):'Hiệp thắng bởi '+translateText(m[1],lang)],
      [/^(.+)獲得 10 秒罰球$/,m=>translateText(m[1],lang)+(lang==='en'?' awarded a 10-second penalty':' được phạt đền 10 giây')],
      [/^(.+)贏得比賽$/,m=>translateText(m[1],lang)+(lang==='en'?' wins the match':' thắng trận')],
      [/^須有 (\d+) 名真人入席。$/,m=>lang==='en'?m[1]+' human players must be seated.':'Cần '+m[1]+' người chơi thật vào vị trí.'],
      [/^等待 (\d+) 位飛手按「準備」。$/,m=>lang==='en'?'Waiting for '+m[1]+' pilots to ready up.':'Đang chờ '+m[1]+' phi công sẵn sàng.'],
      [/^每局 (\d+) 分鐘$/,m=>lang==='en'?m[1]+' min per set':m[1]+' phút mỗi hiệp'],
      [/^目前顯示 (\d+) 筆訂單。$/,m=>lang==='en'?'Showing '+m[1]+' orders.':'Đang hiển thị '+m[1]+' đơn hàng.'],
      [/^請選取並複製訂單編號：(.+)$/,m=>(lang==='en'?'Select and copy the order number: ':'Chọn và sao chép mã đơn: ')+m[1]],
      [/^我的飛手識別碼：(.+)$/,m=>(lang==='en'?'My pilot ID: ':'Mã phi công của tôi: ')+m[1]],
      [/^(個人|隊伍)冠軍：(.+)$/,m=>(lang==='en'?(m[1]==='個人'?'Individual champions: ':'Team champions: '):(m[1]==='個人'?'Vô địch cá nhân: ':'Vô địch đội: '))+m[2]],
      [/^(\d+) 場已計分比賽$/,m=>m[1]+(lang==='en'?' ranked matches counted':' trận xếp hạng đã tính điểm')],
      [/^(.+)（我的）$/,m=>m[1]+(lang==='en'?' (mine)':' (của tôi)')],
      [/^學校設備：(.+)$/,m=>(lang==='en'?'School device: ':'Thiết bị trường: ')+m[1]],
      [/^已配置 (\d+)[／/](\d+) 席$/,m=>lang==='en'?m[1]+'/'+m[2]+' seats issued':'Đã cấp '+m[1]+'/'+m[2]+' chỗ'],
      [/^可發放 (\d+) 席$/,m=>lang==='en'?m[1]+' seats available':'Còn '+m[1]+' chỗ'],
      [/^到期 (.+)$/,m=>(lang==='en'?'Expires ':'Hết hạn ')+m[1]],
      [/^(\d+) 分鐘$/,m=>m[1]+(lang==='en'?' min':' phút')],
      [/^(\d+) 秒$/,m=>m[1]+(lang==='en'?' sec':' giây')],
      [/^(\d+) 分$/,m=>m[1]+(lang==='en'?' points':' điểm')],
      [/^插槽 (\d+)$/,m=>(lang==='en'?'Slot ':'Khe ')+m[1]],
      [/^(\d+) 人$/,m=>m[1]+(lang==='en'?' players':' người')],
      [/^無法開始：(.+)$/,m=>(lang==='en'?'Unable to start: ':'Không thể bắt đầu: ')+translateText(m[1],lang)],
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
export function createVoiceCue(settings, { speech = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance, storage, sprite = createVoiceSpritePlayer() } = {}) {
  let lang = safeRead(storage,'voice-language','zh-TW',Object.keys(voiceLanguages));
  let lastId = '', lastType = '', lastAt = 0, generation=0;
  const voices=()=>{try{return speech?.getVoices()??[];}catch{return [];}};
  const preferredEnglish=()=>pickGoogleEnglishVoice(voices())??pickFemaleLocalVoice(voices(),'en');
  const mandarinVoice=()=>pickGoogleMandarinVoice(voices())??pickFemaleLocalVoice(voices(),'zh-TW');
  const prepareLanguage=language=>language==='zh-TW'?Promise.resolve(Boolean(mandarinVoice())):sprite.prepare(language);
  // Prime Chrome's asynchronously populated voice list before the first cue.
  voices();
  const local = () => {try {return lang==='zh-TW'?mandarinVoice():pickLocalVoice(voices(),lang);}catch{return null;}};
  function cue(type,id,{preview=false,onFallback}={}) {
    const phrase=voicePhrases[lang]?.[type], voice=local(), now=Date.now();
    if (!phrase || settings.muted || Number(settings.volume)<=0 || Number(settings.effects)<=0) return false;
    if (!preview && ((id && id===lastId) || (type===lastType && now-lastAt<900))) return false;
    const volume=Math.min(1,Math.max(0,Number(settings.volume??1)*Number(settings.effects??1)));
    const commit=()=>{lastId=id??'';lastType=type;lastAt=now;return true;};
    const lively=energeticCues.has(type), capturedLang=lang, token=++generation;
    const valid=()=>token===generation&&lang===capturedLang&&!settings.muted&&Number(settings.volume)>0&&Number(settings.effects)>0;
    const fallbackEffect=()=>{if(valid())onFallback?.();};
    const speak=(chosen,onError)=>{
      if(!chosen||!Utterance||!valid())return false;
      try{
        if(speech.speaking||speech.pending)speech.cancel();
        sprite.stop();
        const utterance=new Utterance(phrase);
        utterance.lang=chosen.lang;utterance.voice=chosen;utterance.volume=volume;
        utterance.rate=capturedLang==='en'?1.04:lively?1.10:1;
        utterance.pitch=capturedLang==='en'?1:lively?1.08:1;
        utterance.onerror=event=>{if(valid()&&!['interrupted','canceled'].includes(event.error))onError?.();};
        speech.speak(utterance);return true;
      }catch{return false;}
    };
    // Never use the eSpeak Mandarin sprite or an unspecified system voice:
    // both may sound robotic or male. Only fixed game phrases reach Web Speech.
    if(capturedLang==='zh-TW'){
      const google=pickGoogleMandarinVoice(voices());
      const device=pickFemaleLocalVoice(voices(),'zh-TW');
      const female=device===google?null:device;
      const fallback=()=>{if(valid()&&!speak(female,fallbackEffect))fallbackEffect();};
      if(speak(google,fallback)||speak(female,fallbackEffect))return commit();
      return false; // caller supplies the normal sound effect and on-screen cue
    }
    const playSprite=()=>{
      if(!valid()||!sprite.play(capturedLang,type,volume))return false;
      try{speech?.cancel();}catch{}
      return true;
    };
    // Retry cold, suspended or previously failed Web Audio on the actual
    // announcement gesture. A late download must never speak a stale role.
    const queueSprite=(onMissing)=>{
      if(playSprite())return true;
      if(!sprite.has?.(capturedLang,type))return false;
      sprite.prepare(capturedLang).then(ok=>{
        if(valid()&&!(ok&&playSprite()))onMissing?.();
      }).catch(()=>{if(valid())onMissing?.();});
      return true;
    };
    const packThenEffect=()=>{if(valid()&&!queueSprite(fallbackEffect))fallbackEffect();};
    // English uses the requested Google voice for every announcement, including
    // role selection; the same local female and offline fallbacks apply.
    if(capturedLang==='en'){
      const google=pickGoogleEnglishVoice(voices()), natural=pickFemaleLocalVoice(voices(),'en');
      const localFallback=()=>{if(valid()&&!speak(natural,packThenEffect))packThenEffect();};
      if(speak(google,localFallback)||speak(natural,packThenEffect))return commit();
    }
    // Mandarin and Vietnamese role cues now use the same lively female
    // selection as scoring, return and foul cues. Taigi always prefers its
    // dedicated offline asset, never Mandarin.
    const female=capturedLang!=='en'&&capturedLang!=='nan-TW'?pickFemaleLocalVoice(voices(),capturedLang):null;
    if(female&&speak(female,packThenEffect))return commit();
    const localFallback=()=>{if(valid()&&!speak(voice,fallbackEffect))fallbackEffect();};
    if(queueSprite(localFallback))return commit();
    if(speak(voice,fallbackEffect))return commit();
    return false;
  }
  return {
    cue, local,
    async preview(type='goal'){
      const chosen=lang;
      if(chosen==='zh-TW'){
        if(!mandarinVoice()&&speech?.addEventListener){
          await new Promise(resolve=>{
            const done=()=>{clearTimeout(timer);speech.removeEventListener?.('voiceschanged',done);resolve();};
            const timer=setTimeout(done,1200);speech.addEventListener('voiceschanged',done,{once:true});
          });
        }
        return chosen===lang?cue(type,undefined,{preview:true}):false;
      }
      const loading=prepareLanguage(chosen);
      // Chrome's online/installed voice must start in the trusted click.
      if(chosen==='en'&&preferredEnglish())return cue(type,undefined,{preview:true});
      await loading;if(chosen!==lang)return false;
      return cue(type,undefined,{preview:true});
    },
    get language(){return lang;},
    prepare(){return prepareLanguage(lang);},
    packState(){return lang==='zh-TW'?'browser':sprite.state(lang);},
    mandarinVoiceKind(){return pickGoogleMandarinVoice(voices())?'google':pickFemaleLocalVoice(voices(),'zh-TW')?'device':'unavailable';},
    setLanguage(value){if(!Object.hasOwn(voiceLanguages,value))return;generation++;lastId=lastType='';lastAt=0;lang=value;safeWrite(storage,'voice-language',value);sprite.stop();try{speech?.cancel();}catch{} if(lang!=='off')prepareLanguage(lang);},
    watch(callback){sprite.watch(callback);speech?.addEventListener?.('voiceschanged',callback);},
    stop(){generation++;sprite.stop();try{speech?.cancel();}catch{}},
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
    if(doc) doc.title=tr(titleSource);
    if(doc?.body)walk(doc.body);
  }
  const titleSource=doc?.title||'足球無人機模擬器';
  const el=(tag,text)=>{const n=doc.createElement(tag);if(text)n.textContent=text;return n;};
  const select=(id,values,current)=>{
    const node=el('select');node.id=id;node.dataset.localeSkip='';
    for(const [value,label] of Object.entries(values)){const option=el('option',label);option.value=value;node.append(option);}
    node.value=current;return node;
  };
  function mountInterface(container = doc?.querySelector('.utilities')) {
    if(!doc?.body||!container||doc.getElementById('sim-ui-language'))return;
    const uiLabel=el('label');uiLabel.style.cssText='display:inline-flex;gap:.35rem;align-items:center;font-size:.85rem;white-space:nowrap';
    const title=el('span','操作語言');
    const uiChoice=select('sim-ui-language',uiLanguages,lang);
    uiChoice.setAttribute('aria-label','Interface language');uiLabel.append(title,uiChoice);
    container.append(uiLabel);
    uiChoice.addEventListener('change',()=>setLanguage(uiChoice.value));
    setLanguage(lang);
    // Watch added menus and dialogs, not frequent gameplay frame attributes.
    if(typeof MutationObserver==='function'&&!observer){
      observer=new MutationObserver(records=>{
        if(lang==='zh-Hant')return;
        for(const r of records)for(const n of r.addedNodes)walk(n);
      });
      observer.observe(doc.body,{childList:true,subtree:true});
    }
  }
  function mount(voice,onPreview) {
    if(!doc?.body)return;
    mountInterface();
    const media=doc.getElementById('settings-media');
    if(!media||doc.getElementById('sim-voice-language'))return;
    const panel=el('div');panel.style.cssText='display:grid;gap:.6rem;margin-top:1rem';
    const voiceLabel=el('label','語音提示語言 ');
    const choice=select('sim-voice-language',voiceLanguages,voice.language);
    voiceLabel.append(choice);
    const detail=el('small','國語與英文優先使用瀏覽器提供的 Google 語音（可能需要連網）。國語無 Google 時使用可辨識的臺灣女聲；若無可用女聲則僅提示音與文字。');
    const status=el('p');status.setAttribute('role','status');
    const preview=el('button','試聽語音');preview.type='button';
    panel.append(voiceLabel,detail,status,preview);media.append(panel);
    function updateStatus(){
      const state=voice.packState();
      if(voice.language==='zh-TW'){
        const kind=voice.mandarinVoiceKind();
        setText(status,kind==='google'?'國語：Google 語音可用':kind==='device'?'國語：使用裝置臺灣女聲（非 Google）':'國語：此裝置未提供可辨識女聲，使用提示音與文字。');
        return;
      }
      setText(status,voice.language==='off'?'語音提示關閉':state==='ready'?'已載入離線語音素材・AI 合成':
        state==='loading'?'語音素材待載入':state==='failed'?'語音素材讀取失敗，改用本機語音或提示音及文字。':
        voice.local()?'本機語音可用':'離線語音素材未載入，使用本機語音或文字提示。');
    }
    choice.addEventListener('change',()=>{voice.setLanguage(choice.value);updateStatus();});
    preview.addEventListener('click',async()=>{onPreview?.();await voice.preview();updateStatus();});
    // Resume audio under the first real gesture; fetch clips only from the app's own origin.
    const activate=()=>{if(voice.language!=='off')voice.prepare();};
    doc.addEventListener('pointerdown',activate,{capture:true});
    doc.addEventListener('keydown',activate,{capture:true});
    voice.watch(updateStatus);setLanguage(lang);updateStatus();
  }
  return {get language(){return lang;},translate:tr,setText,setLanguage,mount,mountInterface};
}
