const $=id=>document.getElementById(id);
const notify=text=>{$('operator-status').textContent=text;};
const names={pending:'待收款',paid:'已收款・待開通',activated:'已開通',cancelled:'已取消'};
const modes={learning:'學習版',player:'玩家版'};
const brands={league:'K 聯盟',creator:'三緯列印'};
const fmt=x=>x?new Date(x).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'尚未完成';
const data=form=>Object.fromEntries(new FormData(form));
let operator=null,selected=null,nextCursor=null,createRequestId=null,busy=false;
function updateSchoolOrder(){
  const form=$('create-form'),school=operator?.brand==='creator';
  $('school-order-options').hidden=!school;
  if(!school)form.elements.schoolPurchase.checked=false;
  const enabled=school&&form.elements.schoolPurchase.checked;
  $('school-seat-count-wrap').hidden=!enabled;
  form.elements.schoolSeats.disabled=!enabled;
  form.elements.schoolSeats.required=enabled;
  if(enabled)form.elements.plan.value='player';
  form.elements.plan.disabled=enabled;
}
$('create-form').elements.schoolPurchase.onchange=()=>{createRequestId=null;updateSchoolOrder();};

async function api(path,payload){
  const res=await fetch('/api/cloud/operator/'+path,{method:payload===undefined?'GET':'POST',
    credentials:'same-origin',cache:'no-store',headers:payload===undefined?{}:{'Content-Type':'application/json'},
    body:payload===undefined?undefined:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
  const result=await res.json();
  if(!res.ok)throw Object.assign(new Error(result.error||'操作未完成。'),{status:res.status,orderId:result.orderId});
  return result;
}
function renderSession(){
  $('login-section').hidden=!!operator;$('workspace').hidden=!operator;
  $('brand-tag').textContent=operator?brands[operator.brand]:'隔離候選版';
  $('operator-id').textContent=operator?operator.operatorId:'';updateSchoolOrder();
  if(!operator){
    selected=null;nextCursor=null;createRequestId=null;$('detail').hidden=true;
    $('orders').replaceChildren();$('history').replaceChildren();$('order-info').replaceChildren();
    for(const id of ['create-form','lookup-form','confirm-form','activate-form','cancel-form','revoke-form','school-revoke-form'])$(id).reset();
  }
}
async function run(fn){
  if(busy)return;busy=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);
  try{await fn();}
  catch(err){
    if(err.status===401){operator=null;renderSession();}
    notify(err.message||'操作未完成，請重試。');
    if(err.orderId&&operator)try{await showOrder(err.orderId);}catch{}
  }finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);}
}
function item(order){
  const li=document.createElement('li'),button=document.createElement('button');
  button.type='button';button.textContent=order.id+' ｜ '+names[order.state]+(order.schoolSeats?' ｜ 學校 '+order.schoolSeats+' 席':'')+' ｜ NT$ '+order.amountNTD.toLocaleString('zh-TW');
  button.onclick=()=>run(()=>showOrder(order.id));li.append(button);return li;
}
async function list(append=false){
  const r=await api('orders'+(append&&nextCursor?'?cursor='+encodeURIComponent(nextCursor):''));
  if(!append)$('orders').replaceChildren();
  $('orders').append(...r.orders.map(item));nextCursor=r.nextCursor;$('more').hidden=!nextCursor;
  if(!$('orders').children.length){const li=document.createElement('li');li.textContent='目前沒有此品牌訂單。';$('orders').append(li);}
}
function show(result){
  const o=result.order;selected=o;$('detail').hidden=false;$('order-id').textContent=o.id;
  $('lookup-form').elements.orderId.value=o.id;
  const info=$('order-info');info.replaceChildren();
  const row=(title,value)=>{let dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=title;dd.textContent=value;info.append(dt,dd);};
  row('會員',o.accountId);row('方案',o.schoolSeats?'學校多設備採購':modes[o.plan]);if(o.schoolSeats)row('採購席位總數',String(o.schoolSeats));row('應收','NT$ '+o.amountNTD.toLocaleString('zh-TW'));row('狀態',names[o.state]);
  row('建立',fmt(o.createdAt));row('備註',o.note||'無');row('收款',fmt(o.receipt?.confirmedAt));row('開通',fmt(o.activatedAt));
  row('授權到期',fmt(o.expiresAt));if(result.entitlement)row('目前權益',result.entitlement.active?'有效':'已失效或撤銷');if(result.school){row('目前學校方案',result.school.revoked||result.school.expiresAt<=Date.now()?'已失效或撤銷':'有效');row('目前席位上限',String(result.school.seatLimit));row('學校到期日',fmt(result.school.expiresAt));}
  for(const id of ['confirm-form','activate-form','cancel-form','revoke-form','school-revoke-form'])$(id).reset();
  $('confirm-form').hidden=o.state!=='pending';$('confirm-form').elements.receivedNTD.value=o.amountNTD;
  $('activate-form').hidden=o.state!=='paid';$('cancel-form').hidden=o.state!=='pending';
  $('revoke-form').hidden=Boolean(o.schoolSeats)||!result.entitlement?.active;
  $('school-revoke-form').hidden=!o.schoolSeats||!result.school||Boolean(result.school.revoked);
  const h=$('history');h.replaceChildren();
  const labels={'order-created':'建立訂單','payment-confirmed':'人工確認收款','entitlement-activated':'開通授權','order-cancelled':'取消訂單','entitlement-revoked':'撤銷授權','school-activated':'開通學校授權','school-revoked':'撤銷學校授權'};
  for(const a of result.history??[]){const li=document.createElement('li');li.textContent=fmt(a.at)+' ｜ '+(labels[a.type]||a.type)+' ｜ '+a.operatorId+(a.reason?' ｜ '+a.reason:'');h.append(li);}
}
async function showOrder(id){const r=await api('order/status',{orderId:id});show(r);}
$('login-form').onsubmit=e=>{e.preventDefault();const form=e.currentTarget;run(async()=>{
  try{const r=await api('login',data(form));operator=r.operator;renderSession();await list();notify('已登入品牌營運工作台。');}
  finally{form.elements.secret.value='';}
});};
$('logout').onclick=()=>run(async()=>{await api('logout',{});operator=null;renderSession();notify('已登出。');});
$('create-form').addEventListener('input',()=>{createRequestId=null;});
$('create-form').onsubmit=e=>{e.preventDefault();const form=e.currentTarget;run(async()=>{
  if(!createRequestId)createRequestId=crypto.randomUUID();
  const fields=data(form),school=Boolean(form.elements.schoolPurchase.checked&&operator?.brand==='creator');
  const payload={accountId:fields.accountId,plan:school?'player':fields.plan,amountNTD:Number(fields.amountNTD),note:fields.note||'',requestId:createRequestId,...(school?{schoolSeats:Number(fields.schoolSeats)}:{})};
  const result=await api('order/create',payload);
  createRequestId=null;form.reset();updateSchoolOrder();show(result);await list();notify('已建立 '+result.order.id+'，尚未確認收款。');
});};
$('lookup-form').onsubmit=e=>{e.preventDefault();const id=e.currentTarget.elements.orderId.value.trim().toUpperCase();run(()=>showOrder(id));};
$('refresh').onclick=()=>run(()=>list());$('more').onclick=()=>run(()=>list(true));
$('copy-order').onclick=()=>run(async()=>{if(!selected)return;await navigator.clipboard.writeText(selected.id);notify('已複製 '+selected.id);});
function submit(id,op,transform){
  $(id).onsubmit=e=>{e.preventDefault();const fields=data(e.currentTarget);
    if(!fields.confirmed||!selected)return;run(async()=>{
      const result=await api(op,{orderId:selected.id,confirmed:true,...transform(fields)});
      if(result.order)show(result);else await showOrder(selected.id);await list();
      notify(result.idempotent?'此動作先前已完成，未重複執行。':'操作完成。');
    });
  };
}
submit('confirm-form','order/confirm',v=>({receivedNTD:Number(v.receivedNTD),receiptReference:v.receiptReference}));
submit('activate-form','order/activate',()=>({}));
submit('cancel-form','order/cancel',v=>({reason:v.reason}));
submit('revoke-form','entitlement/revoke',v=>({accountId:selected.accountId,reason:v.reason}));
submit('school-revoke-form','school/revoke',v=>({accountId:selected.accountId,reason:v.reason}));
try{const result=await api('session');operator=result.operator;renderSession();if(operator)await list();}
catch{operator=null;renderSession();notify('營運服務未連線。');}
