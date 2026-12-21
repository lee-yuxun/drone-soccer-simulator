import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
const debugUrl = process.env.SIM_CHROME_DEBUG_URL ?? 'http://127.0.0.1:9225';
const simUrl = process.env.SIM_URL ?? 'http://127.0.0.1:8766/';
const pages = await (await fetch(new URL('/json/list', debugUrl))).json();
const page = pages.find(entry => entry.type === 'page');
assert.ok(page, 'Start a dedicated Chrome QA profile with a remote debugging port.');

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, {once: true});
  socket.addEventListener('error', reject, {once: true});
});
let sequence = 0;
const pending = new Map();
const errors = [];
socket.addEventListener('message', ({data}) => {
  const message = JSON.parse(data);
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    errors.push(message.params.args.map(argument => argument.value ?? argument.description));
  }
  if (message.id && pending.has(message.id)) {
    const [resolve, reject] = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(message.error);
    else resolve(message.result);
  }
});
const command = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence;
  pending.set(id, [resolve, reject]);
  socket.send(JSON.stringify({id, method, params}));
});
const evaluate = async (expression) => {
  const response = await command('Runtime.evaluate', {expression, returnByValue: true});
  if (response.exceptionDetails) throw Error(JSON.stringify(response.exceptionDetails));
  return response.result.value;
};
async function waitUntil(condition, label, wait = 14000) {
  const end = Date.now() + wait;
  while (Date.now() < end) {
    if (await evaluate(condition)) return;
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  throw new Error(label + '\n' + await evaluate("document.body.innerText.slice(0,1100)"));
}
async function capture(name) {
  const result = await command('Page.captureScreenshot', {format: 'png'});
  await writeFile(join(tmpdir(), 'drone-soccer-game-' + name + '.png'), Buffer.from(result.data, 'base64'));
}
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const key = (code, key, keyCode, type) => command('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: keyCode });
const tap = async (code, name, keyCode) => {
  await key(code, name, keyCode, 'keyDown');
  await key(code, name, keyCode, 'keyUp');
};
const select = async (id, value) => evaluate(`{ const node = document.getElementById('${id}');node.value=${JSON.stringify(value)};node.dispatchEvent(new Event('change')); }`);
try {
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Log.enable');
  await command('Emulation.setDeviceMetricsOverride', {width: 1366, height: 768, deviceScaleFactor: 1, mobile: false});
  const navigation = await command('Page.navigate', {url: simUrl});
  assert.equal(navigation.errorText, undefined);
  await waitUntil("!!document.querySelector('#stage canvas')", 'WebGL canvas never loaded');
  assert.equal(await evaluate("document.querySelector('.rail') === null"), true);
  await waitUntil("document.querySelector('#camera').value === 'follow'", 'Rear follow view should be selected at startup');
  await capture('free');
  await click('#arm');
  await key('KeyW', 'w', 87, 'keyDown');
  await waitUntil("+document.querySelector('#altitude').textContent > .75", 'Keyboard throttle did not take off');
  await key('KeyW', 'w', 87, 'keyUp');
  await key('KeyD', 'd', 68, 'keyDown');
  await new Promise(resolve => setTimeout(resolve, 340));
  await key('KeyD', 'd', 68, 'keyUp');
  await capture('follow');
  await key('ArrowUp', 'ArrowUp', 38, 'keyDown');
  await waitUntil("+document.querySelector('#speed').textContent > .5", 'Pitch did not accelerate');
  await key('ArrowUp', 'ArrowUp', 38, 'keyUp');
  await tap('KeyZ', 'z', 90);
  await waitUntil("document.querySelector('#altitude').textContent === '0.10'", 'Keyboard reset did not restore takeoff');
  await click('[data-mode=training]');
  await select('level', '2');
  assert.equal(await evaluate("!document.querySelector('.viewport #training-strip').hidden && " +
    "document.querySelector('#training-help').textContent.includes('朝前飛')"), true);
  await new Promise(resolve => setTimeout(resolve, 350));
  await waitUntil("document.querySelector('#altitude').textContent === '0.10' && document.querySelector('#training-strip').textContent.includes('垂直起飛')",
    'Airborne drill should wait grounded until the pilot takes off');
  await select('level', '19');
  await waitUntil("document.querySelector('#training-strip').textContent.includes('正在原地翻覆')",
    'Turtle drill should show the in-place tip');
  await waitUntil("!document.querySelector('#turtle').disabled && document.querySelector('#arm').disabled",
    'Turtle drill should wait upside down with motors locked');
  await tap('KeyT', 't', 84);
  await waitUntil("document.querySelector('progress').value === 1", 'Turtle recovery did not count');
  await click('#arm');
  await key('KeyW', 'w', 87, 'keyDown');
  await waitUntil("document.querySelector('.result')?.textContent.includes('PASS')", 'Turtle drill did not pass');
  await key('KeyW', 'w', 87, 'keyUp');
  await capture('training');
  await waitUntil("!document.querySelector('.viewport #training-result').hidden && " +
    "[...document.querySelectorAll('#training-result button')].map(button => button.textContent).join() === '下一關,再試一次'",
    'Passed drill should automatically show next and retry in the flight view');
  await click('#training-result .primary');
  await waitUntil("document.querySelector('#level').value === '20' && document.querySelector('#training-result').hidden",
    'Next should load the next drill and clear the last result');
  await click('[data-dialog=flight-dialog]');
  await waitUntil("document.querySelector('#flight-dialog').open", 'Flight information did not open');
  await click('[data-dialog=records-dialog]');
  await waitUntil("document.querySelector('#record-table')?.textContent.includes('PASS')", 'Training result not stored');
  await click('#records-dialog [data-close]');
  await click('#flight-dialog [data-close]');
  await select('level', '25');
  await waitUntil("!document.querySelector('#training-result').hidden && " +
    "document.querySelector('#training-result h2').textContent.includes('未通過')",
    'Timed-out drill should automatically show its result', 60000);
  assert.equal(await evaluate("[...document.querySelectorAll('#training-result button')].map(button => button.textContent).join()"),
    '再試一次');
  await click('#training-result .primary');
  await waitUntil("document.querySelector('#level').value === '25' && document.querySelector('#training-result').hidden && " +
    "document.querySelector('#training-step').textContent.includes('準備起飛')", 'Retry should restart the same drill');
  await click('[data-dialog=settings-dialog]');
  await waitUntil("document.querySelector('#settings-dialog').open && document.querySelector('[data-stick-mode]')", 'Pilot settings missing');
  await click('[data-settings=media]');
  assert.equal(await evaluate("!document.getElementById('settings-media').hidden"), true);
  await click('[data-settings=course]');
  assert.equal(await evaluate("!document.getElementById('settings-course').hidden"), true);
  await click('[data-settings=pilot]');
  await click('#settings-dialog [data-close]');
  await click('[data-mode=match]');
  await waitUntil("document.querySelector('#match-start-dialog').open", 'Role picker did not open');
  assert.equal(await evaluate("document.querySelector('#match-team-size').textContent"), '3 對 3');
  assert.equal(await evaluate("document.querySelector('#match-advanced').open"), false);
  await click('#match-start-form input[value=solo]');
  await click('#match-advanced summary');
  await click('#match-start-form input[value=striker]');
  await click('#match-start-form button[type=submit]');
  await waitUntil("document.querySelector('#role-tag').textContent.includes('得分手')", 'Striker role did not start');
  await click('[data-mode=match]');
  await click('#match-advanced summary');
  await click('#match-start-form input[value=defender]');
  await click('#match-start-form button[type=submit]');
  await waitUntil("document.querySelector('#role-tag').textContent.includes('防守') && document.querySelector('#camera').value === 'follow'",
    'Defender role or rear chase camera was not active');
  await waitUntil("document.querySelector('#time-label').textContent.includes('SET 1')", 'Match countdown did not become active');
  await capture('match');
  await waitUntil("['red-score','blue-score'].some(id=>Number(document.getElementById(id).textContent)>0)", 'AI did not score in browser', 45000);
  await click('[data-dialog=replay-dialog]');
  await waitUntil("!!document.querySelector('#goal-list button')", 'Goal not visible in replay list');
  await click('#goal-list button');
  await waitUntil("!document.querySelector('#replay-controls').hidden", 'Goal replay did not open');
  await click('#replay-play');
  await waitUntil("parseFloat(document.querySelector('#replay-clock').value) > .1", 'Replay playback did not advance');
  await capture('replay');
  await click('#replay-close');
  await waitUntil("document.querySelector('#camera').value === 'follow'", 'Rear follow view should resume after replay');
  await click('[data-mode=match]');
  await click('#match-start-form input[value=versus]');
  await click('#match-advanced summary');
  await select('match-round', '60');
  await click('#match-start-form button[type=submit]');
  await waitUntil("document.getElementById('shared-status').textContent.includes('藍隊') && " +
    "document.getElementById('camera').value === 'follow' && document.querySelector('#stage').dataset.split === 'horizontal' && " +
    "!document.getElementById('camera-p2-panel').hidden", 'Same-device versus did not start with two cameras');
  await select('camera-p2', 'goal');
  assert.equal(await evaluate("document.querySelector('#camera').value"), 'follow');
  await waitUntil("document.getElementById('time-label').textContent.includes('SET 1')", 'Versus whistle did not fire');
  await click('[data-dialog=settings-dialog]');
  await click('details:has(#key-settings-p2) summary');
  const p2Keys = '#key-settings-p2 button';
  await click(p2Keys);
  await tap('KeyW', 'w', 87);
  assert.match(await evaluate("document.querySelector('#key-settings-p2-status').textContent"), /保留鍵/);
  await click(p2Keys);
  await tap('Digit8', '8', 56);
  await click(p2Keys);
  await tap('Escape', 'Escape', 27);
  assert.equal(await evaluate("document.querySelector('#key-settings-p2 button').textContent"), '8');
  await click('#key-settings-p2 label:nth-child(9) button');
  await tap('Digit9', '9', 57);
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('drone-soccer:controls')).keysP2[8]"), 'Digit9');
  await click('#settings-dialog [data-close]');
  await waitUntil("document.querySelector('#arm-p2').textContent.includes('（9）')", 'Player 2 action key hint did not update');
  await tap('Digit9', '9', 57);
  await key('Digit8', '8', 56, 'keyDown');
  await waitUntil("parseFloat(document.getElementById('shared-status').textContent.split('高度 ')[1]) > .65 && " +
    "document.getElementById('altitude').textContent === '0.10'", 'Player 2 did not fly independently with custom keys');
  await key('Digit8', '8', 56, 'keyUp');
  await click('[data-dialog=settings-dialog]');
  await click('#reset-keys-p2');
  assert.equal(await evaluate("document.querySelector('#key-settings-p2 button').textContent"), 'I');
  await click('#settings-dialog [data-close]');
  await tap('KeyZ', 'z', 90);
  await waitUntil("document.getElementById('altitude-p2').textContent === '0.10' && Number(document.getElementById('red-score').textContent) === 0 && Number(document.getElementById('blue-score').textContent) === 0", 'Reset versus did not return both players to the starting state');
  await waitUntil("document.getElementById('time-label').textContent.includes('SET 1')", 'Restart did not reach playable SET 1');
  await evaluate(`
    window.twinPads = [0,1].map(index => ({id:'同型號控制器', index, mapping:'standard', connected:true,
      axes:[0,0,0,0], buttons:Array.from({length:6},()=>({pressed:false}))}));
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>window.twinPads});
  `);
  await waitUntil("document.getElementById('shared-pads').textContent.includes('玩家 1 · 插槽 1') && " +
    "document.getElementById('shared-pads').textContent.includes('玩家 2 · 插槽 2')", 'Two identical controllers did not assign separately');
  await evaluate('window.twinPads[1].buttons[0].pressed=true;window.twinPads[1].axes[1]=-.9;window.twinPads[1].axes[3]=-.9');
  await waitUntil("+document.querySelector('#altitude-p2').textContent > .65 && document.querySelector('#altitude').textContent === '0.10'",
    'Second controller did not fly its own drone');
  await evaluate('window.twinPads[1].connected=false;window.twinPads[0].buttons[0].pressed=true;' +
    'window.twinPads[0].axes[1]=-.9;window.twinPads[0].axes[3]=-.9');
  await waitUntil("+document.querySelector('#altitude').textContent > .65 && " +
    "document.querySelector('#shared-pads').textContent.includes('玩家 2 · 鍵盤或觸控')",
    'First controller did not stay assigned after the second disconnected');
  await evaluate('delete navigator.getGamepads');
  await capture('split-versus');
  await click('[data-mode=match]');
  await click('#match-start-form input[value=coop]');
  await click('#match-start-form button[type=submit]');
  await waitUntil("document.getElementById('shared-status').textContent.includes('紅隊')", 'Cooperation did not assign both players to red');
  await click('[data-dialog=rules-dialog]');
  await waitUntil("document.querySelectorAll('#rules-chapters button').length === 5", 'Rule chapters are missing');
  await click('#rules-chapters button:nth-child(2)');
  await click('#rules-play');
  await waitUntil("Number(document.getElementById('rules-timeline').value) > 3", 'Rule animation did not advance');
  await click('#rules-play');
  const stopped = await evaluate("document.getElementById('rules-timeline').value");
  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(await evaluate("document.getElementById('rules-timeline').value"), stopped);
  await evaluate("const slider=document.getElementById('rules-timeline'); slider.value=92; slider.dispatchEvent(new Event('input'));");
  await waitUntil("document.getElementById('rules-demo-caption').textContent.includes('＋1 分')", 'Goal demo missed its final state');
  await click('#rules-answers button:first-child');
  await waitUntil("document.getElementById('rules-feedback').dataset.correct === 'true'", 'Rule quiz did not grade');
  await capture('rules');
  await click('#rules-practice');
  await waitUntil("!document.getElementById('rules-dialog').open && document.getElementById('level').value === '9'",
    'Rule practice did not start the real flight drill');
  await click('[data-dialog=lan-dialog]');
  if (await evaluate("!document.body.hasAttribute('data-static-host')")) {
    assert.equal(await evaluate("document.querySelector('#lan-advanced').open"), false);
    if (process.env.SIM_TEST_LAN_INVITE === '1') {
      await waitUntil("!document.querySelector('#lan-host-share').hidden && document.querySelector('#lan-host-qr').naturalWidth > 0 " +
        "&& new URL(document.querySelector('#lan-host-share-url').value).searchParams.get('lan') === '1'",
        'Host should get a network URL and QR code before opening a room');
    }
    await click('#lan-create');
    await waitUntil("!document.querySelector('#lan-lobby').hidden && document.querySelector('#lan-start').disabled && " +
      "document.querySelector('#lan-room').textContent.includes('3 對 3 對戰')", 'Browser competitive room failed');
    await waitUntil("!document.querySelector('#lan-ai-setting').hidden && document.querySelector('#lan-fill-ai').checked && " +
      "document.querySelector('#lan-ai-status').textContent.includes('5 席') && !document.querySelector('#lan-ready').disabled && " +
      "[...document.querySelectorAll('#seats button')].filter(button=>button.textContent.includes('AI 候補')).length === 5",
      'New room should seat the host and show five AI substitutes');
    await click('#lan-ready');
    await waitUntil("!document.querySelector('#lan-start').disabled && document.querySelector('#lan-ai-status').textContent.includes('5 席')",
      'One ready pilot should be able to start with five AI');
    await click('#lan-fill-ai');
    await waitUntil("document.querySelector('#lan-start').disabled && document.querySelector('#lan-ai-status').textContent.includes('六名')",
      'Turning AI off should require six human pilots');
    await click('#lan-fill-ai');
    await waitUntil("!document.querySelector('#lan-start').disabled", 'Turning AI back on should permit start');
    if (process.env.SIM_TEST_LAN_INVITE === '1') {
      await waitUntil("!document.querySelector('#lan-qr').hidden && document.querySelector('#lan-qr').naturalWidth > 0",
        'Host should get a scannable room QR code');
      assert.equal(await evaluate(`(() => {
        const url = new URL(document.querySelector('#lan-share-url').value);
        return url.origin !== location.origin && /^[0-9A-F]{4}$/.test(url.searchParams.get('room')) && !url.searchParams.has('server');
      })()`), true);
    }
    await click('#lan-start');
    await waitUntil("!document.querySelector('#lan-dialog').open && document.querySelector('#time-label').textContent.includes('SET 1')",
      'Ready host should leave the lobby and enter the live match with AI');
    await click('[data-dialog=lan-dialog]');
    await click('#lan-leave');
  } else {
    assert.equal(await evaluate("!document.querySelector('#lan-public-help').hidden && document.querySelector('#lan-room-controls').hidden"), true);
  }
  await click('#lan-dialog [data-close]');
  await click('[data-mode=free]');
  await select('camera', 'goal');
  await waitUntil("document.querySelector('#camera').selectedOptions[0].value === 'goal'", 'Home goal view is missing');
  await command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  for (const [width, height, name] of [[390, 844, 'narrow'], [844, 390, 'landscape'], [834, 1194, 'tablet']]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await waitUntil(`innerWidth === ${width} && document.documentElement.scrollWidth <= ${width}`,
      'Mobile flight view should fit');
    await waitUntil("!document.querySelector('#touch-toggle').hidden && document.querySelector('#stage').hasAttribute('data-touch-flight')",
      'Floating touch controls should be enabled on a touch device');
    assert.equal(await evaluate("document.querySelector('#touch-left').hidden && document.querySelector('#touch-right').hidden"), true);
    await capture(name);
  }
  await click('[data-dialog=settings-dialog]');
  await click('[data-stick-mode="2"]');
  await click('#settings-dialog [data-close]');
  const touches = async mode => {
    await click('#reset');
    await click('#arm');
    const rect = await evaluate("document.querySelector('#stage').getBoundingClientRect().toJSON()");
    const origins = [.26, .71].map((ratio, id) => ({
      id: id + 1, x: Math.round(rect.x + rect.width * ratio), y: Math.round(rect.y + rect.height * .54),
    }));
    await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: origins });
    await waitUntil("document.querySelectorAll('.touch-stick:not([hidden])').length === 2", 'Both floating sticks should follow their own finger');
    await command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: origins.map((finger, index) =>
      index === (mode === 1 ? 1 : 0) ? { ...finger, y: finger.y - 47 } : { ...finger, x: finger.x + 36 }) });
    await waitUntil("+document.querySelector('#altitude').textContent > .55 && " +
      (mode === 2 ? "parseInt(document.querySelector('#roll').textContent) > 8" :
        "parseInt(document.querySelector('#heading').textContent) > 8"), 'Touch flight did not apply both axes in Mode ' + mode);
    await command('Input.dispatchTouchEvent', { type: mode === 1 ? 'touchCancel' : 'touchEnd', touchPoints: [] });
    await waitUntil("!document.querySelector('.touch-stick:not([hidden])')", 'Released or cancelled sticks should clear');
  };
  await touches(2);
  await click('[data-dialog=settings-dialog]');
  await click('[data-stick-mode="1"]');
  await click('#settings-dialog [data-close]');
  await touches(1);
  await click('#touch-toggle');
  await waitUntil("!document.querySelector('#stage').hasAttribute('data-touch-flight')", 'Touch option did not turn off');
  await click('#touch-toggle');
  await click('[data-dialog=settings-dialog]');
  await click('[data-stick-mode="2"]');
  await click('#settings-dialog [data-close]');
  await click('#reset');

  await evaluate(`
    window.testPad = {id:'ELRS mock ' + crypto.randomUUID(), index:0, mapping:'', connected:true, axes:[0,0,0,0,1,-1], buttons:[]};
    Object.defineProperty(navigator,'getGamepads', { configurable:true, value:()=>window.testPad?.connected ? [window.testPad] : [] });
  `);
  await click('#controller-button');
  await waitUntil("document.getElementById('pad-description').textContent.includes('ELRS mock') && " +
    "document.getElementById('pad-description').textContent.includes('請校正')", 'Generic ELRS controller was not recognized');
  await click('#pad-calibrate');
  for (const [step, [axis, value]] of [[3,-.9],[2,.9],[0,.9],[1,-.9]].entries()) {
    await waitUntil(`document.getElementById('pad-detect').textContent.includes('${step+1}／4')`, 'Wrong calibration step');
    await evaluate(`window.testPad.axes[${axis}]=${value}`);
    await waitUntil("document.getElementById('pad-detect').textContent.includes('放回中央')", 'Axis movement was not captured');
    await evaluate(`window.testPad.axes[${axis}]=0`);
  }
  await waitUntil("document.getElementById('pad-detect').textContent.includes('四軸校正完成') && " +
    "!document.getElementById('pad-meters').hidden", 'ELRS calibration did not complete');
  await click('#controller-dialog [data-close]');
  await click('#arm');
  await evaluate('window.testPad.axes[2]=.94');
  await waitUntil("Number(document.getElementById('altitude').textContent) > .65", 'Calibrated ELRS throttle did not take off');
  await evaluate('window.testPad.connected=false');
  await waitUntil("!document.getElementById('controller-button').hasAttribute('data-connected')",
    'Disconnect should clear the selected controller');
  assert.deepEqual(errors, []);
  console.log('Chrome: rear chase, training, versus and co-op, rule lessons, floating touch flight in Mode 1 and 2, ELRS calibration, and replay; no rendering or runtime errors.');
} finally {
  socket.close();
}
