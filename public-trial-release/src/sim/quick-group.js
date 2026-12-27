import {padInstruction,padCommandLabels} from './gamepad.js';
import {beginGroupCalibration,pollGroupCalibration,groupCalibrationProfiles,readGroupProfile,readGroupMode,readGroupBindings,saveGroupConfiguration,controllerByKey,beginGroupButtonLearning,pollGroupButtonLearning,applyGroupButtonLearning} from './quick-group-calibration.js';
// Same-device quick practice: 2–4 independent lessons inside one parent page.
// Only a same-origin iframe created by the group launcher can become a seat.
export const groupCount = (value) => ['2','3','4'].includes(String(value)) ? Number(value) : 0;
export const deviceKey = pad => pad.index + ':' + pad.id;
export const fourAxisPads = pads => Array.from(pads ?? []).filter(p => p && p.connected !== false && p.axes?.length >= 4);
export function uniqueAssignments(pads, count, previous = []) {
  const available = fourAxisPads(pads).map(deviceKey), used = new Set();
  const result = Array.from({length:count}, (_,i) => {
    const key = previous[i];
    if (available.includes(key) && !used.has(key)) { used.add(key); return key; }
    return '';
  });
  return result.map(key => {
    if (key) return key;
    const next = available.find(value => !used.has(value)) ?? '';
    if (next) used.add(next);
    return next;
  });
}
export function validAssignments(pads, count, keys) {
  const available = new Set(fourAxisPads(pads).map(deviceKey));
  return count >= 2 && count <= 4 && keys.length === count &&
    new Set(keys).size === count && keys.every(key => available.has(key));
}
export function quickSeat(win = globalThis.window) {
  if (!win || win.parent === win) return null;
  try {
    const frame = win.frameElement;
    const seat = Number(new URL(win.location.href).searchParams.get('quick-seat'));
    if (!Number.isInteger(seat) || seat < 1 || seat > 4 ||
        frame?.dataset.quickSeat !== String(seat) ||
        !frame.dataset.padKey ||
        !win.parent.document.getElementById('quick-group-root')?.contains(frame)) return null;
    return {seat, key: frame.dataset.padKey};
  } catch { return null; }
}
export function quickGroupCount(win = globalThis.window) {
  return win && win.parent === win ? groupCount(new URL(win.location.href).searchParams.get('quick-group')) : 0;
}
function cleanURL(url) {
  for (const key of ['quick-group','quick-seat','lan','room','server']) url.searchParams.delete(key);
  return url;
}
const urlFor = (params = {}) => {
  const url = cleanURL(new URL(location.href));
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  return url;
};
export function openQuickGroup(count) {
  if (!groupCount(count) || window.parent !== window) return false;
  location.assign(urlFor({'quick-group':count}));
  return true;
}
const element = (tag, text = '', attrs = {}) => {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
  return node;
};
const readPads = () => {
  try { return navigator.getGamepads?.() ?? []; } catch { return []; }
};
export function mountQuickGroup(count, locale) {
  const setText=(node,value)=>locale?locale.setText(node,value):(node.textContent!==value&&(node.textContent=value));
  document.body.classList.add('quick-group-mode');
  const root=element('main','',{id:'quick-group-root','data-count':count});
  const header=element('header','',{class:'quick-group-head'});
  const title=element('h1','快速體驗 · '+count+' 人');
  const cancel=element('button','離開分割畫面',{type:'button'});
  cancel.onclick=()=>location.assign(urlFor());
  const full=element('button','全螢幕',{type:'button',hidden:''});
  const fullscreen=()=>{try{document.documentElement.requestFullscreen?.().catch(()=>{});}catch{}};
  full.onclick=()=>{if(document.fullscreenElement)document.exitFullscreen?.();else fullscreen();};
  document.addEventListener('fullscreenchange',()=>setText(full,document.fullscreenElement?'退出全螢幕':'全螢幕'));
  const setup=element('section','',{class:'quick-group-setup'});
  const help=element('p','接妥每人的 USB 遙控器並操作一下。每位玩家須使用不同裝置。');
  const selection=element('div','',{class:'quick-group-select'});
  const status=element('p','等待遊戲控制器…',{role:'status'});
  const phase=element('p','',{class:'quick-group-phase',role:'status'});
  const commands=element('div','',{class:'quick-group-buttons',hidden:''});
  const commandSelect=element('select','',{'aria-label':'集中設定按鍵功能'});
  for(const [key,label] of Object.entries(padCommandLabels))commandSelect.append(element('option',label,{value:key}));
  const learn=element('button','同時學習選定按鍵',{type:'button'});
  const confirm=element('button','確認已偵測的按鍵',{type:'button',disabled:''});
  const skip=element('button','取消按鍵學習',{type:'button',hidden:''});
  commands.append(commandSelect,learn,confirm,skip);
  const controls=element('div','',{class:'quick-group-actions'});
  const calibrate=element('button','開始集中校正',{type:'button',class:'primary'});
  const reuse=element('button','使用已儲存的四軸設定',{type:'button'});
  const create=element('button','儲存並開啟全螢幕',{type:'button',class:'primary',disabled:''});
  const restart=element('button','取消並重新校正',{type:'button',hidden:''});
  controls.append(calibrate,restart,reuse,create);
  setup.append(help,selection,status,phase,commands,controls);
  const grid=element('section','',{class:'quick-group-grid'});
  const allStart=element('button','同時開始快速體驗',{type:'button',class:'primary',hidden:'',disabled:''});
  const unlock=element('button','全員解鎖（空白鍵）',{type:'button',hidden:'',disabled:''});
  const allStatus=element('span','',{role:'status',class:'quick-group-all-status'});
  header.append(title,allStatus,allStart,unlock,full,cancel);
  root.append(header,setup,grid);
  document.body.append(root);
  let storage;try{storage=localStorage}catch{}
  let keys=[],selects=[],modes=[],details=[],cards=[],padsSignature='',run=null,learning=null,profiles=null,bindings=[];
  let created=false,started=false,saveError='';
  for(let i=0;i<count;i++){
    const card=element('article','',{class:'quick-calibration-card'});
    const label=element('label','玩家 '+(i+1));
    const select=element('select','',{'aria-label':'玩家 '+(i+1)+' 遙控器'});
    const mode=element('select','',{'aria-label':'玩家 '+(i+1)+' 遙控模式'});
    mode.append(element('option','Mode 2（左手油門）',{value:'2'}),element('option','Mode 1（右手油門）',{value:'1'}));
    mode.value=String(readGroupMode(storage,i+1));
    const detail=element('p','等待控制器',{class:'quick-calibration-status','aria-live':'polite'});
    select.onchange=()=>{
      const other=selects.findIndex((node,j)=>j!==i&&node.value===select.value&&select.value);
      if(other>=0)keys[other]=keys[i];keys[i]=select.value;
      run=null;profiles=null;learning=null;saveError='';refresh(true);
    };
    mode.onchange=()=>{run=null;profiles=null;learning=null;saveError='';refresh(true);};
    selects.push(select);modes.push(mode);details.push(detail);cards.push(card);
    label.append(select);card.append(label,mode,detail);selection.append(card);
  }
  const modeValues=()=>modes.map(m=>Number(m.value));
  const devices=()=>fourAxisPads(readPads());
  const savedProfiles=pads=>keys.map((key,i)=>readGroupProfile(storage,i+1,controllerByKey(pads,key),modeValues()[i]));
  function updateUI(pads){
    const valid=validAssignments(pads,count,keys);
    const running=run&&!run.done&&!run.error;
    const saved=valid?savedProfiles(pads):[];
    calibrate.disabled=!valid||Boolean(running)||Boolean(learning);
    restart.hidden=!running;
    skip.hidden=!learning;
    reuse.disabled=!valid||!saved.every(Boolean)||Boolean(running)||Boolean(learning);
    create.disabled=!valid||!profiles||Boolean(running)||Boolean(learning);
    commands.hidden=!profiles;
    learn.disabled=!valid||Boolean(learning);
    commandSelect.disabled=Boolean(learning);
    confirm.disabled=!learning||!learning.seats.some(s=>s.candidate!==null);
    for(let i=0;i<count;i++){
      const pad=controllerByKey(pads,keys[i]);
      selects[i].disabled=Boolean(running)||Boolean(learning);
      modes[i].disabled=Boolean(running)||Boolean(learning);
      let text=pad?(saved[i]?'已有校正設定':'等待集中校正'):'未連接';
      if(run?.error)text='校正未完成';
      else if(running){
        const seat=run.seats[i],c=seat.calibration;
        text=c.returning?'放回中心位置':c.axes.length>run.step?'本步完成，等待其他玩家':padInstruction(run.step,seat.mode);
      }else if(profiles&&pad){
        text='四軸校正完成';
        if(learning)text=learning.seats[i].candidate!==null?'按鍵已偵測':'按一次實體鍵或扳動輔助開關';
      }
      setText(details[i],text);
      cards[i].classList.toggle('calibrated',Boolean(profiles&&pad));
    }
    setText(phase,saveError||run?.error|| (running?'第 '+(run.step+1)+'／4 步：各玩家依卡片方向操作並回中；完成後自動進入下一步。':
      learning?'請各玩家操作要指定的按鍵，再按確認。未偵測的席位保留原設定。':
      profiles?'全部校正完成。可選擇集中學習實體鍵，或直接進入全螢幕；空白鍵可全員解鎖。':
      '先將所有搖桿（含油門）移到行程中央，再開始集中校正。'));
  }
  function refresh(force=false){
    if(created)return;
    const pads=devices(),signature=JSON.stringify(pads.map(p=>[deviceKey(p),p.axes.length,p.buttons?.length]));
    if(force||signature!==padsSignature){
      padsSignature=signature;
      if(run&&!run.done&&!run.error){pollGroupCalibration(run,pads);}
      if(!run||run.error||run.done){
        const next=uniqueAssignments(pads,count,keys);
        if(next.some((key,i)=>key!==keys[i])){run=null;profiles=null;learning=null;}
        keys=next;
      }
      selects.forEach((select,i)=>{
        select.replaceChildren(element('option','未連接',{value:''}),...pads.map(p=>element('option','插槽 '+(p.index+1)+' · '+(p.id||'USB 控制器'),{value:deviceKey(p)})));
        select.value=keys[i]??'';
      });
      setText(status,pads.length+' 支四軸控制器已辨識；需要 '+count+' 支不同裝置。');
    }
    if(run&&!run.error&&!run.done){
      pollGroupCalibration(run,pads);
      if(run.done)profiles=groupCalibrationProfiles(run,savedProfiles(pads));
    }
    if(learning&&profiles)pollGroupButtonLearning(learning,pads,profiles,bindings,performance.now());
    updateUI(pads);
  }
  function loadBindings(pads){bindings=keys.map((key,i)=>readGroupBindings(storage,i+1,controllerByKey(pads,key)));}
  calibrate.onclick=()=>{const pads=devices();if(!validAssignments(pads,count,keys))return;
    profiles=null;learning=null;saveError='';loadBindings(pads);run=beginGroupCalibration(pads,keys,modeValues());refresh(true);};
  restart.onclick=()=>{run=null;profiles=null;learning=null;saveError='';refresh(true);};
  skip.onclick=()=>{learning=null;refresh();};
  reuse.onclick=()=>{const pads=devices();if(!validAssignments(pads,count,keys))return;
    const values=savedProfiles(pads);if(values.every(Boolean)){profiles=values.map(profile=>({...profile,deadzone:0}));run=null;learning=null;saveError='';loadBindings(pads);refresh(true);}};
  learn.onclick=()=>{if(!profiles)return;learning=beginGroupButtonLearning(devices(),keys,commandSelect.value);refresh();};
  confirm.onclick=()=>{if(!learning)return;bindings=applyGroupButtonLearning(learning,bindings);learning=null;refresh();};
  const frames=[],ready=new Map();
  const syncReady=()=>{
    const n=frames.filter(f=>ready.get(f)===true).length;
    allStart.disabled=started||n!==count;
    unlock.disabled=!started||n===0;
    if(!started)setText(allStatus,'遙控器 '+n+'／'+count+' 已就緒');
  };
  function armAll(){
    if(!started)return;
    for(const frame of frames)if(ready.get(frame))frame.contentWindow.postMessage({type:'quick-seat-arm',seat:Number(frame.dataset.quickSeat)},location.origin);
  }
  function space(event){
    if(!started||event.code!=='Space'||event.repeat||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName)||event.target?.isContentEditable)return;
    event.preventDefault();armAll();
  }
  window.addEventListener('keydown',space);
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin)return;
    const frame=frames.find(f=>f.contentWindow===event.source);
    if(!frame||event.data?.seat!==Number(frame.dataset.quickSeat))return;
    if(event.data.type==='quick-seat-arm-request'){if(ready.get(frame))armAll();return;}
    if(event.data.type!=='quick-seat-status')return;
    ready.set(frame,event.data.ready===true);syncReady();
    if(started&&event.data.ready!==true)setText(allStatus,'有控制器離線；該格停止輸入。');
    else if(started&&frames.every(f=>ready.get(f)))setText(allStatus,'快速體驗進行中 · 空白鍵全員解鎖');
  });
  allStart.onclick=()=>{
    if(allStart.disabled||started)return;
    started=true;allStart.disabled=true;unlock.disabled=false;
    setText(allStatus,'快速體驗進行中 · 空白鍵全員解鎖');
    const startAt=Date.now()+350;
    for(const frame of frames)frame.contentWindow.postMessage({type:'quick-seat-start',seat:Number(frame.dataset.quickSeat),startAt},location.origin);
  };
  unlock.onclick=armAll;
  create.onclick=()=>{
    const pads=devices();
    if(created||!profiles||!validAssignments(pads,count,keys)){refresh(true);return;}
    if(!saveGroupConfiguration(storage,pads,keys,modeValues(),profiles,bindings)){saveError='未能儲存校正。請檢查瀏覽器儲存設定。';refresh();return;}
    created=true;setup.hidden=true;allStart.hidden=false;unlock.hidden=false;full.hidden=false;root.classList.add('is-playing');
    // This runs directly in the operator's click gesture; the viewport fallback is always active.
    fullscreen();
    for(let i=0;i<count;i++){
      const frame=element('iframe','',{title:'玩家 '+(i+1)+' 快速體驗',allow:'gamepad; fullscreen',class:'quick-group-pane'});
      frame.dataset.quickSeat=String(i+1);frame.dataset.padKey=keys[i];frame.src=urlFor({'quick-seat':i+1}).href;
      frames.push(frame);grid.append(frame);
    }
    syncReady();
  };
  refresh(true);const timer=setInterval(refresh,100);
  window.addEventListener('pagehide',()=>{clearInterval(timer);window.removeEventListener('keydown',space);},{once:true});
}
export function mountQuickSeat(config, {start, ready, stop, arm}) {
  document.body.classList.add('quick-seat-mode');
  const panel=element('aside','',{class:'quick-seat-status'});
  const name=element('strong','玩家 '+config.seat);
  const status=element('span','請操作遙控器並完成校正。',{role:'status'});
  panel.append(name,status);
  document.querySelector('.cockpit').prepend(panel);
  let lastReady, begun=false, pending=false, timer;
  function poll(){
    const next=Boolean(ready());
    if(next!==lastReady){
      status.textContent=next ? begun ? '控制器已連接' : '遙控器已就緒，等待全員開始' : '遙控器待連接或校正';
      if(lastReady===true&&!next)stop();
      lastReady=next;
      parent.postMessage({type:'quick-seat-status',seat:config.seat,ready:next},location.origin);
    }
  }
  const listener=event=>{
    if(event.source!==parent||event.origin!==location.origin||event.data?.seat!==config.seat)return;
    if(event.data.type==='quick-seat-arm'){if(begun&&ready())arm?.();return;}
    if(event.data.type!=='quick-seat-start'||begun||pending||!ready())return;
    const time=Number(event.data.startAt);
    if(!Number.isFinite(time)||time<Date.now()-3000||time>Date.now()+3000)return;
    pending=true;
    timer=setTimeout(()=>{pending=false;if(ready()){begun=true;start(time);status.textContent='快速體驗中';}else{stop();}},Math.max(0,time-Date.now()));
  };
  const space=event=>{
    if(!begun||!ready()||event.code!=='Space'||event.repeat||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName)||event.target?.isContentEditable)return;
    event.preventDefault();event.stopPropagation();
    parent.postMessage({type:'quick-seat-arm-request',seat:config.seat},location.origin);
  };
  window.addEventListener('keydown',space,true);
  window.addEventListener('message', listener);
  const pollTimer=setInterval(poll,100);poll();
  window.addEventListener('pagehide',()=>{clearInterval(pollTimer);clearTimeout(timer);window.removeEventListener('message',listener);window.removeEventListener('keydown',space,true);},{once:true});
}
