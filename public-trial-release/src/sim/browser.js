import { clamp, neutral } from './flight.js';
import { mountMobileUI } from './mobile-ui.js';
import { controlDefaults, firstPilotKeys, secondPilotActions } from './config.js';
import { quickSeat } from './quick-group.js';
import { padButtonStates, armSwitchPosition, validArmSwitch, padCommands, padPressEdges, padValues, startPadCalibration, updatePadCalibration } from './gamepad.js';

export const $ = id => document.getElementById(id);
export function make(tag, text = '', attrs = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}
export function button(text, run, attrs) {
  const node = make('button', text, { type: 'button', ...attrs });
  node.addEventListener('click', run);
  return node;
}
const seatStorageKey = key => {
  const seat = quickSeat();
  return 'drone-soccer:' + (seat ? 'quick-seat-' + seat.seat + ':' : '') + key;
};
export function store(key, data) {
  try { localStorage.setItem(seatStorageKey(key), JSON.stringify(data)); return true; } catch { return false; }
}
export function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(seatStorageKey(key))) ?? fallback; } catch { return fallback; }
}
export function download(name, content, type) {
  const url = typeof content === 'string' && content.startsWith('data:') ? content :
    URL.createObjectURL(new Blob([content], { type }));
  const link = make('a', '', { href: url, download: name });
  link.click();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 500);
}
export const csv = rows => '\uFEFF' + rows.map(row => row.map(value =>
  '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n');
export const labelKeys = ['升高', '下降', '左偏航', '右偏航', '前進', '後退', '左平移', '右平移'];
export const secondKeyLabels = [...labelKeys, '解鎖／上鎖馬達', '翻正', '停槳'];
export const humanKey = key => ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' })[key] ??
  key.replace(/^Key|^Digit/, '').replace(/^Numpad/, '數字鍵 ');

export function makeInput(settings, action, save, seatConfig = null) {
  const held = new Set();
  const stage = $('stage');
  mountMobileUI(stage, { seat: Boolean(seatConfig) });
  const sticks = ['touch-left', 'touch-right', 'touch-p2-left', 'touch-p2-right'].map(id => ({ element: $(id), x: 0, y: 0 }));
  let touchEnabled = false;
  function releaseStick(stick) {
    const pointer = stick.pointer;
    stick.pointer = undefined;
    stick.element.hidden = true;
    stick.x = stick.y = 0;
    if (stage.hasPointerCapture(pointer)) stage.releasePointerCapture(pointer);
  }
  const clearTouch = () => {
    for (const stick of sticks) if (stick.pointer !== undefined) releaseStick(stick);
  };
  stage.addEventListener('pointerdown', event => {
    if (seatConfig || !touchEnabled || event.pointerType !== 'touch' || document.querySelector('dialog[open]')) return;
    const rect = stage.getBoundingClientRect();
    const horizontal = stage.dataset.split === 'horizontal';
    const vertical = stage.dataset.split === 'vertical';
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const player = shared && (horizontal && x >= .5 || vertical && y >= .5) ? 1 : 0;
    const inPane = horizontal ? x * 2 - player : x;
    const stick = sticks[player * 2 + Number(inPane >= .5)];
    if (stick.pointer !== undefined) return;
    event.preventDefault();
    stick.pointer = event.pointerId;
    stick.startX = event.clientX;
    stick.startY = event.clientY;
    stick.element.style.left = event.clientX - rect.left + 'px';
    stick.element.style.top = event.clientY - rect.top + 'px';
    stick.element.style.setProperty('--stick-x', '0px');
    stick.element.style.setProperty('--stick-y', '0px');
    stick.element.hidden = false;
    stick.travel = stick.element.offsetWidth * .35;
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', event => {
    const stick = sticks.find(value => value.pointer === event.pointerId);
    if (!stick) return;
    const dx = event.clientX - stick.startX;
    const dy = event.clientY - stick.startY;
    const length = Math.max(stick.travel, Math.hypot(dx, dy));
    stick.x = dx / length;
    stick.y = -dy / length;
    stick.element.style.setProperty('--stick-x', stick.x * stick.travel + 'px');
    stick.element.style.setProperty('--stick-y', -stick.y * stick.travel + 'px');
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(event, ({ pointerId }) => {
      const stick = sticks.find(value => value.pointer === pointerId);
      if (stick) releaseStick(stick);
    });
  }
  function touchInput(player = 0) {
    const left = sticks[player * 2];
    const right = sticks[player * 2 + 1];
    if (left.pointer === undefined && right.pointer === undefined) return null;
    return { yaw: left.x, roll: right.x,
      throttle: settings.stickMode === 1 ? right.y : left.y, pitch: settings.stickMode === 1 ? left.y : right.y };
  }
  let awaiting;
  let detecting;
  let calibration;
  let devices = [];
  let padError = '';
  let currentPad = null;
  const preferredPads = [undefined, undefined];
  const manualPads = [false, false];
  const assignedPads = [null, null];
  const previousButtons = [[], []];
  const previousSwitches = [{}, {}];
  const auxiliaryActions = ['arm', 'reset', 'turtle', 'shield', 'burst', 'pulse'];
  const switchFor = (map, name) => name === 'arm' ? map.armSwitch : map.itemSwitches?.[name];
  const padShortcuts = read('pad-button-bindings', {});
  const padShortcutKey = (slot, pad) => JSON.stringify([slot, pad.id]);
  const bindingsFor = (slot,pad) => padShortcuts[padShortcutKey(slot,pad)] ?? {};
  let calibrationPlayer = 0;
  let shared = false;
  const profiles = settings.padProfiles ??= {};
  const legacyMapping = settings.axes.join(',') !== '0,1,2,3' || settings.reverse.some(Boolean) ||
    settings.centers.some(center => center !== 0);
  const deviceKey = pad => pad.index + ':' + pad.id;
  const legacyProfileKey = pad => 'device:' + pad.id + (settings.stickMode === 1 ? ':mode1' : '');
  const profileKey = pad => legacyProfileKey(pad) + ':port:' + pad.index;
  const saved = pad => profiles[profileKey(pad)] ?? profiles[legacyProfileKey(pad)];
  const legacyProfile = () => Object.fromEntries(['axes', 'centers', 'reverse', 'deadzone'].map(key =>
    [key, Array.isArray(settings[key]) ? [...settings[key]] : settings[key]]));
  const savedProfile = () => currentPad ? saved(currentPad) : undefined;
  function profileFor(pad) {
    if (!pad) return;
    let profile = saved(pad);
    if (!profile && (pad.mapping === 'standard' || pad === assignedPads[0] && legacyMapping && settings.stickMode !== 1)) {
      profile = settings.stickMode === 1 ? { ...settings, axes: [0, 3, 2, 1], centers: [0, 0, 0, 0],
        reverse: [false, false, false, false] } : settings;
    }
    if (profile && profile.axes.length === 4 && new Set(profile.axes).size === 4 &&
        profile.axes.every(axis => Number.isInteger(axis) && axis >= 0 && axis < pad.axes.length)) return profile;
  }
  const activeProfile = () => profileFor(currentPad);
  function editProfile() {
    const profile = activeProfile() ?? savedProfile() ?? legacyProfile();
    return { axes: [...profile.axes], centers: [...profile.centers], reverse: [...profile.reverse], deadzone: profile.deadzone };
  }
  function saveProfile(profile) {
    if (!currentPad) return false;
    profiles[profileKey(currentPad)] = profile;
    save();
    return true;
  }
  const shortcuts = { Space: 'arm', KeyT: 'turtle', KeyZ: 'reset', Escape: 'pause', KeyC: 'camera', KeyX: 'stop' };
  const reserved = /^(?:Tab|Enter|Backspace|Delete|ContextMenu|CapsLock|Shift|Control|Alt|Meta|Fn|F\d)/;
  const keysP2 = settings.keysP2;
  function cancelKeyBinding() {
    if (!awaiting) return;
    const { keys, index, node } = awaiting;
    awaiting = undefined;
    node.textContent = humanKey(keys[index]);
  }
  const formFocused = event => /INPUT|SELECT|TEXTAREA/.test(event.target.tagName) || event.target.isContentEditable;
  const clear = () => { held.clear(); clearTouch(); };
  window.addEventListener('blur', clear);
  window.addEventListener('resize', clearTouch);
  // A layout change can move a pane while the same pointer is held.
  if (globalThis.ResizeObserver) new ResizeObserver(clearTouch).observe(stage);
  document.addEventListener('visibilitychange', clear);
  document.addEventListener('keyup', event => held.delete(event.code));
  document.addEventListener('keydown', event => {
    if (awaiting) {
      event.preventDefault();
      if (event.repeat) return;
      const { keys, index, node, labels, status } = awaiting;
      cancelKeyBinding();
      if (event.code === 'Escape') return;
      if (!event.code || event.code === 'Unidentified' || shortcuts[event.code] ||
          (status && (firstPilotKeys.includes(event.code) || reserved.test(event.code) || event.ctrlKey || event.metaKey || event.altKey))) {
        if (status) status.textContent = '這是保留鍵，請重新選擇。';
      } else {
        const duplicate = keys.indexOf(event.code);
        if (duplicate !== -1) keys[duplicate] = keys[index];
        keys[index] = event.code;
        labels.forEach((label, i) => { label.textContent = humanKey(keys[i]); });
        if (status) status.textContent = secondKeyLabels[index] + '已設為 ' + humanKey(event.code) + '。';
        save();
      }
      node.blur();
      return;
    }
    if (document.querySelector('dialog[open]') || formFocused(event) ||
        (event.code === 'Space' && event.target.tagName === 'BUTTON')) return;
    if (seatConfig) return; // Each group seat receives only its assigned physical controller.
    const shortcut = shortcuts[event.code];
    const secondary = shared && secondPilotActions[keysP2.indexOf(event.code) - labelKeys.length];
    const keys = shared ? firstPilotKeys : settings.keys;
    if (!shortcut && !secondary && !keys.includes(event.code) && !(shared && keysP2.includes(event.code))) return;
    event.preventDefault();
    if (shortcut || secondary) {
      if (!event.repeat) action(shortcut || secondary, secondary ? 2 : 1);
      return;
    }
    held.add(event.code);
  });
  function keyboard(keys = shared ? firstPilotKeys : settings.keys) {
    const active = index => Number(held.has(keys[index]));
    return { throttle: active(0) - active(1), yaw: active(3) - active(2),
      pitch: active(4) - active(5), roll: active(7) - active(6) };
  }
  function updateController() {
    try {
      if (typeof navigator.getGamepads !== 'function') {
        padError = window.isSecureContext ? '目前瀏覽器未提供遊戲控制器介面。' : '請使用 HTTPS 的公開版偵測遙控器。';
        devices = [];
      } else {
        padError = '';
        devices = Array.from(navigator.getGamepads()).filter(pad => pad && pad.connected !== false && pad.axes.length);
        if (seatConfig) devices = devices.filter(pad => deviceKey(pad) === seatConfig.key);
      }
    } catch {
      devices = [];
      padError = '目前頁面無法讀取手把。請直接用手機或平板瀏覽器開啟 HTTPS 公開版。';
    }
    const pick = (slot, excluded) => {
      const available = devices.filter(pad => deviceKey(pad) !== excluded);
      const preferred = preferredPads[slot];
      const selected = available.find(pad => deviceKey(pad) === preferred);
      return selected ?? (manualPads[slot] ? undefined : available.find(pad => pad.axes.length >= 4) ?? available[0]);
    };
    const pads = [pick(0, shared ? preferredPads[1] : undefined)];
    pads.push(shared ? pick(1, pads[0] ? deviceKey(pads[0]) : undefined) : null);
    const changes = pads.map((pad, slot) => {
      const old = assignedPads[slot];
      assignedPads[slot] = pad ?? null;
      if (pad && !manualPads[slot]) preferredPads[slot] = deviceKey(pad);
      return (old && deviceKey(old)) !== (pad ? deviceKey(pad) : null);
    });
    const next = assignedPads[calibrationPlayer];
    const changed = (currentPad && deviceKey(currentPad)) !== (next && deviceKey(next));
    currentPad = next;
    if (changed) {
      detecting = undefined;
      if (calibration && !calibration.done) calibration.error = '控制器已切換或斷線，請重新開始校正。';
    }
    return changes;
  }

  function poll(blocked) {
    const changed = updateController();
    if (currentPad && calibration && !calibration.done && !calibration.error) {
      updatePadCalibration(calibration, currentPad.axes);
      if (calibration.done) {
        const { axes, centers, reverse } = calibration;
        saveProfile({ axes: [...axes], centers: [...centers], reverse: [...reverse],
          deadzone: 0 });
      }
    }
    if (detecting && currentPad) {
      const { axis, baseline, onDetect } = detecting;
      const deltas = currentPad.axes.map((value, index) => Math.abs(value - baseline[index]));
      const candidate = deltas.indexOf(Math.max(...deltas));
      if (candidate >= 0 && deltas[candidate] > .5) {
        const profile = editProfile();
        profile.axes[axis] = candidate;
        profile.centers[axis] = 0;
        detecting = undefined;
        saveProfile(profile);
        onDetect(candidate);
      }
    }
    for (const [slot, pad] of assignedPads.entries()) {
      const states = padButtonStates(pad, previousButtons[slot]);
      const edges = padPressEdges(previousButtons[slot],states,blocked || changed[slot] || document.hidden);
      for (const [name,index] of padCommands(pad,pad ? bindingsFor(slot,pad) : {})) {
        if (edges.includes(index)) action(name,slot+1);
      }
      previousButtons[slot] = states;
      const map = pad ? bindingsFor(slot, pad) : {};
      const profile = profileFor(pad), suspended = changed[slot] || blocked || document.hidden;
      for (const name of auxiliaryActions) {
        const value = switchFor(map, name);
        if (!validArmSwitch(pad, profile, value)) {
          previousSwitches[slot][name] = null;
          continue;
        }
        const prev = suspended ? null : previousSwitches[slot][name] ?? null;
        const next = armSwitchPosition(value, pad.axes[value.axis], prev);
        previousSwitches[slot][name] = suspended ? null : next;
        if (prev !== null && next !== null && next !== prev && (name === 'arm' || next)) {
          action(name, slot + 1, name === 'arm' ? next : undefined);
        }
      }
    }
    if (blocked) {
      clearTouch();
      return neutral();
    }
    if (seatConfig) return padValues(profileFor(assignedPads[0]), assignedPads[0]?.axes ?? []);
    const keys = keyboard();
    const alternate = touchInput() ?? padValues(profileFor(assignedPads[0]), assignedPads[0]?.axes ?? []);
    return Object.fromEntries(Object.keys(keys).map(axis => [axis, keys[axis] || alternate[axis]]));
  }
  function secondaryInput(blocked) {
    if (!shared || blocked) return neutral();
    const keyValues = keyboard(keysP2);
    const alternate = touchInput(1) ?? padValues(profileFor(assignedPads[1]), assignedPads[1]?.axes ?? []);
    return Object.fromEntries(Object.keys(keyValues).map(axis => [axis, keyValues[axis] || alternate[axis]]));
  }
  return {
    poll, clear, secondaryInput,
    enableTouch(enabled) {
      if (enabled === touchEnabled) return;
      touchEnabled = enabled;
      stage.toggleAttribute('data-touch-flight', enabled);
      if (!enabled) clearTouch();
    },
    shared(value) {
      if (shared !== value && !value) calibrationPlayer = 0;
      if (value && preferredPads[0] === preferredPads[1]) {
        preferredPads[1] = undefined;
        manualPads[1] = false;
      }
      shared = value;
      clear();
    },
    controller(slot) {
      const pad = assignedPads[slot];
      return { pad, profile: profileFor(pad), touching: !seatConfig && Boolean(touchInput(slot)) };
    },
    selectCalibrationPlayer(value) {
      calibrationPlayer = shared && value === 2 ? 1 : 0;
      currentPad = assignedPads[calibrationPlayer];
      detecting = undefined;
      calibration = undefined;
    },
    get pad() { return currentPad; },
    get padCommands() {
      return Object.fromEntries(padCommands(currentPad,currentPad?bindingsFor(calibrationPlayer,currentPad):{}));
    },
    bindPadButton(name,index) {
      const pad=currentPad;
      if (!pad || (index!==null&&(!Number.isInteger(index)||index<0||index>=pad.buttons.length))) return false;
      const map=bindingsFor(calibrationPlayer,pad);
      if(index!==null&&padCommands(pad,map).some(([other,i])=>other!==name&&i===index))return false;
      const key=padShortcutKey(calibrationPlayer,pad);
      const next={...map,[name]:index};
      if (name === 'arm') delete next.armSwitch;
      else if (next.itemSwitches) {
        next.itemSwitches = { ...next.itemSwitches };
        delete next.itemSwitches[name];
      }
      if(!store('pad-button-bindings',{...padShortcuts,[key]:next}))return false;
      padShortcuts[key]=next;
      return true;
    },
    get padSwitches() {
      const map = currentPad ? bindingsFor(calibrationPlayer, currentPad) : {};
      return Object.fromEntries(auxiliaryActions.map(name => [name, switchFor(map, name)])
        .filter(([, value]) => validArmSwitch(currentPad, activeProfile(), value)));
    },
    bindPadSwitch(name, value) {
      if (!auxiliaryActions.includes(name) || !validArmSwitch(currentPad, activeProfile(), value)) return false;
      const key = padShortcutKey(calibrationPlayer, currentPad);
      const map = bindingsFor(calibrationPlayer, currentPad);
      if (auxiliaryActions.some(other => other !== name && switchFor(map, other)?.axis === value.axis)) return false;
      const next = { ...map, [name]: null };
      if (name === 'arm') next.armSwitch = value;
      else next.itemSwitches = { ...next.itemSwitches, [name]: value };
      if (!store('pad-button-bindings', { ...padShortcuts, [key]: next })) return false;
      padShortcuts[key] = next;
      previousSwitches[calibrationPlayer][name] = null;
      return true;
    },
    get padError() { return padError; },
    get profile() { return activeProfile(); },
    get calibration() { return calibration; },
    get devices() { return devices.map(pad => ({ key: deviceKey(pad), id: pad.id, index: pad.index })); },
    get selectedKey() { return currentPad ? deviceKey(currentPad) : ''; },
    choosePad(key) {
      if (seatConfig && key && key !== seatConfig.key) return;
      const other = 1 - calibrationPlayer;
      if (shared && key && preferredPads[other] === key) {
        preferredPads[other] = preferredPads[calibrationPlayer];
        if (!preferredPads[other]) manualPads[other] = false;
      }
      preferredPads[calibrationPlayer] = key || undefined;
      manualPads[calibrationPlayer] = Boolean(key);
      detecting = undefined;
      calibration = undefined;
    },
    startCalibration() {
      if (!currentPad || currentPad.axes.length < 4) return false;
      detecting = undefined;
      calibration = startPadCalibration(currentPad.axes);
      return true;
    },
    cancelCalibration() { calibration = undefined; },
    detect(axis, onDetect) {
      if (!currentPad) return false;
      calibration = undefined;
      detecting = { axis, baseline: [...currentPad.axes], onDetect };
      return true;
    },
    cancel() { cancelKeyBinding(); detecting = undefined; calibration = undefined; },
    editProfile,
    saveProfile,
    center() {
      if (!currentPad) return false;
      const profile = editProfile();
      profile.centers = profile.axes.map(axis => currentPad.axes[axis] ?? 0);
      return saveProfile(profile);
    },
    clearProfile() {
      if (!currentPad) return;
      delete profiles[profileKey(currentPad)];
      delete profiles[legacyProfileKey(currentPad)];
      save();
    },
    resetSecondKeys() {
      cancelKeyBinding();
      keysP2.splice(0, keysP2.length, ...controlDefaults.keysP2);
      save();
    },
    keyButtons(container, status) {
      const keys = status ? keysP2 : settings.keys;
      const labels = [];
      container.replaceChildren(...(status ? secondKeyLabels : labelKeys).map((text, index) => {
        const rebind = button(humanKey(keys[index]), () => {
          cancelKeyBinding();
          if (status) status.textContent = '';
          awaiting = { keys, index, node: rebind, labels, status };
          rebind.textContent = '按下新按鍵';
        });
        labels.push(rebind);
        const label = make('label', text);
        label.append(rebind);
        return label;
      }));
    },
  };
}

export function makeAudio(settings) {
  let context;
  let last = '';
  function enable() {
    if (settings.muted) return;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    context ??= new Audio();
    if (context.state === 'suspended') context.resume().catch(() => {});
  }
  function note(frequency, delay, duration, kind, level) {
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = kind;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0001, settings.volume * settings.effects * level), start + .02);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + .01);
  }
  function sound(type, id) {
    if (!context || settings.muted || (id && id === last)) return;
    if (id) last = id;
    if (type === 'goal') {
      const style = settings.sound;
      const notes = style === 'electronic' ? [392, 587, 784, 1174] : style === 'cheer' ?
        [392, 440, 523, 659, 784, 698] : [261.63, 392, 523.25];
      for (const [i, frequency] of notes.entries()) {
        note(frequency, i * (style === 'cheer' ? .075 : .11), .22,
          style === 'electronic' ? 'sine' : 'triangle', style === 'cheer' ? .09 : .17);
      }
    } else if (type === 'return') {
      note(392, 0, .12, 'sine', .16); note(659, .14, .2, 'sine', .16);
    } else if (type === 'role') {
      note(523.25, 0, .15, 'sine', .16);
    } else if (type === 'start') {
      note(988, 0, .35, 'sine', .24);
    } else if (type === 'penalty') {
      note(760, 0, .17, 'triangle', .21); note(760, .22, .25, 'triangle', .21);
    } else if (type === 'finished' || type === 'setEnd') {
      note(440, 0, .23, 'triangle', .22); note(type === 'finished' ? 660 : 330, .25, .4, 'triangle', .22);
    }
  }
  return { enable, sound };
}
