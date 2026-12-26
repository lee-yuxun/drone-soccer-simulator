// Isolated commercial-account candidate; no NAS or payment-provider access.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const BRANDS = ['league','creator'];
const PLANS = ['learning','player'];
const SESSION_MS = 30 * 60 * 1000;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = 'dss_operator';
const idPattern = /^[a-f0-9]{64}$/;
const operatorPattern = /^[A-Za-z0-9_-]{3,48}$/;
const requestPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const orderPattern = /^(?:KLG|S3D)-[0-9]{8}-[0-9]{4,8}$/;
const digest = value => createHash('sha256').update(value).digest();
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(digest(a),digest(b));
const blank = () => ({orders:{}, requests:{}, sequence:{}, audit:[]});
const key = (id,brand) => id+':'+brand;
function readCookie(req) {
  const matches=(req.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(SESSION_COOKIE+'='));
  if(matches.length!==1)return null;
  const val=matches[0].slice(SESSION_COOKIE.length+1);
  return idPattern.test(val)?val:null;
}
function cookie(value,age,secure){
  return SESSION_COOKIE+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(secure?'; Secure':'');
}
function json(res,status,body,headers={}){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',...headers});
  res.end(JSON.stringify(body));
}
async function body(req){
  if((req.headers['content-type']??'').split(';')[0].trim()!=='application/json')throw Error('JSON required');
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>8192)throw Error('body too long');chunks.push(chunk);}
  const v=JSON.parse(Buffer.concat(chunks));
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('object required');
  return v;
}
function text(value,max,required=false){
  return typeof value==='string'&&value.length<=max&&(!required||value.trim().length>0)&&!/[\u0000-\u001f\u007f]/.test(value);
}
function dateCode(time){
  const p=new Intl.DateTimeFormat('en',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(new Date(time));
  return ['year','month','day'].map(k=>p.find(v=>v.type===k).value).join('');
}
export function parseOperators(raw, {loopbackQA=false, fallbackTokens}={}){
  let entries;
  if(raw!==undefined&&raw!==null&&raw!=='')entries=typeof raw==='string'?JSON.parse(raw):raw;
  else if(loopbackQA&&fallbackTokens)entries=BRANDS.map(brand=>({brand,id:brand+'-qa',secret:fallbackTokens[brand]}));
  else throw Error('SIM_CLOUD_OPERATORS_JSON is required for the operator workbench');
  if(!Array.isArray(entries)||!entries.length||entries.length>100)throw Error('Invalid operator configuration');
  const ids=new Set(),secrets=new Set();
  for(const entry of entries){
    if(!entry||!BRANDS.includes(entry.brand)||typeof entry.id!=='string'||!operatorPattern.test(entry.id)||
       typeof entry.secret!=='string'||entry.secret.length<32||entry.secret.length>512)throw Error('Invalid named operator configuration');
    const label=entry.brand+':'+entry.id,hash=digest(entry.secret).toString('hex');
    if(ids.has(label)||secrets.has(hash))throw Error('Operator names per brand and secrets must be distinct');
    ids.add(label);secrets.add(hash);
  }
  if(BRANDS.some(brand=>!entries.some(e=>e.brand===brand)))throw Error('Each brand needs a named operator');
  return entries.map(({brand,id,secret})=>({brand,id,hash:digest(secret).toString('hex')}));
}

export function createOperatorWorkflow({origin,secure,operators,now=Date.now,getState,update}){
  const sessions=new Map(), attempts=new Map();
  const store=()=>getState().commerce??blank();
  const actorOf=({brand,id})=>({brand,operatorId:id});
  const session=req=>{
    const s=sessions.get(readCookie(req));
    return s&&s.expires>now()?s:null;
  };
  function prune(){
    for(const [key,s] of sessions)if(s.expires<=now())sessions.delete(key);
    for(const [key,a] of attempts)if(a.expires<=now())attempts.delete(key);
  }
  function blocked(req,failed=false){
    prune();
    const ip=req.socket.remoteAddress??'?'; // never trust arbitrary forwarded headers
    const global=attempts.get('global')??{count:0,expires:now()+60000};
    if(global.count>=120)return true;
    if(attempts.size>=2000&&!attempts.has(ip))return true;
    const per=attempts.get(ip)??{count:0,expires:now()+60000};
    if(per.count>=10)return true;
    if(failed){global.count++;per.count++;attempts.set('global',global);attempts.set(ip,per);}
    return false;
  }
  function change(fn){
    update(next=>{next.commerce??=blank();fn(next,next.commerce);});
  }
  function audit(commerce,actor,type,orderId,details={}){
    commerce.audit.push({id:randomBytes(12).toString('hex'),at:now(),...actorOf(actor),type,orderId,...details});
  }
  function visible(id,actor){
    if(typeof id!=='string'||!orderPattern.test(id))return null;
    const order=store().orders[id];
    return order?.brand===actor.brand?order:null;
  }
  function status(order,actor){
    const e=getState().entitlements[key(order.accountId,actor.brand)]??null;
    const school=order.schoolSeats?getState().schools?.[order.accountId]??null:null;
    return {order,school,entitlement:order.schoolSeats?null:e?{...e,active:!e.revoked&&e.expiresAt>now()}:null,
      history:store().audit.filter(a=>a.brand===actor.brand&&a.orderId===order.id)};
  }
  return { prune, async route(req,res,route){
    if(req.method==='POST'&&req.headers.origin!==origin)return json(res,403,{error:'來源不符。'});
    if(route==='/api/cloud/operator/session'&&req.method==='GET'){
      const s=session(req);return json(res,200,{operator:s?{...actorOf(s),expiresAt:s.expires}:null});
    }
    if(route==='/api/cloud/operator/login'&&req.method==='POST'){
      if(blocked(req))return json(res,429,{error:'登入嘗試過多，稍後再試。'});
      const input=await body(req);
      if(blocked(req))return json(res,429,{error:'登入嘗試過多，稍後再試。'});
      const entry=operators.find(o=>o.brand===input.brand&&o.id===input.operatorId);
      const hash=entry?.hash??'0'.repeat(64);
      const correct=typeof input.secret==='string'&&input.secret.length<=512&&equal(digest(input.secret).toString('hex'),hash);
      if(!entry||!correct){blocked(req,true);return json(res,401,{error:'營運登入驗證失敗。'});}
      if(sessions.size>=2000)return json(res,503,{error:'營運登入容量已滿。'});
      sessions.delete(readCookie(req));
      const token=randomBytes(32).toString('hex'),s={brand:entry.brand,id:entry.id,expires:now()+SESSION_MS};
      change((next,c)=>audit(c,s,'operator-login',null));
      sessions.set(token,s);
      return json(res,200,{operator:{...actorOf(s),expiresAt:s.expires}},
        {'Set-Cookie':cookie(token,SESSION_MS/1000,secure)});
    }
    const actor=session(req);
    if(!actor)return json(res,401,{error:'請先登入營運工作台。'});
    if(route==='/api/cloud/operator/logout'&&req.method==='POST'){
      sessions.delete(readCookie(req));return json(res,200,{ok:true},{'Set-Cookie':cookie('',0,secure)});
    }
    if(route==='/api/cloud/operator/orders'&&req.method==='GET'){
      const parameters=new URL(req.url??route,origin).searchParams;
      const rows=Object.values(store().orders).filter(o=>o.brand===actor.brand)
        .sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id));
      const cursor=parameters.get('cursor');
      const start=cursor?rows.findIndex(o=>o.id===cursor)+1:0;
      if(cursor&&!start)return json(res,400,{error:'查詢游標無效。'});
      const page=rows.slice(start,start+50);
      return json(res,200,{brand:actor.brand,orders:page,nextCursor:rows.length>start+page.length?page.at(-1).id:null});
    }
    if(req.method!=='POST')return json(res,404,{error:'功能不存在。'});
    const input=await body(req);
    // Brand is derived from authenticated operator, never from the payload.
    if(input.brand!==undefined&&input.brand!==actor.brand)return json(res,403,{error:'無此品牌營運權限。'});
    if(route==='/api/cloud/operator/account/status'){
      const id=input.accountId;
      if(typeof id!=='string'||!idPattern.test(id)||!getState().accounts[id])return json(res,404,{error:'找不到會員。'});
      const e=getState().entitlements[key(id,actor.brand)]??null;
      return json(res,200,{account:{id},brand:actor.brand,entitlement:e?{...e,active:!e.revoked&&e.expiresAt>now()}:null,
        orders:Object.values(store().orders).filter(o=>o.brand===actor.brand&&o.accountId===id)
          .sort((a,b)=>b.createdAt-a.createdAt).slice(0,50)});
    }
    if(route==='/api/cloud/operator/order/create'){
      const {accountId,plan,amountNTD,note='',requestId,schoolSeats=null}=input;
      const isSchool=schoolSeats!==null;
      if(isSchool&&(actor.brand!=='creator'||plan!=='player'||!Number.isInteger(schoolSeats)||schoolSeats<1||schoolSeats>100))return json(res,400,{error:'學校全功能版限三緯列印，設備數須為1–100。'});
      if(typeof accountId!=='string'||!idPattern.test(accountId)||!getState().accounts[accountId])return json(res,404,{error:'找不到會員。'});
      if(!PLANS.includes(plan)||!Number.isSafeInteger(amountNTD)||amountNTD<1||amountNTD>1_000_000||
         !text(note,200)||typeof requestId!=='string'||!requestPattern.test(requestId))return json(res,400,{error:'請核對方案、金額及訂單資料。'});
      const requestKey=actor.brand+':'+requestId.toLowerCase();
      const previous=store().requests[requestKey];
      if(previous){
        const order=visible(previous,actor);
        if(!order||order.accountId!==accountId||order.plan!==plan||order.amountNTD!==amountNTD||order.note!==note.trim()||(order.schoolSeats??null)!==schoolSeats)
          return json(res,409,{error:'此請求已存在不同資料，請重新建立。'});
        return json(res,200,{...status(order,actor),idempotent:true});
      }
      const existing=getState().entitlements[key(accountId,actor.brand)];
      if(!isSchool&&existing&&!existing.revoked&&existing.expiresAt>now()&&existing.plan!==plan)
        return json(res,409,{error:'現有有效方案不同，請先確認正式轉方案政策再收款。'});
      if(isSchool&&Object.values(getState().schoolSeats??{}).filter(x=>x.ownerId===accountId&&!x.revoked).length>schoolSeats)return json(res,409,{error:'請先減少有效設備數，再建立續約訂單。'});
      const open=Object.values(store().orders).find(o=>o.brand===actor.brand&&o.accountId===accountId&&Boolean(o.schoolSeats)===isSchool&&['pending','paid'].includes(o.state));
      if(open)return json(res,409,{error:'此會員已有待收款或待開通訂單。',orderId:open.id});
      const prefix=actor.brand==='league'?'KLG':'S3D',day=dateCode(now()),counterKey=actor.brand+':'+day;
      let orderId;
      change((next,c)=>{
        let counter=c.sequence[counterKey]??0;
        do {counter++;orderId=prefix+'-'+day+'-'+String(counter).padStart(4,'0');}
        while(c.orders[orderId]||next.orders[actor.brand+':'+orderId]);
        c.sequence[counterKey]=counter;
        c.orders[orderId]={id:orderId,brand:actor.brand,accountId,plan,amountNTD,note:note.trim(),state:'pending',
          createdAt:now(),createdBy:actor.id,receipt:null,activatedAt:null,...(isSchool?{schoolSeats}: {})};
        c.requests[requestKey]=orderId;
        audit(c,actor,'order-created',orderId,{accountId,plan,amountNTD,...(isSchool?{schoolSeats}:{})});
      });
      return json(res,201,status(visible(orderId,actor),actor));
    }
    if(route==='/api/cloud/operator/school/revoke'){
      const {accountId,confirmed,reason}=input;
      if(actor.brand!=='creator')return json(res,403,{error:'無此品牌營運權限。'});
      if(typeof accountId!=='string'||!idPattern.test(accountId)||confirmed!==true||!text(reason,200,true))
        return json(res,400,{error:'須確認撤銷學校方案並填寫原因。'});
      const school=getState().schools?.[accountId];
      if(!school)return json(res,404,{error:'找不到學校授權。'});
      if(school.revoked)return json(res,200,{ok:true,idempotent:true});
      change((next,c)=>{
        next.schools[accountId].revoked=true;
        for(const seat of Object.values(next.schoolSeats??{}))if(seat.ownerId===accountId&&!seat.revoked){seat.revoked=true;seat.generation++;}
        audit(c,actor,'school-revoked',school.orderId,{accountId,reason:reason.trim()});
      });
      return json(res,200,{ok:true});
    }
    if(route==='/api/cloud/operator/entitlement/revoke'){
      const {accountId,confirmed,reason}=input;
      if(typeof accountId!=='string'||!idPattern.test(accountId)||confirmed!==true||!text(reason,200,true))
        return json(res,400,{error:'需確認撤銷並填寫原因。'});
      const k=key(accountId,actor.brand),e=getState().entitlements[k];
      if(!e)return json(res,404,{error:'找不到此品牌授權。'});
      if(e.revoked)return json(res,200,{ok:true,idempotent:true});
      change((next,c)=>{next.entitlements[k].revoked=true;next.entitlements[k].revokedAt=now();
        audit(c,actor,'entitlement-revoked',e.orderId??null,{accountId,reason:reason.trim()});});
      return json(res,200,{ok:true});
    }
    const order=visible(input.orderId,actor);
    if(!order)return json(res,404,{error:'找不到此品牌訂單。'});
    if(route==='/api/cloud/operator/order/status')return json(res,200,status(order,actor));
    if(route==='/api/cloud/operator/order/confirm'){
      const {receivedNTD,receiptReference,confirmed}=input;
      if(confirmed!==true||receivedNTD!==order.amountNTD||!text(receiptReference,80,true))
        return json(res,400,{error:'需人工確認收款、核對金額並填入交易參考。'});
      if(['paid','activated'].includes(order.state)){
        if(order.receipt?.receivedNTD===receivedNTD&&order.receipt.reference===receiptReference.trim())
          return json(res,200,{...status(order,actor),idempotent:true});
        return json(res,409,{error:'已核款，不可覆寫原收款資料。'});
      }
      if(order.state!=='pending')return json(res,409,{error:'訂單已取消或不是待收款。'});
      change((next,c)=>{
        const target=c.orders[order.id];target.state='paid';
        target.receipt={receivedNTD,reference:receiptReference.trim(),confirmedAt:now(),confirmedBy:actor.id};
        audit(c,actor,'payment-confirmed',order.id,{accountId:order.accountId,receivedNTD});
      });
      return json(res,200,status(visible(order.id,actor),actor));
    }
    if(route==='/api/cloud/operator/order/activate'){
      if(input.confirmed!==true)return json(res,400,{error:'需要營運人員確認開通。'});
      if(order.state==='activated')return json(res,200,{...status(order,actor),idempotent:true});
      if(order.state!=='paid'||order.receipt?.receivedNTD!==order.amountNTD)
        return json(res,409,{error:'未完成收款確認，不可開通。'});
      if(order.schoolSeats){
        const previous=getState().schools?.[order.accountId];
        if(Object.values(getState().schoolSeats??{}).filter(x=>x.ownerId===order.accountId&&!x.revoked).length>order.schoolSeats)
          return json(res,409,{error:'有效設備數已超過新購席位，請先整理。'});
        const expiresAt=Math.max(now(),previous?.revoked?0:previous?.expiresAt??0)+YEAR_MS;
        change((next,c)=>{
          next.schools??={};next.schoolSeats??={};
          next.schools[order.accountId]={ownerId:order.accountId,seatLimit:order.schoolSeats,expiresAt,orderId:order.id,revoked:false};
          const target=c.orders[order.id];target.state='activated';target.activatedAt=now();target.activatedBy=actor.id;target.expiresAt=expiresAt;
          audit(c,actor,'school-activated',order.id,{accountId:order.accountId,schoolSeats:order.schoolSeats,expiresAt});
        });
        return json(res,200,status(visible(order.id,actor),actor));
      }
      const k=key(order.accountId,actor.brand),existing=getState().entitlements[k];
      if(existing&&!existing.revoked&&existing.expiresAt>now()&&existing.plan!==order.plan)
        return json(res,409,{error:'現有有效方案不同，請先確認正式轉方案政策。'});
      const expiresAt=Math.max(now(),existing?.revoked?0:existing?.expiresAt??0)+YEAR_MS;
      change((next,c)=>{
        const grant={accountId:order.accountId,brand:actor.brand,plan:order.plan,orderId:order.id,expiresAt};
        next.entitlements[k]={...grant,revoked:false};
        next.orders[actor.brand+':'+order.id]=grant;
        const target=c.orders[order.id];target.state='activated';target.activatedAt=now();target.activatedBy=actor.id;target.expiresAt=expiresAt;
        audit(c,actor,'entitlement-activated',order.id,{accountId:order.accountId,plan:order.plan,expiresAt});
      });
      return json(res,200,status(visible(order.id,actor),actor));
    }
    if(route==='/api/cloud/operator/order/cancel'){
      if(input.confirmed!==true||!text(input.reason,200,true))return json(res,400,{error:'取消需要確認及原因。'});
      if(order.state==='cancelled')return json(res,200,{...status(order,actor),idempotent:true});
      // Received money and active licenses require a separate manual refund workflow. Never auto-refund.
      if(order.state!=='pending')return json(res,409,{error:'已收款或開通，不能直接取消。'});
      change((next,c)=>{c.orders[order.id].state='cancelled';c.orders[order.id].cancelledAt=now();
        audit(c,actor,'order-cancelled',order.id,{accountId:order.accountId,reason:input.reason.trim()});});
      return json(res,200,status(visible(order.id,actor),actor));
    }
    return json(res,404,{error:'功能不存在。'});
  }};
}
