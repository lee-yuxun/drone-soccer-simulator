const key = 'drone-soccer:bound-device:v1';
export function normalizeDevice(value) {
  const serial = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(serial) ? serial : '';
}
export function mountDevice(doc, storage) {
  const form = doc.getElementById('device-form');
  if (!form) return;
  const input = doc.getElementById('device-serial');
  const state = doc.getElementById('device-status');
  const badge = doc.getElementById('device-button');
  let serial = '';
  try { serial = normalizeDevice(storage().getItem(key)); } catch {}
  function render(message) {
    input.value = serial;
    if (badge) badge.textContent = serial ? '設備已綁定' : '綁定設備';
    state.textContent = message;
  }
  render(serial ? '已綁定：' + serial : '目前未綁定設備。');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const next = normalizeDevice(input.value);
    if (!next) { state.textContent = '請輸入 1–64 位英數、點、底線或連字號，並以英數開頭。'; return; }
    try {
      storage().setItem(key, next);
      serial = next;
      render('已綁定：' + serial);
    } catch { state.textContent = '瀏覽器未允許儲存，無法繫結。'; }
  });
  doc.getElementById('device-clear').addEventListener('click', () => {
    try {
      storage().removeItem(key);
      serial = '';
      render('已解除本瀏覽器的設備綁定。');
    } catch { state.textContent = '無法更新瀏覽器儲存，沒有解除綁定。'; }
  });
}
