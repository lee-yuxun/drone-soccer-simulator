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
  let key, dashboard, selected = null, editing = null;
  const checked = new Set();
  const accountForm = $('access-account');
  const fields = accountForm.elements;
  const pick = $('access-station-select'), target = $('access-station-target'), search = $('access-station-search');
  const stationName = $('access-station-name');
  const members = () => dashboard?.accounts?.filter(a => a.stationId === selected) ?? [];
  const findStation = id => dashboard?.workstations?.find(s => s.id === id);
  const option = (title, id) => new Option(title, id ?? '');
  function showDevice(account) {
    editing = account?.serial ?? null;
    accountForm.reset();
    fields.serial.readOnly = Boolean(editing);
    fields.serial.value = editing ?? '';
    fields.minutes.value = account ? '' : '15';
    if (account) {
      fields.plan.value = account.plan;
      fields.enabled.checked = account.enabled;
      fields.release.value = account.recommendedRelease ?? '';
    }
    $('access-device-title').textContent = (editing ? '設備授權：' + editing : '新增設備授權') +
      (licensedBuild ? ' · ' + (findStation(selected)?.name ?? '未分組') : '');
  }
  if (licensedBuild) {
    $('access-admin-title').textContent = '授權測試後台（不可販售）';
    $('access-workstations').hidden = false;
    $('access-station-choice-heading').hidden = false;
    $('access-trial-minutes').hidden = true;
    $('access-rebind').hidden = false;
    $('access-target-release').hidden = false;
    $('access-state-heading').textContent = '狀態／綁定／更新';
    $('access-new').textContent = '新增本站設備';
    fields.plan.querySelector('option[value=paid]').textContent = '模擬轉正式';
  }
  function renderRows() {
    const needle = search.value.trim().toUpperCase();
    const accounts = licensedBuild ? members().filter(a => a.serial.includes(needle)) : (dashboard?.accounts ?? []);
    $('access-accounts').replaceChildren(...accounts.map(account => {
      const row = document.createElement('tr');
      const id = document.createElement('button');
      id.type = 'button';
      id.textContent = account.serial;
      id.onclick = () => { showDevice(account); message('正在編輯 ' + account.serial); };
      const state = (account.enabled ? '啟用' : '停用') + (licensedBuild ?
        ' · ' + (account.bound ? '已綁定' : '未綁定') +
          (account.recommendedRelease ? ' · 建議 ' + account.recommendedRelease : '') : '');
      const values = [id, licensedBuild && account.plan === 'paid' ? '模擬正式' : planLabel(account.plan), state,
        duration(account.usedSeconds), account.plan === 'trial' ? duration(account.trialSeconds) : '不限'];
      if (licensedBuild) {
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.setAttribute('aria-label', '選取 ' + account.serial);
        toggle.checked = checked.has(account.serial);
        toggle.onchange = () => {
          if (toggle.checked) checked.add(account.serial); else checked.delete(account.serial);
          renderMove();
        };
        values.unshift(toggle);
      }
      for (const value of values) {
        const cell = document.createElement('td');
        cell.append(value);
        row.append(cell);
      }
      return row;
    }));
    if (!accounts.length) {
      const row = $('access-accounts').insertRow();
      const cell = row.insertCell();
      cell.colSpan = licensedBuild ? 6 : 5;
      cell.textContent = needle ? '沒有符合的設備。' : '這裡還沒有設備。';
    }
  }
  function renderMove() {
    $('access-station-move').disabled = !checked.size || !target.options.length;
    $('access-station-move').textContent = checked.size ? '移動所選設備（' + checked.size + ' 台）' : '移動所選設備';
  }
  function renderStations() {
    const list = dashboard?.workstations ?? [];
    if (!findStation(selected)) selected = null;
    const row = findStation(selected);
    pick.replaceChildren(...list.map(station => option(station.name, station.id)));
    pick.value = selected ?? '';
    target.replaceChildren(...list.filter(s => s.id !== selected)
      .map(s => option(s.id === null ? '未分組（移出工作站）' : s.name, s.id)));
    $('access-station-count').textContent = (row?.total ?? 0) + ' 台設備／' + (row?.enabled ?? 0) + ' 台啟用';
    $('access-station-rename').disabled = selected === null;
    $('access-station-delete').disabled = selected === null || Boolean(row?.total);
    for (const serial of checked) if (!members().some(a => a.serial === serial)) checked.delete(serial);
    renderMove();
  }
  function accept(result, resetEditor = false) {
    dashboard = result;
    if (licensedBuild) renderStations();
    renderRows();
    if (resetEditor || editing && !(licensedBuild ? members() : result.accounts).some(a => a.serial === editing)) showDevice();
  }
  const admin = '/api/admin/accounts';
  const mutateStation = async payload => data(await call('/api/admin/workstations', payload, key));
  async function runStationChange(change, success) {
    try {
      const result = await mutateStation(change);
      selected = result.selectedStationId;
      checked.clear();
      search.value = '';
      accept(result, true);
      stationName.value = '';
      message(success);
    } catch (problem) { message(problem.message); }
  }
  pick.onchange = () => {
    selected = pick.value || null;
    checked.clear(); search.value = ''; stationName.value = '';
    accept(dashboard, true);
    message('');
  };
  search.oninput = () => { checked.clear(); renderRows(); renderMove(); };
  $('access-station-add').onclick = () => runStationChange({action:'create', name:stationName.value}, '已新增工作站。');
  $('access-station-rename').onclick = () => runStationChange({action:'rename', stationId:selected, name:stationName.value}, '已更新工作站名稱。');
  $('access-station-delete').onclick = () => {
    if (findStation(selected)?.total === 0 && confirm('移除空工作站「' + findStation(selected).name + '」？')) {
      runStationChange({action:'remove', stationId:selected}, '已移除空工作站。');
    }
  };
  $('access-station-move').onclick = () => {
    const next = target.value || null;
    const count = checked.size;
    if (!count || !findStation(next) || next === selected) return;
    if (!confirm('將 ' + count + ' 台設備移至「' + findStation(next).name + '」？授權狀態不變。')) return;
    runStationChange({action:'move', stationId:next, expectedStationId:selected, serials:[...checked]},
      '已移動 ' + count + ' 台設備。原授權不變。');
  };
  $('access-admin-login').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const candidate = form.elements.key.value;
    form.reset();
    try {
      const result = await data(await call(admin, undefined, candidate));
      key = candidate;
      form.hidden = true;
      $('access-admin').hidden = false;
      if (licensedBuild) {
        $('access-admin-release').hidden = false;
        $('access-admin-release').textContent = '目前部署版本：' + (result.releaseVersion || '未指定');
      }
      message('');
      accept(result, true);
    } catch (problem) { message(problem.message); }
  };
  $('access-new').onclick = () => { showDevice(); fields.serial.focus(); message(''); };
  $('access-refresh').onclick = async () => {
    try {
      accept(await data(await call(admin, undefined, key)));
      message('已更新設備及工作站。');
    } catch (problem) { message(problem.message); }
  };
  $('access-admin-logout').onclick = () => {
    key = undefined; dashboard = undefined; checked.clear(); selected = null;
    showDevice(); stationName.value = ''; search.value = '';
    pick.replaceChildren(); target.replaceChildren();
    $('access-accounts').replaceChildren();
    $('access-admin').hidden = true;
    $('access-admin-release').hidden = true;
    $('access-admin-login').hidden = false;
    message('');
  };
  accountForm.onsubmit = async event => {
    event.preventDefault();
    try {
      const result = await data(await call(admin, {serial: fields.serial.value, plan: fields.plan.value,
        trialMinutes: licensedBuild || fields.minutes.value === '' ? null : Number(fields.minutes.value),
        enabled: fields.enabled.checked, resetPassword: fields.resetCode.checked,
        ...(licensedBuild ? {rebind: fields.rebind.checked, recommendedRelease: fields.release.value.trim(),
          stationId:selected, createOnly: editing === null} : {})}, key));
      const saved = result.accounts.find(account => account.serial === fields.serial.value.trim().toUpperCase());
      accept(result);
      showDevice(saved);
      message(saved.serial + ' 已儲存。' + (result.password ? ' 登入碼只顯示這一次。 ' + result.password : ''));
    } catch (problem) { message(problem.message); }
  };
  showDevice();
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
