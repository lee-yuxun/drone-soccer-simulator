import { readTrial, startTrial, trialCountdown } from './trial-clock.js';

const button = document.getElementById('trial-start');
const message = document.getElementById('trial-entry-status');
let store;
try {store=localStorage;} catch {}
const next = new URL('./play.html',location.href);
const requested = new URLSearchParams(location.search);
// Preserve existing room links without accepting a redirect destination.
for (const key of ['lan','room','server']) {
  if (requested.has(key)) next.searchParams.set(key,requested.get(key));
}
const describe = state => {
  button.disabled = !['active','new'].includes(state.status);
  if (state.status === 'new') {
    button.textContent = '開始 15 分鐘試玩';
    message.textContent = '按下才開始計時。重新整理不會重算。';
  } else if (state.status === 'active') {
    button.textContent = '繼續試玩';
    message.textContent = '剩餘 ' + trialCountdown(state.deadline) + '，以首次開始時間計算。';
  } else {
    message.textContent = state.status === 'expired' ? '此瀏覽器的試玩時間已用完。' : '瀏覽器無法儲存試玩狀態，請允許此網站儲存資料後再開啟。';
  }
};
button.onclick = () => {
  const state = startTrial(store);
  if (state.status === 'active') location.assign(next);
  else describe(state);
};
describe(readTrial(store));
window.addEventListener('pageshow',()=>describe(readTrial(store)));
window.addEventListener('storage',()=>describe(readTrial(store)));
