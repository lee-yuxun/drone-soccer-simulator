const $ = id => document.getElementById(id);

async function call(path, payload, key) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method: payload === undefined ? 'GET' : 'POST', headers, credentials: 'same-origin',
    cache: 'no-store', signal: AbortSignal.timeout(3500), body: payload === undefined ? undefined : JSON.stringify(payload) });
  return response;
}

async function data(response) {
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? '連線失敗，請重試。');
  return result;
}

const duration = seconds => Math.floor(seconds / 3600) + ':' +
  String(Math.floor(seconds / 60) % 60).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
const planLabel = plan => plan === 'paid' ? '收費版' : '體驗版';
const licensedBuild = document.body.hasAttribute('data-device-licenses');
const message = text => { $('access-status').textContent = text; };

if ($('access-login')) {
  if (licensedBuild) {
    $('access-password-label').textContent = '登入碼';
    $('access-login-help').textContent = '本機測試用，請向管理員取得虛構主機編號與登入碼。未綁定可累計試玩 15 分鐘；測試綁定僅跟目前的瀏覽器，不代表實體主機已驗證。';
  }
  if (new URLSearchParams(location.search).has('expired')) message('登入已結束或體驗時間已用完。');
  $('access-login').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await data(await call('/api/access/login', Object.fromEntries(new FormData(form))));
      const requested = new URL(new URLSearchParams(location.search).get('next') ?? '/', location.origin);
      location.replace(requested.origin === location.origin &&
        ['/', '/index.html', '/models.html'].includes(requested.pathname) ? requested.href : '/');
    } catch (problem) { message(problem.message); }
  };
}

if ($('access-admin-login')) {
  let key;
  const accountForm = $('access-account');
  const fields = accountForm.elements;
  if (licensedBuild) {
    $('access-admin-title').textContent = '授權測試後台（不可販售）';
    $('access-trial-minutes').hidden = true;
    $('access-rebind').hidden = false;
    $('access-target-release').hidden = false;
    $('access-state-heading').textContent = '狀態／綁定／更新';
    $('access-new').textContent = '新增主機';
  }
  function render(accounts) {
    $('access-accounts').replaceChildren(...accounts.map(account => {
      const row = document.createElement('tr');
      const id = document.createElement('button');
      id.type = 'button';
      id.textContent = account.serial;
      id.onclick = () => {
        fields.serial.value = account.serial;
        fields.plan.value = account.plan;
        fields.minutes.value = '';
        fields.enabled.checked = account.enabled;
        fields.reset.checked = false;
        fields.rebind.checked = false;
        fields.release.value = account.recommendedRelease ?? '';
        message('正在編輯 ' + account.serial);
      };
      const state = (account.enabled ? '啟用' : '停用') + (licensedBuild ?
        ' · ' + (account.bound ? '已綁定' : '未綁定') +
          (account.recommendedRelease ? ' · 建議 ' + account.recommendedRelease : '') : '');
      for (const value of [id, planLabel(account.plan), state,
        duration(account.usedSeconds), account.plan === 'trial' ? duration(account.trialSeconds) : '不限']) {
        const cell = document.createElement('td');
        cell.append(value);
        row.append(cell);
      }
      return row;
    }));
  }
  $('access-admin-login').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const candidate = form.elements.key.value;
    form.reset();
    try {
      const result = await data(await call('/api/admin/accounts', undefined, candidate));
      key = candidate;
      form.hidden = true;
      $('access-admin').hidden = false;
      if (licensedBuild) {
        $('access-admin-release').hidden = false;
        $('access-admin-release').textContent = '目前部署版本：' + (result.releaseVersion || '未指定');
      }
      message('');
      render(result.accounts);
    } catch (problem) { message(problem.message); }
  };
  $('access-new').onclick = () => {
    accountForm.reset();
    fields.minutes.value = '15';
    fields.serial.focus();
    message('');
  };
  $('access-refresh').onclick = async () => {
    try {
      render((await data(await call('/api/admin/accounts', undefined, key))).accounts);
      message('已更新帳號與使用時間。');
    } catch (problem) { message(problem.message); }
  };
  $('access-admin-logout').onclick = () => {
    key = undefined;
    accountForm.reset();
    $('access-accounts').replaceChildren();
    $('access-admin').hidden = true;
    $('access-admin-release').hidden = true;
    $('access-admin-login').hidden = false;
    message('');
  };
  fields.minutes.value = '15';
  accountForm.onsubmit = async event => {
    event.preventDefault();
    try {
      const result = await data(await call('/api/admin/accounts', { serial: fields.serial.value, plan: fields.plan.value,
        trialMinutes: licensedBuild || fields.minutes.value === '' ? null : Number(fields.minutes.value),
        enabled: fields.enabled.checked, resetPassword: fields.reset.checked,
        ...(licensedBuild ? { rebind: fields.rebind.checked, recommendedRelease: fields.release.value.trim() } : {}) }, key));
      const saved = result.accounts.find(account => account.serial === fields.serial.value.trim().toUpperCase());
      fields.minutes.value = '';
      fields.reset.checked = false;
      fields.rebind.checked = false;
      render(result.accounts);
      message(saved.serial + ' 已儲存。' + (result.password ? ' 請將這組登入碼交給使用者。登入碼只顯示這一次。 ' + result.password : ''));
    } catch (problem) { message(problem.message); }
  };
}

export async function startAccess() {
  if (!document.body.hasAttribute('data-managed')) return;
  let deadline = performance.now() + 6000;
  let request;
  const label = $('access-player');
  const updateNotice = $('access-update-notice');
  const redirect = () => {
    location.replace('/login.html?' + new URLSearchParams({ expired: '1', next: location.pathname + location.search }));
  };
  const pulse = () => {
    if (request) return request;
    request = (async () => {
      try {
        const sentAt = performance.now();
        const response = await call('/api/access/session', {});
        if (response.status === 401 || response.status === 403) { redirect(); return; }
        const state = await data(response);
        deadline = sentAt + state.validMs;
        if (updateNotice) {
          const version = state.installedRelease ? '目前版本 ' + state.installedRelease + '。' : '';
          const needed = state.bound && state.recommendedRelease && state.recommendedRelease !== state.installedRelease;
          const note = needed ? version + '管理員建議更新至 ' + state.recommendedRelease +
            '。新版部署後重新開啟此頁即可更新；如未變更，請聯絡管理員。' : '';
          if (note !== updateNotice.textContent) updateNotice.textContent = note;
          updateNotice.hidden = !needed;
        }
        if (label) {
          label.hidden = false;
          label.textContent = state.serial + ' · ' + (licensedBuild ?
            state.bound ? '主機已綁定' : '未綁定試玩' : planLabel(state.plan)) +
            (state.remainingSeconds === null ? '' : ' · 剩餘 ' + duration(state.remainingSeconds)) + ' · 登出';
          label.onclick = async () => {
            try {
              await data(await call('/api/access/logout', {}));
              location.replace('/login.html');
            } catch { label.textContent = '登出失敗，請再試一次'; }
          };
        }
      } catch {
        if (performance.now() >= deadline) redirect();
      }
    })().finally(() => { request = undefined; });
    return request;
  };
  await pulse();
  setInterval(() => { if (!document.hidden) pulse(); }, 2500);
  setInterval(() => { if (!document.hidden && performance.now() > deadline + 250) redirect(); }, 250);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse(); });
}
