const $ = id => document.getElementById(id);
const leaseKey = 'drone-soccer:cloud-play';
const notice = text => { $('notice').textContent = text; };
let session = null, pendingEdition = null, busy = false;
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
  $('account-heading').textContent = ready ? '已登入會員' : '登入會員';
  $('account-status').textContent = ready ? '請選擇已開通的版本。' : '登入後才可查看自己的使用權限。';
  $('logout').hidden = !ready;
  $('account-reference').hidden = !ready;
  $('account-id').value = session?.account?.id || '';
  $('google-signin').hidden = ready;
  for (const card of document.querySelectorAll('[data-edition]')) {
    const e = eligible(session?.entitlements || [], card.dataset.edition);
    card.querySelector('.entitlement').textContent = e ? (e.plan === 'player' ? '玩家版' : e.plan === 'trial' ? '試玩版' : '學習版') + ' · 到期 ' + new Date(e.expiresAt).toLocaleDateString('zh-TW') :
      ready ? '未開通付費方案，可申請一次 15 分鐘試玩' : '登入後查看權限';
    const play = card.querySelector('[data-play]');
    play.textContent = e ? '開始遊玩' : '開始 15 分鐘試玩';
    play.disabled = !ready || busy;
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
  const code=new URL(location.href).searchParams.get('room');
  if(/^(?:[A-F0-9]{4}|[A-F0-9]{16})$/i.test(code||''))u.searchParams.set('room',code);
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
async function refresh(){session=await api('session');render();}
document.querySelectorAll('[data-play]').forEach(button=>button.addEventListener('click',()=>launch(button.dataset.play)));
$('cancel-takeover').onclick=()=>{pendingEdition=null;$('takeover').close();};
$('confirm-takeover').onclick=()=>{const brand=pendingEdition;pendingEdition=null;$('takeover').close();if(brand)launch(brand,true);};
$('copy-account').onclick=async()=>{const input=$('account-id');try{await navigator.clipboard.writeText(input.value);notice('會員編號已複製，可提供給所選的營運窗口。');}catch{input.focus();input.select();notice('請自行複製選取的會員編號。');}};
$('logout').onclick=async()=>{try{await api('logout',{});sessionStorage.removeItem(leaseKey);location.reload();}catch{notice('登出未完成，請重試。');}};
try{await refresh();await loadGoogle();if(!session?.account&&!session?.googleClientId)notice('此測試入口尚未設定 Google 登入。');}
catch {notice('帳號服務尚未連線，現在不提供開通或收款。');$('account-status').textContent='無法連到帳號服務。';}
