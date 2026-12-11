import { readTrial, trialCountdown } from './trial-clock.js';

let store;
try {store=localStorage;} catch {}
const state=readTrial(store);
const back = new URL('./index.html',location.href);
for (const key of ['lan','room','server']) {
  const value=new URLSearchParams(location.search).get(key);
  if (value!==null) back.searchParams.set(key,value);
}
if (state.status !== 'active') {
  location.replace(back);
} else {
  const clock=document.createElement('p');
  clock.id='public-trial-clock';
  document.querySelector('.topbar').after(clock);
  const tick=()=>{
    const current=readTrial(store);
    if (current.status !== 'active') location.replace(back);
    else clock.textContent='公開試玩剩餘 '+trialCountdown(current.deadline);
  };
  tick();
  setInterval(tick,1000);
  for(const event of ['pageshow','focus','storage']) window.addEventListener(event,tick);
  document.addEventListener('visibilitychange',tick);
  await import('./app.js');
}
