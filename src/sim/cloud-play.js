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
    try {
      const parentData=window.parent.document.body.dataset;
      const valid=Boolean(lease && quickSeat() && window.parent.location.origin === location.origin && parentData.cloudPlayVerified === 'true' &&
        new URL(window.parent.location.href).searchParams.get('edition') === edition && /^[a-f0-9]{64}$/.test(parentData.cloudAccountId));
      if(valid){document.body.dataset.cloudPlayVerified='true';document.body.dataset.cloudEdition=edition;document.body.dataset.cloudAccountId=parentData.cloudAccountId;if(parentData.cloudDevice==='true')document.body.dataset.cloudDevice='true';}
      return valid;
    } catch { return false; }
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
    delete document.body.dataset.cloudAccountId;delete document.body.dataset.cloudDevice;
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
    const verified=await res.json();
    if(verified.brand!==lease.brand)throw Error('工作階段品牌不符');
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
  let accountId,schoolDevice=false;
  try{
    await heartbeat();
    const session=await fetch('/api/cloud/session',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!session.ok)throw Error('帳號狀態失效');
    const account=(await session.json()).account;accountId=account?.id;schoolDevice=account?.device===true;
    if(typeof accountId!=='string'||!/^[a-f0-9]{64}$/.test(accountId))throw Error('帳號識別失效');
  }catch{releaseLock?.();exit();return false;}
  document.body.dataset.cloudAccountId=accountId;if(schoolDevice)document.body.dataset.cloudDevice='true';
  document.body.dataset.cloudPlayVerified='true';
  const features=lease.features || {};
  document.body.dataset.cloudEdition=lease.brand;
  const brand=document.querySelector('.topbar .brand strong');
  if(brand)brand.textContent=lease.brand==='league'?'K LEAGUE 競技版':'三緯列印 全功能版';
  // UI expresses edition capabilities; the server authorizes all online room events.
  const style=document.createElement('style');
  style.textContent = [
    '[data-cloud-accounts] #device-button{display:none!important}',
    !features.onlineRooms?'[data-cloud-accounts] [data-dialog="lan-dialog"],[data-cloud-accounts] #quick-room{display:none!important}':'',
    (lease.brand==='league'||schoolDevice)?'[data-cloud-accounts] #teacher-settings,[data-cloud-accounts] [data-settings="course"]{display:none!important}':''
  ].join('\n');
  document.head.append(style);
  const preview=document.querySelector('#flight-dialog a[href="./models.html"]');
  if(preview){if(lease.brand==='creator')preview.href='./models.html?edition=creator';else preview.hidden=true;}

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
  // A restored back/forward-cache document no longer owns its original lock or timer.
  // Reenter through the lobby rather than running an unverified stale simulator.
  window.addEventListener('pageshow',event=>{if(event.persisted)exit();});
  window.addEventListener('pagehide',()=>{
    clearInterval(timer);releaseLock?.();
    // Do not send stop on reload: a new page may already have resumed this lease.
    // Backend's bounded heartbeat TTL releases an abandoned seat.
  },{once:true});
  return true;
}
