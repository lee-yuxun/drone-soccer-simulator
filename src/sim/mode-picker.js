const names = { quick:'快速體驗', free:'自由飛行', training:'30 級訓練', relay:'趣味賽', brush:'趣味賽', match:'對戰', lan:'連線對戰' };
export function syncModePicker(mode) {
  const current=document.getElementById('mode-current');
  if(current) current.textContent=names[mode] ?? '選擇模式';
}
export function mountModePicker() {
  const picker=document.querySelector('.mode-picker');
  const toggle=document.getElementById('mode-toggle');
  if(!picker || !toggle) return;
  const close=()=>{picker.removeAttribute('data-open');toggle.setAttribute('aria-expanded','false');};
  toggle.addEventListener('click',()=>{
    if(picker.hasAttribute('data-open')) close();
    else {picker.setAttribute('data-open','');toggle.setAttribute('aria-expanded','true');}
  });
  picker.querySelector('nav').addEventListener('click',e=>{if(e.target.closest('button')) close();});
  document.addEventListener('pointerdown',e=>{if(!picker.contains(e.target)) close();});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && picker.hasAttribute('data-open')) {close();toggle.focus();}
  });
  window.matchMedia('(max-width: 1100px)').addEventListener('change',close);
}
