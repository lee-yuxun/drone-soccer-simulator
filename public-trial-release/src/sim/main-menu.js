// Mode selection is a separate screen. Reuse the existing mode/permission-aware
// buttons (rather than clone them), preserving brand and access restrictions.
import {voiceLanguages} from './locale.js';

const element=(tag,text='',attrs={})=>{
  const n=document.createElement(tag);if(text)n.textContent=text;
  for(const [name,value] of Object.entries(attrs))n.setAttribute(name,value);
  return n;
};
const cards=[
  ['[data-mode="quick"]','快速體驗','四分鐘入門 · 1–4 人','01','◉','primary'],
  ['[data-mode="free"]','自由飛行','不計時，自由練習操控','02','✦',''],
  ['[data-mode="training"]','30 級訓練','逐關提升飛行技巧','03','▤',''],
  ['[data-mode="relay"]','趣味賽','刷分、穿越與障礙挑戰','04','◆',''],
  ['[data-mode="match"]','對戰','單人與雙人 · 1v1／3v3／5v5','05','◎',''],
  ['[data-mode-entry="lan"]','連線對戰','加入或建立多人房間','06','⇄','']
];
const modeLabels={quick:'快速體驗',free:'自由飛行',training:'30 級訓練',relay:'趣味賽',brush:'刷分賽',match:'對戰',lan:'連線對戰'};

export function mountMainMenu({locale,voice,onBack,edition}) {
  const bar=document.querySelector('.topbar'), oldNav=bar.querySelector('.modes'), utils=bar.querySelector('.utilities');
  const flight=document.querySelector('main.shell:not(#file-start)');
  const cloudRooms=document.body.hasAttribute('data-cloud-accounts')||document.body.hasAttribute('data-online-rooms')||Boolean(document.querySelector('meta[name=sim-room-endpoint]')?.content);
  const privateRooms=document.body.hasAttribute('data-private-lan');
  const roomLabel=privateRooms?'連線對戰':cloudRooms?'外網對戰':'區域網路對戰';
  const roomDescription=privateRooms?'外網雲端房／區網房主':cloudRooms?'雲端開房・跨網路連線':'同區域網路開房・連線';
  const roomHeading=document.querySelector('#lan-dialog h2');if(roomHeading)locale.setText(roomHeading,roomLabel);
  const root=element('main','',{id:'start-menu',class:'start-menu',hidden:'','aria-labelledby':'menu-title'});
  const top=element('header','',{class:'start-menu-top'});
  const brand=element('div','',{class:'start-menu-brand'});
  const icon=element('img','',{src:'./assets/soccer-drone-icon.svg',alt:''});
  const brandNames=element('div');
  const title=element('strong',edition==='league'?'K LEAGUE 競技版':edition==='creator'?'三緯列印 全功能版':'足球無人機模擬器');
  brandNames.append(title,element('small','DRONE SOCCER SIMULATOR'));brand.append(icon,brandNames);
  const prefs=element('div','',{class:'start-menu-prefs','aria-label':'語言與語音'});
  const langChoice=document.getElementById('sim-ui-language');
  const langLabel=langChoice?.closest('label');
  if(langLabel){langLabel.classList.add('menu-preference');prefs.append(langLabel);}
  const voiceLabel=element('label','',{class:'menu-preference'});
  voiceLabel.append(element('span','語音'));
  const voiceSelect=element('select','',{id:'menu-voice-language','aria-label':'語音提示語言','data-locale-skip':''});
  for(const [key,label] of Object.entries(voiceLanguages))voiceSelect.append(element('option',label,{value:key}));
  voiceSelect.value=voice.language;
  const originalVoice=document.getElementById('sim-voice-language');
  voiceSelect.onchange=()=>{
    if(originalVoice){originalVoice.value=voiceSelect.value;originalVoice.dispatchEvent(new Event('change'));}
    else voice.setLanguage(voiceSelect.value);
  };
  originalVoice?.addEventListener('change',()=>{voiceSelect.value=voice.language;});
  voiceLabel.append(voiceSelect);prefs.append(voiceLabel);
  const preview=element('button','試聽語音',{type:'button',class:'menu-preview'});
  preview.onclick=async()=>{if(voice.language==='off')return;await voice.preview();};prefs.append(preview);
  top.append(brand,prefs);
  const content=element('div','',{class:'start-menu-content'});
  const intro=element('section','',{class:'start-menu-intro'});
  intro.append(element('p','READY TO FLY',{class:'start-menu-eyebrow'}),
    element('h1','選擇遊玩模式',{id:'menu-title',tabindex:'-1'}),
    element('p','準備好遙控器，從你想玩的模式開始。',{class:'start-menu-subtitle'}));
  const menuGrid=element('nav','',{class:'start-menu-grid','aria-label':'遊玩模式'});
  const menuLayout=element('div','',{class:'start-menu-layout'});
  const previewPanel=element('aside','',{class:'start-menu-preview','aria-label':'模式預覽','data-preview':'equipment'});
  const artwork=element('div','',{class:'menu-preview-artwork'});
  const showroom=element('div','',{class:'menu-showroom'});
  showroom.append(element('img','',{src:'./assets/menu-previews/showcase.jpg',alt:'足球無人機與遙控器',decoding:'async'}));
  const modePicture=element('img','',{class:'menu-mode-picture',alt:'實際遊玩畫面',hidden:'',decoding:'async'});
  const previewCaption=element('div','',{class:'menu-preview-caption','aria-live':'polite'});
  const previewKicker=element('span','裝備示意圖',{class:'menu-preview-kicker'});
  const previewTitle=element('h2','足球無人機與遙控器');
  const previewDescription=element('p','將滑鼠移向模式，預覽實際遊玩畫面。');
  previewCaption.append(previewKicker,previewTitle,previewDescription);
  artwork.append(showroom,modePicture);previewPanel.append(artwork,previewCaption);
  const images=['quick','free','training','fun','match','lan'];
  // Preview and its highlighted card remain in sync on mouse, keyboard and touch.
  // A preview is not an entitlement or a selection: the original single-action
  // controls still own entry into a mode and all applicable checks.
  const previewCards=new Map();
  function markPreview(name){
    for(const [buttonName,button] of previewCards){
      if(buttonName===name)button.setAttribute('data-preview-active','');
      else button.removeAttribute('data-preview-active');
    }
  }
  function showEquipment(){
    previewPanel.dataset.preview='equipment';markPreview(null);showroom.hidden=false;modePicture.hidden=true;
    locale.setText(previewKicker,'裝備示意圖');locale.setText(previewTitle,'足球無人機與遙控器');
    locale.setText(previewDescription,'將滑鼠移向模式，預覽實際遊玩畫面。');
  }
  function showModePicture(index,label,desc){
    const name=images[index];previewPanel.dataset.preview=name;markPreview(name);
    modePicture.src=`./assets/menu-previews/${name}.jpg`;modePicture.hidden=false;showroom.hidden=true;
    locale.setText(previewKicker,'實際遊玩畫面');locale.setText(previewTitle,label);locale.setText(previewDescription,desc);
  }
  const restorePreview=()=>{
    const keyboardCard=menuGrid.querySelector('button:focus-visible');
    const hoveredCard=menuGrid.querySelector('button:hover');
    const card=hoveredCard||keyboardCard;
    if(card)card.dispatchEvent(new Event('menu-preview'));
    else showEquipment();
  };
  menuGrid.addEventListener('pointerleave',()=>{
    // Pointer leaves a focused keyboard control unchanged; otherwise display
    // the showroom again. No change of the active game mode occurs.
    const keyboardCard=menuGrid.querySelector('button:focus-visible');
    if(keyboardCard)keyboardCard.dispatchEvent(new Event('menu-preview'));
    else showEquipment();
  });
  menuGrid.addEventListener('focusout',event=>{if(!menuGrid.contains(event.relatedTarget))queueMicrotask(restorePreview);});
  // Load the small local captures ahead of hover; no remote media or extra WebGL context.
  for(const name of images){const img=new Image();img.src=`./assets/menu-previews/${name}.jpg`;}

  for(const [selector,label,desc,number,mark,extra] of cards){
    const b=oldNav.querySelector(selector);if(!b)continue;
    b.classList.add('start-mode-card');if(extra)b.classList.add('featured-card');
    const chip=element('span',mark,{class:'start-mode-icon','aria-hidden':'true'});
    const num=element('span',number,{class:'start-mode-number','aria-hidden':'true'});
    const displayLabel=number==='06'?roomLabel:label,displayDesc=number==='06'?roomDescription:desc;
    const labelNode=element('strong',displayLabel),descNode=element('small',displayDesc);
    const labels=element('span','',{class:'start-mode-labels'});labels.append(labelNode,descNode);
    b.replaceChildren(chip,labels,num);menuGrid.append(b);
    previewCards.set(images[Number(number)-1],b);
    const showPreview=()=>showModePicture(Number(number)-1,displayLabel,displayDesc);
    b.addEventListener('pointerenter',showPreview);b.addEventListener('focus',showPreview);
    b.addEventListener('menu-preview',showPreview);
  }
  const tools=element('section','',{class:'start-menu-tools','aria-label':'其他功能'});
  const actions=element('div','',{class:'start-menu-actions'});
  // Keep the frequently used setup controls and edition-aware account actions
  // directly visible. Use the original controls to preserve event handlers and
  // all entitlement checks.
  const settings=utils.querySelector('[data-dialog="settings-dialog"]');
  if(settings)actions.append(settings);
  actions.append(element('button','遙控器設定',{type:'button','data-dialog':'controller-dialog'}));
  for(const id of ['league-standings-entry','creator-classroom-entry','access-player']){
    const node=document.getElementById(id);if(node)actions.append(node);
  }
  // The room card already opens the create/join screen. Keep the legacy DOM
  // hook for makeLan(), but don't present a second, bypassing room-create path.
  const legacy=element('div','',{hidden:'','aria-hidden':'true'});
  const quickRoom=document.getElementById('quick-room');if(quickRoom)legacy.append(quickRoom);
  for(const b of [...oldNav.children])actions.append(b); // includes cloud account's explicit exit
  const extras=element('details','',{class:'start-menu-more'});
  extras.append(element('summary','其他功能'));
  const secondary=element('div','',{class:'start-menu-actions'});
  const rules=utils.querySelector('[data-dialog="rules-dialog"]');if(rules)secondary.append(rules);
  secondary.append(element('button','操作說明',{type:'button','data-dialog':'controls-dialog'}),
    element('button','飛行成績',{type:'button','data-dialog':'records-dialog'}));
  for(const id of ['creator-demo-entry','device-button']){
    const node=document.getElementById(id);if(node)secondary.append(node);
  }
  extras.append(secondary);tools.append(actions,extras,legacy);
  const footer=element('p','選擇模式後進入飛行畫面，返回主選單可更換模式。',{class:'start-menu-footer'});
  menuLayout.append(menuGrid,previewPanel);content.append(intro,menuLayout,tools,footer);root.append(top,content);
  flight.before(root);
  const back=element('button','返回主選單',{id:'menu-back',type:'button',class:'menu-back'});
  const modeText=element('strong','自由飛行',{id:'menu-current-mode',class:'menu-current-mode'});
  const room=element('button','房間',{id:'menu-room',type:'button','data-dialog':'lan-dialog',hidden:''});
  bar.prepend(back,modeText,room);
  back.onclick=onBack;
  bar.querySelector('.brand')?.addEventListener('click',event=>{event.preventDefault();onBack();});
  document.body.classList.add('menu-layout-enabled');
  function show(){
    root.hidden=false;
    document.body.setAttribute('data-start-menu','');
    for(const button of menuGrid.querySelectorAll('[aria-pressed]'))button.setAttribute('aria-pressed','false');
    voiceSelect.value=voice.language;showEquipment();
  }
  function hide(){
    root.hidden=true;document.body.removeAttribute('data-start-menu');
  }
  return {show,hide,get open(){return !root.hidden;},updateMode(mode){locale.setText(modeText,mode==='lan'?roomLabel:modeLabels[mode]??modeLabels.free);room.hidden=mode!=='lan';}};
}
