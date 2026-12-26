import { createLocale } from './locale.js';
import {mountSchoolUI} from './school-ui.js';
const $ = id => document.getElementById(id);
let localeStorage;try{localeStorage=globalThis.localStorage;}catch{}
const locale=createLocale({storage:localeStorage});
locale.mountInterface(document.querySelector('header'));
const leaseKey = 'drone-soccer:cloud-play';
const notice = text => { locale.setText($('notice'),text); };
let session = null, pendingEdition = null, busy = false;
const inviteParams=new URL(location.href).searchParams;
const rawRoom=inviteParams.get('room');
const invitedRoom=/^(?:[A-F0-9]{4}|[A-F0-9]{16})$/i.test(rawRoom||'')?rawRoom.toUpperCase():null;
const invitedBrand=['league','creator'].includes(inviteParams.get('edition'))?inviteParams.get('edition'):null;
if(invitedRoom&&invitedBrand){
  $('invite-notice').hidden=false;
  locale.setText($('invite-notice'),'收到 '+(invitedBrand==='league'?'K LEAGUE':'三緯列印')+' 房間邀請。登入已開通的對應品牌後即可進入房間。');
}
async function api(path, payload) {
  const res = await fetch('/api/cloud/' + path, {method: payload === undefined ? 'GET' : 'POST',
    headers: payload === undefined ? {} : {'Content-Type':'application/json'}, credentials:'same-origin',
    cache:'no-store', body: payload === undefined ? undefined : JSON.stringify(payload), signal:AbortSignal.timeout(10000)});
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || '連線失敗'),{status:res.status});
  return data;
}
const eligible = (entitlements, edition) => entitlements.find(e => e.brand === edition && Number(e.expiresAt) > Date.now());
function render() {
  const ready = Boolean(session?.account);
  const device=session?.account?.device===true;
  locale.setText($('account-heading'),ready ? device?'已登入學校設備':'已登入會員' : '登入會員');
  locale.setText($('account-status'),ready ? device?'學校設備：'+(session.account.name||'設備帳號'):'請選擇已開通的版本。' : '登入後才可查看自己的使用權限。');
  $('logout').hidden = !ready;
  $('buyer-orders').hidden = !ready||device;
  $('account-reference').hidden = !ready||device;
  $('account-id').value = session?.account?.id || '';
  $('google-signin').hidden = ready;
  for (const card of document.querySelectorAll('[data-edition]')) {
    card.hidden=device&&card.dataset.edition!=='creator';
    const e = eligible(session?.entitlements || [], card.dataset.edition);
    locale.setText(card.querySelector('.entitlement'), e ? (e.plan === 'player' ? '玩家版' : e.plan === 'trial' ? '試玩版' : '學習版') + ' · 到期 ' + new Date(e.expiresAt).toLocaleDateString('zh-TW') :
      ready ? '未開通付費方案，可申請一次 15 分鐘試玩' : '登入後查看權限');
    const play = card.querySelector('[data-play]');
    const trialAvailable = Array.isArray(session?.trialAvailable) ?
      session.trialAvailable.includes(card.dataset.edition) : true;
    if(ready && !e && !trialAvailable)locale.setText(card.querySelector('.entitlement'),'目前沒有有效授權，請聯絡營運窗口開通或續約。');
    const inviteMatches=invitedRoom&&invitedBrand===card.dataset.edition;
    card.classList.toggle('invited',Boolean(inviteMatches));
    locale.setText(play,e ? inviteMatches&&e.plan==='player'?'加入受邀房間':'開始遊玩' : trialAvailable ? '開始 15 分鐘試玩' : '尚未開通');
    play.disabled = !ready || busy || (!e && !trialAvailable);
  }
}
function readLease(){try{return JSON.parse(sessionStorage.getItem(leaseKey))}catch{return null}}
async function launch(edition, takeOver = false) {
  if (busy) return;
  busy = true; render(); notice('');
  try {
    const prior = readLease();
    if (prior?.lease && prior.brand === edition && !takeOver) {
      // Reuse this tab's still-live lease, not a second concurrent play session.
      try { await api('play/heartbeat',{lease:prior.lease}); location.assign(gameUrl(edition)); return; }
      catch { sessionStorage.removeItem(leaseKey); }
    }
    const result = await api('play/start',{brand:edition,takeOver});
    sessionStorage.setItem(leaseKey,JSON.stringify({lease:result.lease,brand:result.brand,features:result.features,expiresAt:result.expiresAt}));
    location.assign(gameUrl(edition));
  } catch (err) {
    if(err.status === 409 && !takeOver){pendingEdition=edition;$('takeover').showModal();}
    else notice(err.status ? '無法開始：'+err.message : '連線或儲存失敗，請重新登入。');
  } finally {busy=false;render();}
}
function gameUrl(edition){
  const u=new URL('/index.html',location.origin);u.searchParams.set('edition',edition);
  if(invitedRoom&&(!invitedBrand||invitedBrand===edition))u.searchParams.set('room',invitedRoom);
  return u.href;
}
async function loadGoogle() {
  if (!session?.googleClientId || session.account) return;
  try {
    const {nonce} = await api('nonce',{});
    await new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onload=resolve;s.onerror=reject;document.head.append(s);
    });
    window.google.accounts.id.initialize({client_id:session.googleClientId,nonce,callback:async ({credential})=>{
      try {await api('login',{credential}); await refresh();notice('');}
      catch {notice('登入驗證失敗。請重新整理並再試一次。');}
    }});
    window.google.accounts.id.renderButton($('google-signin'),{theme:'outline',size:'large',text:'signin_with'});
  } catch {notice('Google 登入目前無法使用，請稍後重試。');}
}
const states={pending:'待付款確認',unpaid:'待付款確認',created:'待付款確認',paid:'已確認收款，待開通',confirmed:'已確認收款，待開通',active:'已開通',activated:'已開通',cancelled:'已取消',revoked:'已撤銷'};
const brands={league:'K LEAGUE',creator:'三緯列印'};
const formatDate=value=>Number(value)>0?new Date(Number(value)).toLocaleString('zh-TW'):'—';
function orderLine(label,value) {
  const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
  locale.setText(dt,label);locale.setText(dd,String(value));row.append(dt,dd);return row;
}
let readingOrders=false, nextOrderCursor=null;
async function loadOrders(cursor=null) {
  if(!session?.account||session.account.device||readingOrders)return;
  readingOrders=true;
  $('refresh-orders').disabled=true;
  try{
    const result=await api('orders'+(cursor?'?cursor='+encodeURIComponent(cursor):''));
    const orders=Array.isArray(result?.orders)?result.orders:[];
    const cards=orders.map(o=>{
      const card=document.createElement('article'),title=document.createElement('h3'),details=document.createElement('dl');
      card.className='order-card';title.textContent=(brands[o.brand]||'未識別品牌')+' · '+o.orderId;
      details.append(orderLine('方案',o.schoolSeats?'學校多設備方案':o.plan==='player'?'玩家版':'學習版'),
        orderLine('應付金額',Number.isSafeInteger(o.amountNTD)&&o.amountNTD>=0?'NT$ '+o.amountNTD.toLocaleString('zh-TW'):'—'),
        orderLine('訂單狀態',states[o.status]||'待營運確認'),orderLine('建立日期',formatDate(o.createdAt)),
        orderLine('到期日',formatDate(o.expiresAt)));
      if(Number.isInteger(o.schoolSeats))details.append(orderLine('設備席位',o.schoolSeats));
      const copy=document.createElement('button');copy.type='button';locale.setText(copy,'複製訂單編號');
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(String(o.orderId));notice('訂單編號已複製。');}catch{notice('請選取並複製訂單編號：'+o.orderId);}};
      card.append(title,details,copy);return card;
    });
    if(cursor)$('buyer-order-list').append(...cards);else $('buyer-order-list').replaceChildren(...cards);
    nextOrderCursor=result.nextCursor||null;$('more-orders').hidden=!nextOrderCursor;
    const displayed=$('buyer-order-list').childElementCount;
    locale.setText($('buyer-orders-status'),displayed?'目前顯示 '+displayed+' 筆訂單。':'目前沒有訂單。請先複製會員編號並聯絡營運窗口。');
  }catch{if(!cursor)$('buyer-order-list').replaceChildren();locale.setText($('buyer-orders-status'),'無法取得訂單，請稍後重新整理。');}
  finally{readingOrders=false;$('refresh-orders').disabled=false;}
}
let schoolUI;
async function refresh(){session=await api('session');render();if(session.account&&!session.account.device)await loadOrders();else $('buyer-order-list').replaceChildren();await schoolUI?.load();}
schoolUI=mountSchoolUI({api,locale,getSession:()=>session,refresh,notice,clearLease:()=>sessionStorage.removeItem(leaseKey)});

$('more-orders').onclick=()=>{if(nextOrderCursor)loadOrders(nextOrderCursor);};
$('refresh-orders').onclick=async()=>{try{await refresh();}catch{locale.setText($('buyer-orders-status'),'無法更新狀態，請重新登入。');}};
document.querySelectorAll('[data-play]').forEach(button=>button.addEventListener('click',()=>launch(button.dataset.play)));
$('cancel-takeover').onclick=()=>{pendingEdition=null;$('takeover').close();};
$('confirm-takeover').onclick=()=>{const brand=pendingEdition;pendingEdition=null;$('takeover').close();if(brand)launch(brand,true);};
$('copy-account').onclick=async()=>{const input=$('account-id');try{await navigator.clipboard.writeText(input.value);notice('會員編號已複製，可提供給所選的營運窗口。');}catch{input.focus();input.select();notice('請自行複製選取的會員編號。');}};
$('logout').onclick=async()=>{try{await api('logout',{});sessionStorage.removeItem(leaseKey);location.reload();}catch{notice('登出未完成，請重試。');}};
try{await refresh();await loadGoogle();if(!session?.account&&!session?.googleClientId)notice('此測試入口尚未設定 Google 登入。');}
catch {notice('帳號服務尚未連線，現在不提供開通或收款。');locale.setText($('account-status'),'無法連到帳號服務。');}
