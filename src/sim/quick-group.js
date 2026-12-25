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
export function mountQuickGroup(count) {
  document.body.classList.add('quick-group-mode');
  const root = element('main','',{id:'quick-group-root','data-count':count});
  const header = element('header','',{class:'quick-group-head'});
  const title = element('h1','快速體驗 · '+count+' 人');
  const cancel = element('button','離開分割畫面',{type:'button'});
  cancel.onclick = () => location.assign(urlFor());
  header.append(title,cancel);
  const setup = element('section','',{class:'quick-group-setup'});
  const help = element('p','接妥每人的 USB 遙控器並操作一下。每位玩家必須選擇不同的裝置。（每支至少四個飛行軸。）');
  const selection = element('div','',{class:'quick-group-select'});
  const status = element('p','等待遊戲控制器…',{role:'status'});
  const create = element('button','進入各自校正',{type:'button',class:'primary'});
  create.disabled=true;
  setup.append(help,selection,status,create);
  const grid=element('section','',{class:'quick-group-grid'});
  const allStart=element('button','同時開始快速體驗',{type:'button',class:'primary',hidden:''});
  allStart.disabled=true;
  const allStatus=element('span','',{role:'status',class:'quick-group-all-status'});
  header.append(allStart,allStatus);
  root.append(header,setup,grid);
  document.body.append(root);
  let keys=[], selects=[], padsSignature='', created=false, started=false;
  Array.from({length:count},(_,i)=>{
    const label=element('label','玩家 '+(i+1));
    const select=element('select','',{'aria-label':'玩家 '+(i+1)+' 遙控器'});
    select.onchange=()=>{
      const other=selects.findIndex((node,j)=>j!==i&&node.value===select.value&&select.value);
      if(other>=0){ keys[other]=keys[i]; }
      keys[i]=select.value;
      refresh(true);
    };
    selects.push(select);label.append(select);selection.append(label);
  });
  function refresh(force=false) {
    if(created)return;
    const pads=fourAxisPads(readPads()), signature=JSON.stringify(pads.map(p=>[deviceKey(p),p.axes.length,p.buttons?.length]));
    if(force || signature!==padsSignature){
      padsSignature=signature;
      keys=uniqueAssignments(pads,count,keys);
      selects.forEach((select,i)=>{
        select.replaceChildren(element('option','未連接',{value:''}), ...pads.map(p=>element('option','插槽 '+(p.index+1)+' · '+(p.id||'USB 控制器'),{value:deviceKey(p)})));
        select.value=keys[i];
      });
      create.disabled=!validAssignments(pads,count,keys);
      status.textContent=pads.length+' 支四軸控制器已辨識；需要 '+count+' 支不同裝置。';
    }
  }
  const frames=[], ready=new Map();
  const syncReady = () => {
    const n=frames.filter(frame=>ready.get(frame)===true).length;
    allStart.disabled=started||n!==count;
    if(!started)allStatus.textContent='完成校正 '+n+'／'+count+'；逐格按控制器設定。';
  };
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin||event.data?.type!=='quick-seat-status')return;
    const frame=frames.find(f=>f.contentWindow===event.source);
    if(!frame||event.data.seat!==Number(frame.dataset.quickSeat))return;
    ready.set(frame,event.data.ready===true);
    syncReady();
    if(started&&event.data.ready!==true) allStatus.textContent='有控制器離線或尚未校正；該格停止輸入。';
    else if(started&&frames.every(f=>ready.get(f))) allStatus.textContent='快速體驗進行中。';
  });
  allStart.onclick=()=>{
    if(allStart.disabled||started)return;
    started=true;allStart.disabled=true;
    allStatus.textContent='快速體驗進行中。';
    const startAt=Date.now()+350;
    for(const frame of frames) frame.contentWindow.postMessage({type:'quick-seat-start',seat:Number(frame.dataset.quickSeat),startAt},location.origin);
  };
  create.onclick=()=>{
    if(created||!validAssignments(readPads(),count,keys)){refresh(true);return;}
    created=true;setup.hidden=true;allStart.hidden=false;
    for(let i=0;i<count;i++){
      const frame=element('iframe','',{title:'玩家 '+(i+1)+' 快速體驗',allow:'gamepad; fullscreen',class:'quick-group-pane'});
      frame.dataset.quickSeat=String(i+1);
      frame.dataset.padKey=keys[i];
      frame.src=urlFor({'quick-seat':i+1}).href;
      frames.push(frame);grid.append(frame);
    }
    syncReady();
  };
  refresh(true);
  const timer=setInterval(refresh,250);
  window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
}
export function mountQuickSeat(config, {start, ready, stop}) {
  document.body.classList.add('quick-seat-mode');
  const panel=element('aside','',{class:'quick-seat-status'});
  const name=element('strong','玩家 '+config.seat);
  const status=element('span','請操作遙控器並完成校正。',{role:'status'});
  panel.append(name,status);
  document.querySelector('.cockpit').prepend(panel);
  let lastReady, begun=false, timer;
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
    if(event.source!==parent||event.origin!==location.origin||event.data?.type!=='quick-seat-start'||
       event.data.seat!==config.seat||begun||!ready())return;
    const time=Number(event.data.startAt);
    if(!Number.isFinite(time)||time<Date.now()-3000||time>Date.now()+3000)return;
    begun=true;
    timer=setTimeout(()=>{if(ready()){start();status.textContent='快速體驗中';}else{begun=false;stop();}},Math.max(0,time-Date.now()));
  };
  window.addEventListener('message', listener);
  const pollTimer=setInterval(poll,100);poll();
  window.addEventListener('pagehide',()=>{clearInterval(pollTimer);clearTimeout(timer);window.removeEventListener('message',listener);},{once:true});
}
