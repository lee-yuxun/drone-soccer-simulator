const form=document.getElementById('operator-form');
const status=document.getElementById('operator-status');
const grant=document.getElementById('grant');
const lookup=document.getElementById('lookup');
const message=s=>{status.textContent=s;};
function inputs(){
  const {brand,token,accountId,orderId,plan}=Object.fromEntries(new FormData(form));
  return {brand,token,accountId,orderId,plan};
}
async function request(op,data){
  const {token,...body}=data;
  const res=await fetch('/api/cloud/admin/'+op,{method:'POST',cache:'no-store',credentials:'same-origin',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||'無法執行');
  return result;
}
function display(result){
  const plan=result.plan||result.entitlement?.plan;
  const end=result.expiresAt||result.entitlement?.expiresAt;
  return result.entitlement?.revoked ? '此授權已撤銷。' : plan&&end ? '方案：'+(plan==='player'?'玩家版':'學習版')+'；到期：'+new Date(end).toLocaleString('zh-TW'):'未有有效權益或訂單。';
}
form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(!form.reportValidity() || !form.elements.confirmed.checked)return;
  if(!window.confirm('確認核對完成，只開通此品牌與會員的一年授權？'))return;
  grant.disabled=lookup.disabled=true;
  try{const r=await request('grant',inputs());message((r.idempotent?'已發過同一訂單，不重複延長。':'已開通。')+' '+display(r));form.elements.confirmed.checked=false;}
  catch(err){message('未開通：'+err.message);}
  finally{grant.disabled=lookup.disabled=false;}
});
lookup.onclick=async()=>{
  const data=inputs();
  if(!/^[a-f0-9]{64}$/.test(data.accountId)||data.token.length<32){message('請填入有效會員編號與管理憑證。');return;}
  grant.disabled=lookup.disabled=true;
  try{const r=await request('status',data);message(display(r));}
  catch(err){message('查詢未完成：'+err.message);}
  finally{grant.disabled=lookup.disabled=false;}
};
