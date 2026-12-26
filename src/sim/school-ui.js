import {brandStorageKey,normalizeClassroom,createClass,createLearner,selectClass} from './brand-course.js';
const $=id=>document.getElementById(id);
const active=seat=>seat && seat.revoked!==true;
export function schoolCapacity(info){
 const seats=Array.isArray(info?.seats)?info.seats:[];
 const used=seats.filter(active).length;
 const limit=Number.isInteger(info?.school?.seatLimit)?info.school.seatLimit:0;
 return {used,limit,available:Math.max(0,limit-used),active:info?.school?.active===true};
}
export function mountSchoolUI({api,locale,getSession,refresh,notice,clearLease}) {
 let info=null,busy=false;
 const rosterKey=()=>{const id=getSession()?.account?.id;const key=brandStorageKey('creator',id,'classroom');return key?'drone-soccer:'+key:null;};
 const readRoster=()=>{try{const key=rosterKey();return normalizeClassroom(key?JSON.parse(localStorage.getItem(key)):null);}catch{return normalizeClassroom(null);}};
 function writeRoster(workspace){
   const key=rosterKey();if(!info?.school?.active||!key||!workspace)return false;
   try{localStorage.setItem(key,JSON.stringify(workspace));return true;}catch{return false;}
 }
 function renderRoster(){
   const shown=Boolean(info?.school?.active)&&!getSession()?.account?.device;
   $('school-classroom').hidden=!shown;
   if(!shown){$('school-class-list').replaceChildren();return;}
   const roster=readRoster(),activeClass=roster.classes.find(x=>x.id===roster.classId);
   const picker=$('school-class-select');picker.replaceChildren(...roster.classes.map(c=>{const option=document.createElement('option');option.value=c.id;option.textContent=c.name;return option;}));picker.value=roster.classId||'';
   $('school-learner-create').querySelector('button').disabled=!activeClass;
   $('school-class-list').replaceChildren(...(activeClass?.learners??[]).map(l=>node('p',l.tag+(l.team?' · '+l.team:''))));
 }
 $('school-class-create').onsubmit=e=>{e.preventDefault();const form=e.currentTarget;if(writeRoster(createClass(readRoster(),form.elements.className.value))){form.reset();text($('school-class-status'),'已新增本機班級。');renderRoster();}else text($('school-class-status'),'班級無法儲存，請核對名稱及授權。');};
 $('school-class-select').onchange=()=>{if(writeRoster(selectClass(readRoster(),$('school-class-select').value)))renderRoster();};
 $('school-learner-create').onsubmit=e=>{e.preventDefault();const form=e.currentTarget;if(writeRoster(createLearner(readRoster(),form.elements.tag.value,form.elements.team.value))){form.reset();text($('school-class-status'),'已新增本機學員。');renderRoster();}else text($('school-class-status'),'學員無法儲存，請核對代號及授權。');};

 function text(node,value){locale.setText(node,String(value));}
 function status(value){text($('school-summary'),value);}
 function node(tag,value){const n=document.createElement(tag);text(n,value);return n;}
 function button(value,fn){const b=node('button',value);b.type='button';b.onclick=fn;return b;}
 function clearCredential(){
   $('school-credential-id').value='';$('school-credential-value').value='';
   $('school-batch-values').value='';
 }
 function showCredential(result){
   if(typeof result?.seat?.seatId!=='string'||typeof result?.credential!=='string')throw Error('未收到完整設備登入資料。');
   $('school-credential-id').value=result.seat.seatId;
   $('school-credential-value').value=result.credential;
   if(!$('school-credential').open)$('school-credential').showModal();
 }
 function showBatch(result){
   if(!Array.isArray(result?.devices)||!result.devices.length||result.devices.some(d=>typeof d?.seat?.seatId!=='string'||typeof d?.credential!=='string'))throw Error('未收到完整設備登入資料。');
   $('school-batch-values').value=result.devices.map(d=>d.seat.name+'\n'+d.seat.seatId+'\n'+d.credential).join('\n\n');
   $('school-batch-credential').showModal();
 }
 $('school-close-batch').onclick=()=>{clearCredential();$('school-batch-credential').close();};
 $('school-batch-credential').addEventListener('cancel',clearCredential);
 $('school-batch-credential').addEventListener('close',clearCredential);
 $('school-copy-batch').onclick=async()=>{
   const values=$('school-batch-values').value;if(!values)return;
   try{await navigator.clipboard.writeText(values);notice('已複製設備登入資料，請私下交付。');}
   catch{notice('無法直接複製，請手動選取欄位。');}
 };
 $('school-close-credential').onclick=()=>{clearCredential();$('school-credential').close();};
 $('school-credential').addEventListener('cancel',clearCredential);
 $('school-credential').addEventListener('close',clearCredential);
 $('school-copy-credential').onclick=async()=>{
   const id=$('school-credential-id').value,secret=$('school-credential-value').value;
   if(!id||!secret)return;
   try{await navigator.clipboard.writeText('設備帳號：'+id+'\n設備登入憑證：'+secret);notice('已複製設備登入資料，請私下交付。');}
   catch{notice('無法直接複製，請手動選取欄位。');}
 };
 function render() {
   const account=getSession()?.account;
   const device=account?.device===true;
   $('school-device-login').hidden=Boolean(account);
   $('school-owner').hidden=!account||device;
   if(!account||device){$('school-seat-batch').hidden=true;clearCredential();$('school-seats').replaceChildren();$('school-summary').textContent='';$('school-classroom').hidden=true;$('school-class-list').replaceChildren();return;}
   const school=info?.school,cap=schoolCapacity(info);renderRoster();
   $('school-seat-create').hidden=!(school&&cap.active&&cap.available>0);
   const batch=$('school-seat-batch');
   batch.hidden=$('school-seat-create').hidden;
   batch.elements.count.max=String(cap.available||1);
   batch.querySelector('button').disabled=busy;
   if(!school){status('尚未開通學校採購方案。請複製會員編號，聯絡三緯列印營運窗口確認採購數量及費用。');$('school-seats').replaceChildren();return;}
   status((cap.active?'學校方案使用中':'學校方案已到期')+' · 已配置 '+cap.used+'／'+cap.limit+' 席 · 可發放 '+cap.available+' 席 · 到期 '+new Date(school.expiresAt).toLocaleDateString('zh-TW'));
   $('school-seat-create').querySelector('button').disabled=busy;
   const rows=(Array.isArray(info.seats)?info.seats:[]).map(seat=>{
      const row=document.createElement('article');row.className='order-card school-seat-card';
      const name=document.createElement('h3'),id=node('p',seat.seatId),state=node('p',seat.revoked?'已撤銷':cap.active?'已開通':'方案到期');name.textContent=seat.name||'設備帳號';name.dataset.localeSkip='';
      id.dataset.localeSkip='';row.append(name,id,state);
      if(active(seat)){
        const actions=document.createElement('div');actions.className='actions';
        const reissue=button('重發登入憑證',()=>mutate('seat/reissue',{seatId:seat.seatId,confirmed:true},'重發會使此設備舊登入憑證及工作階段失效，確定？',true));
        const revoke=button('撤銷設備帳號',()=>mutate('seat/revoke',{seatId:seat.seatId,confirmed:true},'撤銷此設備後，會釋放一個席位並中止原設備使用，確定？',false));
        reissue.disabled=busy||!cap.active;revoke.disabled=busy;
        actions.append(reissue,revoke);row.append(actions);
      }
      return row;
   });
   $('school-seats').replaceChildren(...rows);
 }
 async function load(){
   if(!getSession()?.account||getSession().account.device){info=null;render();return;}
   try{info=await api('school');render();}
   catch{info=null;render();status('無法取得學校授權狀態，請稍後重新整理。');}
 }
 async function mutate(path,payload,confirmation,credential){
   if(busy)return;
   if(confirmation&&!window.confirm(confirmation))return;
   busy=true;render();let failure;
   try{const result=await api('school/'+path,payload);if(credential==='batch')showBatch(result);else if(credential)showCredential(result);await load();}
   catch(error){failure='操作未完成：'+error.message;}
   finally{busy=false;render();if(failure)status(failure);}
 }
 $('school-seat-create').onsubmit=async e=>{
   e.preventDefault();const field=e.currentTarget.elements.name;
   await mutate('seat/create',{name:field.value.trim()},null,true);
   if($('school-credential').open)field.value='';
 };
 $('school-seat-batch').onsubmit=async e=>{
   e.preventDefault();const f=e.currentTarget;
   const count=Number(f.elements.count.value),start=Number(f.elements.start.value);
   await mutate('seat/batch-create',{prefix:f.elements.prefix.value.trim(),count,start},null,'batch');
   if($('school-batch-credential').open){const next=start+count;f.elements.start.value=String(Math.min(99999,next));}
 };
 $('school-refresh').onclick=load;
 $('school-device-form').onsubmit=async e=>{
   e.preventDefault();if(busy)return;busy=true;
   const form=e.currentTarget,submit=form.querySelector('button');submit.disabled=true;
   try{
     await api('school/device/login',{seatId:form.elements.seatId.value.trim(),credential:form.elements.credential.value.trim()});
     clearLease();form.reset();notice('');await refresh();
   }catch{notice('設備登入失敗。請核對帳號、登入憑證或聯絡校方管理者。');}
   finally{form.elements.credential.value='';submit.disabled=false;busy=false;}
 };
 return {load,render,clearCredential};
}
