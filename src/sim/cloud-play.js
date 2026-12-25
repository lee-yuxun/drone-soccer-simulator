import {quickSeat} from './quick-group.js';
// Account-edition only. Existing LAN, trial and purchased offline edition never
// call this guard. The cloud server is authoritative for leases and online rooms.
export const CLOUD_LEASE_KEY = 'drone-soccer:cloud-play';
export function parseLease(raw, edition) {
  try {
    const value=JSON.parse(raw);
    if(!value || !['league','creator'].includes(value.brand) ||
        (edition && value.brand!==edition) || typeof value.lease!=='string' ||
        !/^[A-Za-z0-9_-]{20,256}$/.test(value.lease)) return null;
    return value;
  } catch {return null;}
}
export function roomProtocol(value, target, origin) {
  const endpoint=new URL(target); const root=new URL(origin);
  if(endpoint.host!==root.host || endpoint.pathname!=='/room' ||
     endpoint.protocol!==(root.protocol==='https:'?'wss:':'ws:') ||
     endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new Error('帳號版只能使用指定的雲端房間。');
  if(!value)throw new Error('尚未開通操控工作階段。');
  return ['sim-play.'+value.lease];
}
export function readCloudLease(edition) {
  try {return parseLease(sessionStorage.getItem(CLOUD_LEASE_KEY),edition);}
  catch {return null;}
}
export async function startCloudPlay() {
  // The server injects this marker exclusively for the cloud account edition.
  if(!document.body.hasAttribute('data-cloud-accounts'))return true;
  const url=new URL(location.href);
  const edition=url.searchParams.get('edition');
  const lease=readCloudLease(edition);
  // Embedded local practice belongs to its validated top-level session.
  if (window.parent !== window) {
    try { return Boolean(lease && quickSeat() && window.parent.location.origin === location.origin &&
      window.parent.document.body.dataset.cloudPlayVerified === 'true' &&
      new URL(window.parent.location.href).searchParams.get('edition') === edition); } catch { return false; }
  }
  let stopped=false;
  const lobby=()=> {
    const u=new URL('/cloud-lobby.html',location.origin);
    const room=url.searchParams.get('room');
    if(/^(?:[A-F0-9]{4}|[A-F0-9]{16})$/i.test(room||''))u.searchParams.set('room',room);
    return u;
  };
  const exit=() => {
    if(stopped)return;stopped=true;
    delete document.body.dataset.cloudPlayVerified;
    document.body.inert=true;
    sessionStorage.removeItem(CLOUD_LEASE_KEY);
    location.replace(lobby().href);
  };
  if(!lease){exit();return false;}
  async function heartbeat(){
    const res=await fetch('/api/cloud/play/heartbeat',{method:'POST',credentials:'same-origin',
      cache:'no-store',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({lease:lease.lease}),signal:AbortSignal.timeout(8000)});
    if(!res.ok)throw Error('工作階段已失效');
  }
  // Same-origin Web Locks prevent a duplicated browser tab from playing with a
  // copied sessionStorage lease. A new device must obtain its own server lease.
  if(!navigator.locks){exit();return false;}
  let releaseLock;
  const acquire=new Promise(resolve=>{
    navigator.locks.request('drone-soccer:cloud-play:'+lease.lease,{ifAvailable:true},async lock=>{
      resolve(Boolean(lock)); if(lock)await new Promise(done=>{releaseLock=done;});
    }).catch(()=>resolve(false));
  });
  if(!await acquire){exit();return false;}
  try{await heartbeat();}catch{releaseLock?.();exit();return false;}
  document.body.dataset.cloudPlayVerified='true';
  const features=lease.features || {};
  document.body.dataset.cloudEdition=lease.brand;
  const brand=document.querySelector('.topbar .brand strong');
  if(brand)brand.textContent=lease.brand==='league'?'K LEAGUE 足球無人機':'三緯列印 足球無人機';
  // UI expresses edition capabilities; the server authorizes all online room events.
  const style=document.createElement('style');
  style.textContent = [
    '[data-cloud-accounts] #device-button{display:none!important}',
    !features.onlineRooms?'[data-cloud-accounts] [data-dialog="lan-dialog"],[data-cloud-accounts] #quick-room{display:none!important}':'',
    lease.brand==='creator'?'[data-cloud-accounts] [data-mode="training"],[data-cloud-accounts] [data-dialog="records-dialog"],[data-cloud-accounts] [data-dialog="rules-dialog"],[data-cloud-accounts] #teacher-settings{display:none!important}':''
  ].join('\n');
  document.head.append(style);
  const menu=document.querySelector('.topbar nav') || document.querySelector('.topbar');
  if(menu){
    const end=document.createElement('button');
    end.type='button';end.textContent='結束操控／回首頁';
    end.onclick=async()=>{
      end.disabled=true;
      try{
        const res=await fetch('/api/cloud/play/stop',{method:'POST',credentials:'same-origin',
          cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({lease:lease.lease}),signal:AbortSignal.timeout(8000)});
        if(!res.ok && res.status!==409 && res.status!==401)throw Error('無法結束');
        exit();
      }catch{end.disabled=false;end.textContent='結束未完成，請再試一次';}
    };
    menu.append(end);
  }
  const timer=setInterval(()=>heartbeat().catch(exit),15000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)heartbeat().catch(exit);});
  window.addEventListener('pagehide',()=>{
    clearInterval(timer);releaseLock?.();
    // Do not send stop on reload: a new page may already have resumed this lease.
    // Backend's bounded heartbeat TTL releases an abandoned seat.
  },{once:true});
  return true;
}
