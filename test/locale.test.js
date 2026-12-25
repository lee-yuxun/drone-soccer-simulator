import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createVoiceCue, createLocale, pickLocalVoice, translateText, voicePhrases } from '../src/sim/locale.js';
import { uiStrings } from '../src/sim/locale-strings.js';

const V = (lang,localService=true) => ({lang,localService,name:lang});
const fakeSpeak = voices => {
  const sent=[];
  const speech={getVoices:()=>voices,speak:u=>sent.push(u),cancel(){},speaking:false,pending:false};
  class U { constructor(text){this.text=text;} }
  return {sent,speech,Utterance:U};
};
const settings = () => ({volume:.5,effects:.8,muted:false});
test('every static Chinese simulator index text has EN and VI strings',async()=>{
  const index=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const html=index.replace(/<script[\s\S]*?<\/script>/g,'').replace(/<style[\s\S]*?<\/style>/g,'');
  for(const match of html.matchAll(/>([^<>]*[\u3400-\u9fff][^<>]*)</g)){
    const raw=match[1].trim();if(!raw)continue;
    assert.ok(uiStrings[raw]?.en&&uiStrings[raw]?.vi,raw);
  }
});
test('exact translations preserve source whitespace and unknown names',()=>{
  assert.equal(translateText('  快速體驗 ', 'en'),'  Quick Experience ');
  assert.equal(translateText('快速體驗','vi'),'Trải nghiệm nhanh');
  assert.equal(translateText('快速體驗','zh-Hant'),'快速體驗');
  assert.equal(translateText('Alan','vi'),'Alan');
  assert.equal(translateText('快速體驗','unknown'),'快速體驗');
});
test('dynamic score stays readable with numerical scores intact',()=>{
  assert.equal(translateText('紅隊進球！　2 : 1','en'),'Red team scored!　2 : 1');
  assert.equal(translateText('玩家 2 獲勝　3 : 1','en'),'Player 2 wins　3 : 1');
  assert.equal(translateText('SET 1 · 局勝 1–0','vi'),'SET 1 · số hiệp thắng 1–0');
  assert.equal(translateText('▲ 紅隊 · 得分手','vi'),'▲ Đội đỏ · Tiền đạo');
});
test('all four voice packs contain every required role, scoring and return cue',()=>{
  for(const lang of ['zh-TW','nan-TW','en','vi']){
    for(const key of ['goal','goalHome','returned','striker','support','left','right','sweeper','defender','spectator']){
      assert.ok(voicePhrases[lang][key]?.length,lang+':'+key);
    }
  }
});
test('only matching local voices; Mandarin never silently substitutes for Taiwanese',()=>{
  const zh=V('zh-TW'), en=V('en-US'), cloud=V('vi-VN',false), nan=V('nan-TW');
  assert.equal(pickLocalVoice([zh,en,cloud],'nan-TW'),null);
  assert.equal(pickLocalVoice([cloud],'vi'),null);
  assert.equal(pickLocalVoice([zh,nan],'nan-TW'),nan);
  assert.equal(pickLocalVoice([zh,en],'en'),en);
  assert.equal(pickLocalVoice([V('zh-nan-TW')],'nan-TW')?.lang,'zh-nan-TW');
});
test('speech uses installed voice, original phrase and existing volume; duplicate IDs are suppressed',()=>{
  const fixture=fakeSpeak([V('en-US')]), opts=settings();
  const voice=createVoiceCue(opts,fixture);
  voice.setLanguage('en');
  assert.equal(voice.cue('goalHome','goal:1'),true);
  assert.equal(voice.cue('goalHome','goal:1'),false);
  assert.equal(fixture.sent[0].text,voicePhrases.en.goalHome);
  assert.equal(fixture.sent[0].volume,.4);
  assert.equal(fixture.sent[0].voice.localService,true);
  opts.muted=true;
  assert.equal(voice.cue('returned','return:1'),false);
  assert.equal(fixture.sent.length,1);
});
test('missing local language and disabled speech degrade to false, preserving app sound/text fallback',()=>{
  const fixture=fakeSpeak([V('zh-TW'),V('vi-VN',false)]);
  const voice=createVoiceCue(settings(),fixture);
  voice.setLanguage('nan-TW');
  assert.equal(voice.local(),null);
  assert.equal(voice.cue('goal','g'),false);
  voice.setLanguage('off');
  assert.equal(voice.cue('goal','g'),false);
  assert.equal(fixture.sent.length,0);
});
test('UI and voice preferences persist independently; corrupt values fall back safely',()=>{
  const map=new Map(), storage={getItem:key=>map.get(key),setItem:(key,v)=>map.set(key,v)};
  const locale=createLocale({doc:null,storage});
  const voice=createVoiceCue(settings(),{storage,...fakeSpeak([])});
  locale.setLanguage('vi');voice.setLanguage('nan-TW');
  assert.equal(createLocale({doc:null,storage}).language,'vi');
  assert.equal(createVoiceCue(settings(),{storage}).language,'nan-TW');
  map.set('drone-soccer:ui-language','garbage');
  assert.equal(createLocale({doc:null,storage}).language,'zh-Hant');
});
test('dynamic HUD text can update after language switch without changing original value',()=>{
  const locale=createLocale({doc:null});
  const node={textContent:''};
  locale.setLanguage('en');locale.setText(node,'回己方半場');
  assert.equal(node.textContent,'Return to your own half');
  locale.setLanguage('vi');locale.setText(node,'回己方半場');
  assert.equal(node.textContent,'Về nửa sân nhà');
});

test('all static lobby HTML labels have English and Vietnamese translations', async ()=>{
 const html=(await readFile(new URL('../cloud-lobby.html',import.meta.url),'utf8')).replace(/<script[\s\S]*?<\/script>/g,'');
 for(const m of html.matchAll(/>([^<>]*[\u3400-\u9fff][^<>]*)</g)){
   const text=m[1].trim();if(!text)continue;assert.ok(uiStrings[text]?.en&&uiStrings[text]?.vi,text);
 }
});
test('dynamic quick-group and entitlement labels preserve counts and dates',()=>{
 assert.equal(translateText('快速體驗 · 4 人','en'),'Quick Experience · 4 players');
 assert.equal(translateText('玩家 4 遙控器','vi'),'Người chơi 4 bộ điều khiển');
 assert.equal(translateText('玩家版 · 到期 2027/12/25','en'),'Player edition · Expires 2027/12/25');
 assert.equal(translateText('須有 10 名真人入席。','en'),'10 human players must be seated.');
 assert.equal(translateText('第 23 關 · 守門封鎖','en'),'Level 23 · Goal defense');
});
test('recorded sprite takes precedence over local speech; mute and dedup remain active',()=>{
 const fixture=fakeSpeak([V('en-US')]);let played=0;
 const sprite={play:(lang,type)=>{played++;assert.equal(lang,'en');return type==='goal';},prepare:async()=>true,state:()=> 'ready',watch(){},stop(){}};
 const s=settings(), voice=createVoiceCue(s,{...fixture,sprite});
 voice.setLanguage('en');assert.equal(voice.cue('goal','g1'),true);
 assert.equal(voice.cue('goal','g1'),false);assert.equal(played,1);assert.equal(fixture.sent.length,0);
 s.muted=true;assert.equal(voice.cue('returned','r1'),false);assert.equal(played,1);
});
