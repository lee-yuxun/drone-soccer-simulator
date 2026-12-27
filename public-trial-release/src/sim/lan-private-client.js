// No browser storage, URL, query, cookie or subprotocol contains the LAN ticket.
// The existing cloud session/lease heartbeat stays on the authenticated origin.
const brandSet=new Set(['league','creator']);
const hostId=/^[A-Za-z0-9_-]{16,96}$/;
const roomCode=/^(?:[A-F0-9]{4}|[A-F0-9]{16})$/;
const seatCode=/^(?:watch|[01]:(?:striker|support|defender|left|right|sweeper))$/;
function secureOrigin(raw,cloudOrigin){
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.origin!==raw||url.origin===cloudOrigin||url.username||url.password||
    ['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('無效的區網 HTTPS 房主');
  return url.origin;
}
export async function privateLanCatalog({brand,cloudOrigin,fetcher=fetch}){
  if(!brandSet.has(brand)||new URL(cloudOrigin).protocol!=='https:')return [];
  const response=await fetcher(new URL('/api/cloud/lan/catalog?brand='+brand,cloudOrigin),{
    credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!response.ok)return [];
  const raw=await response.json();
  if(!Array.isArray(raw)||raw.length>64)throw Error('區網房主清單錯誤');
  return raw.map(h=>{
    if(!hostId.test(h.id)||!Array.isArray(h.rooms)||!h.rooms.length||h.rooms.length>10)throw Error('區網房主清單錯誤');
    return {id:h.id,origin:secureOrigin(h.origin,cloudOrigin),rooms:h.rooms.map(room=>{
      if(!roomCode.test(room.code)||room.brand!==brand||![3,5].includes(room.size)||![60,120,180].includes(room.roundSeconds)||
        !Array.isArray(room.seats)||!room.seats.every(seat=>seatCode.test(seat)))throw Error('區網房間清單錯誤');
      return {code:room.code,brand,size:room.size,roundSeconds:room.roundSeconds,fillAI:room.fillAI===true,seats:[...room.seats]};
    })};
  });
}
// Ask the browser for local-network permission before minting the 30-second ticket.
// Standard CORS is restricted to the registered cloud origin; never send credentials.
// Actual admission still requires the trusted TLS connection and signed seat ticket.
export async function probePrivateLanHost({catalog,selection,cloudOrigin,fetcher=fetch,signal}){
  const host=catalog.find(h=>h.id===selection.host);
  if(!host?.rooms.some(r=>r.code===selection.room&&r.seats.includes(selection.seat)))throw Error('區網房間或帳號授權無效');
  const endpoint=new URL('/healthz',secureOrigin(host.origin,cloudOrigin));
  try{
    const response=await fetcher(endpoint,{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000)});
    if(!response.ok||((await response.text()).trim()!=='ok'))throw Error('local host unavailable');
  }catch{throw Error('區網連線失敗：請確認同一 Wi-Fi、允許本機網路存取，以及房主 HTTPS 憑證正常；不要略過憑證警告。');}
}
export async function openPrivateLan({catalog,selection,lease,cloudOrigin,fetcher=fetch,WebSocketType=WebSocket}){
  const host=catalog.find(h=>h.id===selection.host);
  const room=host?.rooms.find(r=>r.code===selection.room&&r.brand===lease?.brand);
  if(!room?.seats.includes(selection.seat)||lease?.features?.onlineRooms!==true||!/^[a-f0-9]{64}$/.test(lease.lease))
    throw Error('區網房間或帳號授權無效');
  const local=secureOrigin(host.origin,cloudOrigin);
  const response=await fetcher(new URL('/api/cloud/lan/issue',cloudOrigin),{
    method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:lease.lease,host:host.id,brand:room.brand,room:room.code,seat:selection.seat})});
  if(!response.ok)throw Error('區網票券遭拒：確認席位與帳號授權，或稍後重試');
  let {ticket}=await response.json();
  if(typeof ticket!=='string'||ticket.length>2048||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(ticket))throw Error('區網票券格式錯誤');
  const endpoint=new URL('/lan-room',local);endpoint.protocol='wss:';
  const denied=()=>Error('區網連線失敗：請確認同一 Wi-Fi、允許本機網路存取，以及房主 HTTPS 憑證正常；不要略過憑證警告。');
  let socket;try{socket=new WebSocketType(endpoint.href);}catch{ticket=undefined;throw denied();}
  return new Promise((resolve,reject)=>{
    let completed=false;
    const finish=error=>{
      if(completed)return;completed=true;clearTimeout(timeout);ticket=undefined;
      socket.removeEventListener('open',onOpen);socket.removeEventListener('error',onError);socket.removeEventListener('close',onClose);
      if(error){socket.close();reject(error);}else resolve(socket);
    };
    const onOpen=()=>{
      try {
        socket.send(JSON.stringify({type:'admit',ticket,brand:room.brand,room:room.code,seat:selection.seat}));
        finish();
      } catch { finish(Error('無法送出區網票券')); }
    };
    const onError=()=>finish(denied());
    const onClose=onError;
    const timeout=setTimeout(onError,5000);
    socket.addEventListener('open',onOpen);socket.addEventListener('error',onError);socket.addEventListener('close',onClose);
  });
}
