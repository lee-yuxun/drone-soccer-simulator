import {buildObstacleCourse,obstacleLayouts,obstacleCounts} from './obstacle-course.js';
import { newRelay, tickDuel, relayGate, relayNet, relayResult, movingRelayObstacles, newSurvival, tickSurvival, useSurvivalItem, survivalItems, survivalBotInput, survivalControl, tickSurvivalCrash } from './gate-relay.js';
import { mountDevice } from './device.js';
import { createLocale, createVoiceCue } from './locale.js';
import { mountMainMenu } from './main-menu.js';
import { $, button, make, store, read, download, csv, makeAudio, makeInput, humanKey, labelKeys, secondKeyLabels } from './browser.js';
import { controlDefaults, courseDefaults, field, firstPilotKeys, profiles, ROLE_NAMES, secondPilotId, STEP, TEAM_NAMES } from './config.js';
import { gameCreate, doAction, tickGame } from './game.js';
import { aiLevel, aiLevelFromDifficulty, returnReminderTeams } from './ai-intensity.js';
import { brandStorageKey, normalizeClassroom, selectedLearner, creatorDemoPresets, hasClassroom } from './brand-course.js';
import { mountBrandCourse } from './brand-course-ui.js';
import { padButtonStates, changedArmAxes, padBindings, padCommandLabels, padInstruction, padPressEdges, padValues } from './gamepad.js';
import { levels, stageLabel } from './training.js';
import { metrics } from './trace.js';
import { makeLan } from './lan.js';
import { makeReplay, saveTrace, savedTrace } from './replay.js';
import { mountRulesLesson } from './rules-lesson.js';
import { createOnlineMotion } from './online-motion.js';
import { startAccess } from './access-ui.js';
import { adaptiveQuickCue, advanceQuickExperience, createQuickGame, cueStick, newQuickExperience, quickControlCount, quickPhases, quickRemaining } from './quick-experience.js';

import { quickGroupCount, quickSeat, mountQuickGroup, mountQuickSeat, openQuickGroup } from './quick-group.js';
const groupCount = quickGroupCount();
const groupSeat = quickSeat();
let quickSeatStarted = false;
const quickSeatWaiting = () => Boolean(groupSeat && !quickSeatStarted);
let mainMenu;
let modeLoading = false, modePaintFrames = 0, modeLoadStarted = 0;
let modeLoadingOverlay;
const edition = document.body.dataset.cloudEdition;
const schoolDevice=document.body.dataset.cloudDevice==='true';
const canManageClassroom=!schoolDevice&&hasClassroom(edition);
const accountId = document.body.dataset.cloudAccountId;
const cloudEdition = Boolean(brandStorageKey(edition,accountId,'records'));
const editionKey = key => cloudEdition ? brandStorageKey(edition,accountId,key) : key;
let classroom = normalizeClassroom(canManageClassroom && cloudEdition && !groupSeat ? read(editionKey('classroom'),null) : null);
let runLearner = null;
let brandCourse;
const saveSessionTrace = trace => cloudEdition ? Promise.resolve() : saveTrace(trace);
const controls = { ...structuredClone(controlDefaults), ...read('controls', {}) };
const course = { ...courseDefaults, ...(edition==='league'||schoolDevice?{}:read(editionKey('teacher'), {})) };
const options = { profileId: 'course-3v3', pilotRole: 'striker', matchKind: 'solo', setSeconds: 180, breakSeconds: 120, height: 3, difficulty: 'normal',
  brushSeconds: 0, duelBrush: false, soloBrushSeconds: 60,
  ...read(editionKey('match-options'), {}) };
options.attackLevel = aiLevel(options.attackLevel, aiLevelFromDifficulty(options.difficulty));
options.defenseLevel = aiLevel(options.defenseLevel, aiLevelFromDifficulty(options.difficulty));
const aiLevels = Array.from({ length: 10 }, (_, index) => [index + 1, String(index + 1)]);
if (groupSeat) controls.quality = 'low';
const cameras = ['sideline', 'follow', 'fpv', 'goal', 'top', 'orbit'];
const initialCamera = 'follow';
const matchNames = { solo: '單機單人對戰', versus: '單機雙人對戰', coop: '單機雙人合作' };
const matchFormats = [[0, '標準對戰'], [60, '刷分賽 · 1 分鐘'], [120, '刷分賽 · 2 分鐘']];
const pilotNames = ['玩家 1', '玩家 2'];
const ui = {};
for (const id of ['red-score', 'blue-score', 'red-team', 'blue-team', 'time-label', 'clock', 'role-tag', 'banner', 'altitude', 'speed',
  'collisions', 'event-toast', 'arm', 'reset', 'turtle', 'pause', 'stop', 'mode-title', 'mode-copy', 'flight-status',
  'input-status', 'field-status', 'mode-extra', 'pitch', 'roll', 'heading']) ui[id] = $(id);
let relay, relayStatus, relayVariant = 'cross', relayPlayers = 2, relayDuration = 60, obstacleLayout='highlow', obstacleCount=8;
const relayBestKey = () => editionKey('gate-relay-best-' + relayPlayers + '-' + relayVariant + '-' + relayDuration + (relayVariant==='obstacles' ? '-'+obstacleLayout+'-'+obstacleCount : ''));
let relayBest = 0;
// Main menu must not wait for WebGL or the renderer's large module graph.
let view, viewModule, viewTask, viewFailed=false;
function preloadView() {
  if (!viewModule) viewModule=import('./view.js');
  return viewModule;
}
function ensureView() {
  if (view || viewTask || viewFailed || groupCount)return viewTask;
  viewTask=preloadView().then(({createView})=>{
    view=createView($('stage'));
    view.quality(controls.quality);view.shake(controls.shake);view.mode(camera);
    replay.setView(view);
  }).catch(error=>{
    viewFailed=true;
    $('webgl-fallback').hidden=false;
    endModePaint();
    console.error('WebGL setup:',error);
  });
  return viewTask;
}
const audio = makeAudio(controls);
let localeStorage;
try { localeStorage = globalThis.localStorage; } catch {}
const locale = createLocale({storage:localeStorage});
const voice = createVoiceCue(controls,{storage:localeStorage});
let selectedLevel = Number(read(editionKey('level'), 1)) || 1;
selectedLevel = Math.min(levels.length, Math.max(1, selectedLevel));
let mode = 'free';
let local;
let quickRun;
let remote;
let remoteId;
let toastUntil = 0;
let ruleNoticeUntil = 0;
let seen = 0;
let eventScope = '';
let persisted = 0;
let records = groupSeat ? [] : read(editionKey(schoolDevice?'device-challenges':edition==='league'?'personal-challenges':'scores'), []);
if(!Array.isArray(records)) records=[];
let previousTrace;
let remoteSummary;
let remoteFull;
const remoteClips = new Map();
const traceRequests = new Map();
let requestCount = 0;
let resultSaved = false;
let lastTrialSample = -1;
let trainingPath = [];
let camera = initialCamera;
let partnerCamera = initialCamera;
let cameraBeforeReplay;
let accumulator = 0;
let last = performance.now();
let lastHud = 0;
let lastDraw = 0;
let controllerSignature;
let armLearning;
let calibrationState;
let localPausedBeforeReplay = false;
let timing = {};
const input = makeInput(controls, action, saveControls, groupSeat);
let latestPilotInput = [{},{}];
let livePadHint = read('live-pad-hint', false);
$('controller-hud-toggle').setAttribute('aria-pressed', String(livePadHint));
$('controller-hud-toggle').onclick = () => {
  livePadHint = !livePadHint;
  store('live-pad-hint',livePadHint);
  $('controller-hud-toggle').setAttribute('aria-pressed',String(livePadHint));
};
const onlineMotion = createOnlineMotion();
const touchToggle = $('touch-toggle');
const touchHelp = $('touch-help');
const touchDevice = matchMedia('(any-pointer: coarse)');
let touchPreference = read('touch-enabled', true);
function updateTouch(available = true) {
  const supported = !groupSeat && (touchDevice.matches || navigator.maxTouchPoints > 0);
  const enabled = supported && touchPreference;
  touchToggle.hidden = !supported;
  touchToggle.setAttribute('aria-pressed', String(enabled));
  touchHelp.hidden = !enabled || !available;
  if (enabled && available) {
    setText(touchHelp, isShared() ? '兩位玩家在各自畫面內的左右半邊拖曳搖桿。' :
      camera === 'orbit' ? '切換至飛行視角即可使用搖桿。' :
      controls.stickMode === 1 ? '在球場左右各按住拖曳。左：俯仰／偏航，右：油門／滾轉。' :
        '在球場左右各按住拖曳。左：油門／偏航，右：俯仰／滾轉。');
  }
  input.enableTouch(enabled && available && camera !== 'orbit');
}
touchDevice.addEventListener('change', () => updateHud(performance.now()));
touchToggle.onclick = () => {
  touchPreference = !touchPreference;
  store('touch-enabled', touchPreference);
  updateHud(performance.now());
  touchToggle.blur();
};
const replay = makeReplay(view, () => {
  if (cameraBeforeReplay === undefined) {
    cameraBeforeReplay = camera;
    localPausedBeforeReplay = local.paused;
  }
  if (mode !== 'lan') local.paused = true;
  for (const popup of document.querySelectorAll('dialog[open]')) popup.close();
  if(mainMenu?.open){mainMenu.hide();ensureView();}
  changeCamera('sideline');
  $('replay-controls').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}, () => {
  if (local && mode !== 'lan') local.paused = localPausedBeforeReplay;
  changeCamera(cameraBeforeReplay ?? initialCamera);
  cameraBeforeReplay = undefined;
});

if (document.body.hasAttribute('data-device-licenses')) {
  $('device-button').hidden = true; // Sales binding is shown in the authorized host status instead.
} else {
  mountDevice(document, () => localStorage);
}

const lan = makeLan(state => {
  if (!state) {
    remote = undefined;
    remoteId = undefined;
    onlineMotion.reset();
    if(mode==='lan') returnToMenu({leaveRoom:false});
    // A delayed room reset must never overwrite a newly selected local mode.
    return;
  }
  const first = remoteId !== state.id;
  remote = state;
  remoteId = state.id;
  onlineMotion.receive(state, performance.now());
  if (first && state.phase !== 'finished') {
    input.shared(false);
    if (replay.active) replay.stop();
    mode = 'lan';
    mainMenu?.hide();
    remoteSummary = undefined;
    remoteFull = undefined;
    remoteClips.clear();
    traceRequests.clear();
    local.paused = true;
    seen = 0;
    syncTabs();
    changeCamera(initialCamera);
    renderMode();
    beginModePaint();
    $('lan-dialog').close();
  }
}, message => {
  if (message.type === 'summary') {
    remoteSummary = message.trace;
    if ($('replay-dialog').open) renderGoals();
  }
  if (message.type !== 'trace') return;
  if (message.trace.matchId !== remoteId) return;
  if (message.full) remoteFull = message.trace;
  else if (message.trace.goals[0]) remoteClips.set(message.trace.goals[0].goalId, message.trace);
  if (message.trace.samples.length && (message.full || remote?.phase !== 'finished')) {
    previousTrace = message.full ? message.trace : mergeRoomClips();
    saveSessionTrace(previousTrace).catch(() => {});
  }
  const job = traceRequests.get(message.requestId);
  traceRequests.delete(message.requestId);
  if (job) job(message.trace);
}, () => options, controls, role => {playRoleAnnouncement(role ?? 'spectator');});

function changeCamera(name) {
  camera = name;
  $('camera').value = name;
  syncGoalFullscreen();
  $('camera').querySelector('option[value=orbit]').disabled = isShared();
  $('stage').toggleAttribute('data-orbit-camera', name === 'orbit');
  view?.mode(name);
  input.enableTouch(false);
}
const goalFullscreen=$('goal-fullscreen');
const goalCockpit=goalFullscreen.closest('.cockpit');
function syncGoalFullscreen() {
  const active=document.fullscreenElement===goalCockpit || goalCockpit.classList.contains('fit-screen');
  goalFullscreen.hidden=!active && $('camera').value!=='goal';
  setText(goalFullscreen,active?'離開全螢幕':'全螢幕');
}
goalFullscreen.onclick=async ()=>{
  if(document.fullscreenElement===goalCockpit) await document.exitFullscreen();
  else if(goalCockpit.classList.contains('fit-screen')) goalCockpit.classList.remove('fit-screen');
  else if(goalCockpit.requestFullscreen) {
    try { await goalCockpit.requestFullscreen(); }
    catch { goalCockpit.classList.add('fit-screen'); }
  } else goalCockpit.classList.add('fit-screen');
  syncGoalFullscreen();
};
document.addEventListener('fullscreenchange',syncGoalFullscreen);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && goalCockpit.classList.contains('fit-screen')){
    event.stopImmediatePropagation();
    goalCockpit.classList.remove('fit-screen');
    syncGoalFullscreen();
  }
},true);
$('camera').onchange = () => changeCamera($('camera').value);
$('camera-p2').onchange = () => {
  partnerCamera = $('camera-p2').value;
  view?.mode(camera);
};

function syncTabs() {
  const state = stateNow();
  document.body.toggleAttribute('data-solo-brush', Boolean(state?.soloBrush));
  document.body.toggleAttribute('data-duel-brush', Boolean(state?.duelBrush));
  document.body.toggleAttribute('data-quick', mode === 'quick');
  document.body.toggleAttribute('data-fun-split', (mode === 'relay' || mode === 'brush') && isShared());
  for (const node of document.querySelectorAll('[data-mode]')) {
    node.setAttribute('aria-pressed', String(node.dataset.mode === mode || (node.dataset.mode === 'relay' && mode === 'brush')));
  }
  document.querySelector('[data-mode-entry=lan]').setAttribute('aria-pressed', String(mode === 'lan'));
  mainMenu?.updateMode(mode);
}
function endModePaint(complete=false) {
  if(complete&&modeLoading&&mode==='quick'&&!groupSeat&&quickRun)quickRun.deadline+=Math.max(0,Date.now()-modeLoadStarted);
  modeLoading=false; modePaintFrames=0;
  $('stage').removeAttribute('data-mode-loading');
  if(modeLoadingOverlay)modeLoadingOverlay.hidden=true;
}
function beginModePaint() {
  if(viewFailed || groupSeat || groupCount || mainMenu?.open)return;
  modeLoading=true; modeLoadStarted=Date.now();modePaintFrames=2; accumulator=0;
  if(!modeLoadingOverlay){
    modeLoadingOverlay=make('div');
    modeLoadingOverlay.id='mode-loading-overlay';
    modeLoadingOverlay.setAttribute('role','status');
    modeLoadingOverlay.setAttribute('aria-live','polite');
    $('stage').append(modeLoadingOverlay);
  }
  setText(modeLoadingOverlay,ui['mode-title'].textContent);
  const hint=make('small');setText(hint,'載入場地…');modeLoadingOverlay.append(hint);
  modeLoadingOverlay.hidden=false;
  $('stage').setAttribute('data-mode-loading','');
}
function openMode(value, {keepMenu=false}={}) {
  // Group iframe initially renders a frozen preview; only parent may start it.
  if (quickSeatWaiting() && local) return;
  const entering=!keepMenu&&(mainMenu?.open || value!==mode);
  if(!keepMenu)mainMenu?.hide();
  if(keepMenu)endModePaint();
  input.clear();
  if (replay.active) replay.stop();
  if (local?.trace?.goals.length) {
    previousTrace = local.trace;
    saveSessionTrace(previousTrace).catch(() => {});
  }
  mode = value === 'relay' && relayVariant === 'brush' ? 'brush' : value;
  runLearner = canManageClassroom && mode==='training' ? selectedLearner(classroom) : null;
  const runAssignment=$('learning-run-assignment');
  runAssignment.hidden=!(canManageClassroom&&mode==='training');
  runAssignment.textContent=runLearner?locale.translate('本次練習學員')+' · '+runLearner.student:locale.translate('個人練習（不列入班級）');
  relayBest = Math.max(0, Number(read(relayBestKey(), 0)) || 0);
  relay = mode === 'relay' ? { ...newRelay(), duration:relayDuration, remaining:relayDuration, solo:relayPlayers===1, obstacles:relayVariant==='obstacles', survival:relayVariant==='survival'?newSurvival():null, points:[0,0], penalties:[0,0], contact:[false,false], ready:3, go:0 } : null;
  if(relay?.obstacles){relay.trainingCourse=Array.from({length:relay.solo?1:2},(_,i)=>buildObstacleCourse(obstacleLayout,obstacleCount,i));relay.finishTime=[null,null];}
  if (mode === 'lan' && remote) {
    input.shared(false);
    changeCamera(initialCamera);
    renderMode();
    syncTabs();
    if(entering)beginModePaint();
    return;
  }
  const settings = {
    height: options.height, setSeconds: options.setSeconds, breakSeconds: options.breakSeconds,
    brushSeconds: mode === 'brush' ? relayDuration : options.brushSeconds,
    duelBrush: mode === 'brush' ? relayPlayers === 2 : options.duelBrush,
  };
  local = mode === 'quick' ? makeQuickPhase() : gameCreate({ mode, level: selectedLevel, profileId: mode === 'match' ? options.profileId : 'course-3v3',
    pilotRole: options.pilotRole, matchKind: options.matchKind, relaySolo: relay?.solo && !relay.survival, relayCourse:relay?.trainingCourse, controls, course, settings, difficulty: options.difficulty,
    attackLevel: options.attackLevel, defenseLevel: options.defenseLevel,
  });
  if(relay?.survival && relay.solo) local.drones[1].armed=true;
  timing = {};
  accumulator = 0;
  resultSaved = false;
  persisted = 0;
  seen = 0;
  eventScope = '';
  trainingPath = [];
  lastTrialSample = -1;
  input.shared(isShared());
  syncTabs();
  partnerCamera = initialCamera;
  $('camera-p2').value = partnerCamera;
  changeCamera(local.practice?.camera ?? initialCamera);
  renderMode();
  updateHud(performance.now());
  if(entering)beginModePaint();
}

function returnToMenu({leaveRoom=true}={}){
  if(groupSeat)return;
  if(leaveRoom&&(mode==='lan'||lan.inRoom)){
    lan.leave();
    if(mainMenu?.open)return;
  }
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  if(document.fullscreenElement===goalCockpit)document.exitFullscreen?.().catch(()=>{});
  goalCockpit.classList.remove('fit-screen');
  input.clear();voice.stop();
  openMode('free',{keepMenu:true});
  if(mainMenu){local.paused=true;mainMenu.show();}
}
function isShared() { return (mode === 'brush' && local?.duelBrush) || (mode === 'relay' && !relay?.solo) || mode === 'match' && local?.matchKind !== 'solo'; }

function makeQuickPhase() {
  return createQuickGame(quickRun.phase, controls, {attackLevel:options.attackLevel,defenseLevel:options.defenseLevel});
}

function startQuick(sharedStartAt) {
  if (quickSeatWaiting()) return;
  if (!groupSeat && openQuickGroup(Number($('quick-players').value))) return;
  $('quick-dialog').close();
  quickRun = newQuickExperience(groupSeat && Number.isFinite(sharedStartAt) ? sharedStartAt : Date.now());
  openMode('quick');
  $('stage').focus({ preventScroll: true });
}

function advanceQuick() {
  if (quickRun.finished) return;
  const training = local.training;
  const now = Date.now();
  const passed = Boolean(training?.result && training.stage === training.level.stages.length);
  if (now < quickRun.deadline && !passed) return;
  const previousPhase = quickRun.phase;
  const result = local.match ? [...local.score] : passed;
  if (!advanceQuickExperience(quickRun, now, result)) return;
  toastUntil = 0;
  ui['event-toast'].hidden = true;
  if (quickRun.finished) {
    local.phase = 'finished';
    for (const drone of local.drones) drone.armed = false;
    const practiced = quickRun.outcomes.slice(0, quickControlCount).filter(Boolean).length;
    const [scorePassed, defensePassed, brushScore, matchScore] = quickRun.outcomes.slice(quickControlCount);
    const matchResult = !matchScore ? '未進行' : matchScore[0] === matchScore[1] ? '平手' :
      matchScore[0] > matchScore[1] ? '紅隊獲勝' : '藍隊獲勝';
    $('quick-outcomes').replaceChildren(
      make('li', '操控練習 · 完成 ' + practiced + '／' + quickControlCount + ' 項'),
      make('li', '得分練習 · ' + (scorePassed ? '完成' : '時間到')),
      make('li', '防守練習 · ' + (defensePassed ? '完成' : '時間到')),
      make('li', '刷分賽 · ' + (brushScore ? brushScore[0] + ' 分' : '未進行')),
      make('li', 'AI 對戰 · ' + (matchScore ? matchScore.join(' : ') + ' · ' : '') + matchResult),
    );
    $('pause-dialog').close();
    $('quick-result').hidden = false;
    if (!document.querySelector('dialog[open]')) $('quick-result-title').focus({ preventScroll: true });
  } else {
    if (quickRun.phase !== previousPhase) {
      local = makeQuickPhase();
      persisted = 0;
      changeCamera(initialCamera);
    }
    accumulator = 0;
    if (quickRun.briefing) $('pause-dialog').close();
    local.paused = quickRun.briefing || $('pause-dialog').open;
    if (local.match && !quickRun.briefing) audio.sound('start', local.id);
  }
  input.clear();
  updateHud(performance.now());
  if (passed && quickPhases[previousPhase].exercise === 'score') showToast('得分練習完成 · 已穿門得分');
  if (passed && quickPhases[previousPhase].exercise === 'defend') showToast('防守練習完成 · 已攔截藍隊得分手');
}

function restartCurrent() {
  if (mode === 'lan') return;
  if (mode === 'quick') {
    advanceQuick();
    if (quickRun.finished || quickRun.briefing) return;
    const fresh = makeQuickPhase();
    if (local.training) local = fresh;
    else local.drones[0] = fresh.drones[0];
    input.clear();
    $('stage').focus({ preventScroll: true });
    updateHud(performance.now());
    return;
  }
  openMode(mode);
}

function playSurvivalItem(player,id) {
  if(!relay?.survival||replay.active||local.paused||document.querySelector('dialog[open]'))return;
  if(useSurvivalItem(relay,local.drones,player,id)) {
    showToast(relay.survival.message);
    updateHud(performance.now());
  }
}
document.addEventListener('keydown',event=>{
  if(!relay?.survival||document.querySelector('dialog[open]')||event.metaKey||event.ctrlKey||event.altKey||event.target?.matches?.('input,textarea,select,[contenteditable]'))return;
  const bindings={Digit1:[0,'shield'],Digit2:[0,'burst'],Digit3:[0,'pulse'],
    Digit7:[1,'shield'],Digit8:[1,'burst'],Digit9:[1,'pulse']};
  const use=bindings[event.code];
  if(!use||relay.solo&&use[0]===1)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if(!event.repeat)playSurvivalItem(...use);
},true);
function action(name, player = 1, desiredArmed) {
  if(mainMenu?.open || modeLoading || quickSeatWaiting())return;
  if (name === 'arm' && typeof desiredArmed === 'boolean') {
    const state = stateNow();
    const drone = state.drones.find(drone => drone.id === (player === 2 ? secondPilotId : ownNow()));
    if (!drone || drone.armed === desiredArmed) return;
  }
  audio.enable();
  if (Object.hasOwn(survivalItems,name)) {
    if (!relay?.solo || player === 1) playSurvivalItem(player-1,name);
    return;
  }
  if (name === 'camera') {
    changeCamera(cameras[(cameras.indexOf(camera) + 1) % cameras.length]);
    return;
  }
  if (mode === 'quick' && quickRun.briefing) return;
  if (name === 'pause') {
    if (mode === 'lan') { openDialog('lan-dialog'); return; }
    openDialog('pause-dialog');
    return;
  }
  if (name === 'reset') {
    restartCurrent();
    return;
  }
  if (replay.active||relay?.survival&&relay.finished) return;
  if (mode === 'lan') lan.act(name);
  else doAction(local, player === 2 ? secondPilotId : local.pilotId, name);
}

function setText(node, value) { locale.setText(node, value); }
function showToast(message, now = performance.now(), keep = 2600) {
  setText(ui['event-toast'], message);
  ui['event-toast'].hidden = false;
  toastUntil = now + keep;
}
const clock = n => {
  const sec = Math.max(0, Math.floor(n + .0001));
  return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
};
const deg = radians => Math.round(radians * 180 / Math.PI) + '°';
const phaseName = phase => ({ countdown: '倒數起飛', break: '局間休息', penalty: 'Penalty Shot',
  golden: '黃金進球', finished: '完賽', inspection: '起飛前巡檢' })[phase];
function stateNow() { return mode === 'lan' ? remote ?? local : local; }
function ownNow() { return mode === 'lan' ? lan.id : local.pilotId; }

function events(state, own, now) {
  if (eventScope !== state.id) { eventScope = state.id; seen = 0; ruleNoticeUntil = 0; }
  for (const event of state.events) {
    const sequence = Number(event.id.split(':').at(-1));
    if (sequence <= seen) continue;
    seen = sequence;
    switch (event.type) {
      case 'goal': {
        const scorerReturns = state.blocked?.[event.team] && (state.duelBrush || state.drones.find(d => d.id === own)?.team === event.team);
        if(!voice.cue(scorerReturns ? 'goalHome' : 'goal', event.id,{onFallback:()=>audio.sound('goal',event.id)}))audio.sound('goal', event.id);
        if (mode === 'lan' && $('replay-dialog').open) renderGoals();
        if (state.brushSeconds) break;
        showToast((state.teamNames ?? TEAM_NAMES)[event.team] + '進球！' +
          (event.score && mode !== 'training' ? '　' + event.score.join(' : ') : ''), now);
        break;
      }
      case 'foul': if(!voice.cue('foul',event.id,{onFallback:()=>audio.sound('penalty',event.id)}))audio.sound('penalty',event.id);showToast((state.teamNames ?? TEAM_NAMES)[event.team] + '｜' + event.reason, now, 3500); ruleNoticeUntil = now + 3500; break;
      case 'return':
        if (state.duelBrush || state.drones.find(d => d.id === own)?.team === event.team) {
          if(!voice.cue('returned', event.id,{onFallback:()=>audio.sound('return',event.id)}))audio.sound('return', event.id);
        }
        showToast((state.teamNames ?? TEAM_NAMES)[event.team] + '已回半場，可以再次進攻', now); break;
      case 'collision':
        if (event.player === own) { view?.bump(); showToast('碰撞 · 放慢速度並離開障礙', now, 1400); }
        break;
      case 'turtle':
        if (event.player === own) showToast('已啟動翻正，完成後再解鎖', now);
        break;
      case 'start': audio.sound('start', event.id); showToast('哨音已響，可以起飛', now); break;
      case 'penalty': audio.sound('penalty', event.id); if(now>=ruleNoticeUntil) showToast(event.kind==='shootout'?
        (state.teamNames ?? TEAM_NAMES)[event.team] + '點球進攻 · 10 秒':
        (state.teamNames ?? TEAM_NAMES)[event.team] + '獲得 10 秒罰球', now); break;
      case 'penaltyRetake': showToast('防守犯規 · 重踢10秒點球',now,3500);ruleNoticeUntil=now+3500;break;
      case 'shootoutStart': showToast('平手 · 進入點球決勝',now);break;
      case 'shootoutGoal': if(!voice.cue('goal',event.id,{onFallback:()=>audio.sound('goal',event.id)}))audio.sound('goal',event.id);break;
      case 'setEnd': audio.sound('setEnd', event.id); showToast('本局由' + (state.teamNames ?? TEAM_NAMES)[event.team] + '獲勝', now); break;
      case 'finished': {
        audio.sound('finished', event.id);
        if (!state.brushSeconds) showToast(event.team === null ? '比賽平手' :
          (state.teamNames ?? TEAM_NAMES)[event.team] + '贏得比賽', now, 8000);
        if (mode === 'lan') lan.requestTrace();
        break;
      }
      default: break;
    }
  }
}

function titleForState(state) {
  if (state.paused && !replay.active) return '已暫停';
  if (state.phase === 'inspection') return '先完成起飛前巡檢';
  if (state.phase === 'countdown') return '準備起飛　' + Math.ceil(state.remaining);
  if (state.phase === 'break') return '局間休息　' + clock(Math.ceil(state.remaining)) + '　' + state.score.join(' : ');
  if (state.phase === 'finished') {
    if (state.soloBrush) return '挑戰完成 · ' + state.score[0] + ' 分';
    const winner = state.wins[0] > state.wins[1] ? 0 : 1;
    if (state.attackDuel) return state.teamNames[winner] + '獲勝　' + state.score.join(' : ');
    if (state.brushSeconds) {
      const names = state.duelBrush ? pilotNames : state.teamNames ?? TEAM_NAMES;
      const result = state.score[0] === state.score[1] ? '平手' : names[winner] + ' 獲勝';
      return result + '　' + state.score.join(' : ');
    }
    return (state.teamNames ?? TEAM_NAMES)[winner] + '獲勝　' + state.wins.join(' : ');
  }
  if(state.phase==='penalty'&&state.penalty?.kind==='shootout')return '點球決勝 · 第 '+state.shootout.round+' 輪 · '+(state.teamNames??TEAM_NAMES)[state.penalty.team]+'進攻　'+Math.ceil(state.penalty.lasts)+' 秒';
  if (state.phase === 'penalty') return (state.teamNames ?? TEAM_NAMES)[state.penalty.team] + '罰球　' + Math.ceil(state.penalty.lasts);
  if (state.phase === 'golden') return '黃金進球';
  return '';
}

function updateHud(now) {
  const state = stateNow();
  const waiting = quickSeatWaiting();
  const own = ownNow();
  const player = state.drones.find(drone => drone.id === own);
  const training = mode === 'training' ? local.training : null;
  const soloBrush = state.soloBrush;
  const teamNames = state.duelBrush ? pilotNames : state.teamNames ?? TEAM_NAMES;
  const returnNotice = $('return-notice');
  const pendingReturn = replay.active || state.mode === 'relay' ? [] : returnReminderTeams(state);
  returnNotice.hidden = pendingReturn.length === 0;
  setText($('return-notice-teams'), pendingReturn.map(team => teamNames[team]).join(' / '));
  setText($('return-notice-copy'), state.brushSeconds ? '回到己方半場後才能再次得分' : '得分手繞過球門、全隊回到己方半場後才能再進攻');
  setText(ui['red-team'], mode === 'relay' ? relay.survival ? '玩家 1 損傷' : relay.solo ? '得分' : '玩家 1' : soloBrush ? '進球' : teamNames[0]);
  setText(ui['blue-team'], relay ? relay.survival ? (relay.solo?'電腦 損傷':'玩家 2 損傷') : relay.solo ? '碰撞' : '玩家 2' : teamNames[1]);
  setText(ui['red-score'], relay?.survival ? relay.survival.seats[0].damage+'%' : String(relay ? relayNet(relay,0) : state.score[0]).padStart(2, '0'));
  setText(ui['blue-score'], relay?.survival ? relay.survival.seats[1].damage+'%' : String(relay ? relay.solo ? relay.penalties[0] : relayNet(relay,1) : state.score[1]).padStart(2, '0'));
  const competitive = state.match || mode === 'lan';
  const remaining = mode === 'lan' ? state.remaining : state.penalty?.lasts ?? state.remaining;
  const timerLabel = state.shootout?'點球決勝 · '+state.shootout.score.join(' : '):phaseName(state.phase) ?? (state.brushSeconds ? '刷分賽 · 剩餘時間' : state.attackDuel ? '攻防 · 剩餘時間' : competitive ? 'SET ' + state.setNumber + ' · 局勝 ' +
    state.wins.join('–') : training ? '訓練剩餘' : '飛行時間');
  const timerValue = competitive || state.phase === 'countdown' ? Math.ceil(Math.max(0, remaining ?? 0)) :
    training ? Math.ceil(Math.max(0, training.level.limit * training.settings.timeScale - training.elapsed)) : state.time;
  const quick = mode === 'quick';
  const briefing = quick && quickRun.briefing;
  const quickSeconds = quick ? Math.ceil(quickRemaining(quickRun, Date.now()) / 1000) : 0;
  setText(ui['time-label'], waiting ? '等待全員開始' : quick ? briefing ? '準備開始' : state.match ? '比賽剩餘' : '練習剩餘' : timerLabel);
  setText(ui.clock, clock(relay ? Math.ceil(relay.remaining) : quick ? quickSeconds : mode === 'brush' && state.phase === 'countdown' ? state.brushSeconds : timerValue));
  const countdown = $('relay-countdown');
  const sharedClock = isShared() && !replay.active;
  const relayReady = Boolean(relay && relay.ready > 0 && relay.ready < 3);
  const starting = relay ? relayReady || relay.go > 0 : state.phase === 'countdown';
  const funSplit = sharedClock && (mode === 'relay' || mode === 'brush');
  const brushOutcome = funSplit && mode === 'brush' && state.phase === 'finished';
  countdown.hidden = relay || funSplit ? !starting : !sharedClock;
  countdown.classList.toggle('is-clock', !starting);
  countdown.setAttribute('aria-live', starting ? 'polite' : 'off');
  ui.clock.closest('.timebox').classList.toggle('clock-in-divider', sharedClock && !funSplit);
  if (!countdown.hidden) {
    setText(countdown, !starting ? ui.clock.textContent : relay ?
      relayReady ? String(Math.ceil(relay.ready)) : '開始！' : String(Math.max(1, Math.ceil(state.remaining))));
  }
  if (mode === 'brush') setText(ui['time-label'], starting ? '準備開始' : '剩餘時間');
  if (mode === 'brush') {
    if (brushOutcome) {
      const [first, second] = state.score;
      setText($('relay-result-title'), first === second ? '平手' : (first > second ? '玩家 1' : '玩家 2') + ' 獲勝');
      setText($('relay-result-score'), first + ' : ' + second);
    }
    $('relay-result').hidden = !brushOutcome;
  }
  if (relay && relayStatus) {
    setText(ui['time-label'], '剩餘時間');
    const outcome = relay.finished ? relayResult(relay) : null;
    if(outcome){
      setText($('relay-result-title'),outcome.title);
      setText($('relay-result-score'),outcome.score);
    }
    $('relay-result').hidden = !outcome;
    const count=relay.trainingCourse?.[0]?.length??4;
    const next=relay.points.slice(0,relay.solo?1:2).map((n,i)=>(relay.solo?'':'P'+(i+1)+' ')+(relay.trainingCourse?Math.min(n,count):n%4+1)+'／'+count).join(' · ');
    const headline=relayReady ? (relay.solo?'準備就緒':'雙方準備就緒') : outcome?.title ?? (relay.started ?
      (relay.trainingCourse?'通過球門：':'下一環：')+next : relay.solo ? '解鎖馬達後開始計時' : '兩位玩家都解鎖馬達後開始計時');
    if(relay.survival){
      setText(relayStatus,outcome?.title ?? (relay.started ? relay.survival.message || '損傷先到 100% 者出局' : headline));
      for(const node of $('survival-controls').querySelectorAll('[data-item]')){
       const i=Number(node.dataset.player), id=node.dataset.item;
       const seat=relay.survival.seats[i];
       const remaining=id==='shield'&&seat.guard>0?Math.ceil(seat.guard)+' 秒':id==='pulse'?'∞':seat[id];
       setText(node.querySelector('span'),survivalItems[id].label+' '+remaining);
       node.disabled = !relay.started || relay.finished || !local.drones[i]?.armed || seat[id]===0 || seat.cooldown>0;
      }
    }else setText(relayStatus,headline+'｜'+(relay.obstacles?(relay.trainingCourse?'撞框扣分 ':'碰障礙扣分 ')+relay.penalties.slice(0,relay.solo?1:2).join(' : ')+'｜':'')+'本機最高 '+relayBest+' 分');
    if(relay.trainingCourse)for(const item of $('relay-controls').querySelectorAll('[data-course-seat]')){
      const seat=Number(item.dataset.courseSeat),total=relay.trainingCourse[seat].length,value=Math.min(relay.points[seat],total);
      item.querySelector('progress').value=value;
      setText(item.querySelector('.obstacle-race-count'),value+' / '+total);
      setText(item.querySelector('.obstacle-race-label'),(relay.solo?'':'P'+(seat+1)+' · ')+locale.translate('通過球門：'));
      item.querySelector('progress').setAttribute('aria-label',item.querySelector('.obstacle-race-label').textContent);
      item.dataset.complete=String(value===total);
    }
  }
  $('quick-guide').hidden = $('quick-stick-demo').hidden = !quick || briefing || quickRun.finished;
  $('quick-briefing').hidden = !briefing;
  if (briefing) {
    const phase = quickPhases[quickRun.phase];
    const previous = phase.mode === 'match' ? '刷分賽結束。' :
      quickRun.outcomes[quickRun.phase - 1] ? '防守練習已完成。' : '防守練習時間到。';
    setText($('quick-briefing-title'), '接下來 · ' + phase.title);
    setText($('quick-briefing-text'), previous + phase.briefing);
    setText($('quick-briefing-count'), quickSeconds);
  }
  const brushStatus = $('brush-status');
  brushStatus.hidden = quick || !soloBrush;
  if (soloBrush && !quick) {
    setText(brushStatus, state.phase === 'finished' ? mode === 'lan' ? '返回房間可再挑戰' : '按重設再挑戰一次' :
      state.phase === 'countdown' ? '等待哨音' :
      !player ? '觀戰中' :
      player?.flipped ? '翻覆，請落地後翻正' :
      player?.recovering ? '翻正中' :
      state.blocked[0] ? '已進球，回到己方半場再攻' :
      player?.armed ? '對準門心直線過門' : '解鎖後起飛，門心高 2 m');
  }
  const role = player ? (player.team ? '◆ ' : '▲ ') + teamNames[player.team] + ' · ' + ROLE_NAMES[player.role] : '觀戰席';
  const split = isShared() && !replay.active;
  setText(ui['role-tag'], state.duelBrush ? pilotNames[0] + ' · ' + (state.blocked[0] ? '回己方半場' : '得分手') :
    (split ? '玩家 1 · ' : '') + role + (mode === 'lan' && !lan.online ? ' · 重連中' : ''));
  ui['role-tag'].hidden = Boolean(training);
  ui['role-tag'].style.color = player?.team === 1 ? 'var(--blue)' : '';
  setText(ui.altitude, (player?.p.y ?? 0).toFixed(2));
  setText(ui.speed, Math.hypot(...Object.values(player?.v ?? { x: 0, y: 0, z: 0 })).toFixed(2));
  setText(ui.collisions, player?.collisions ?? 0);
  const partner = isShared() ? state.drones.find(drone => drone.id === secondPilotId) : null;
  for (const id of ['camera-p2-panel', 'role-p2', 'telemetry-p2']) $(id).hidden = !split;
  $('shared-hud').hidden = !partner;
  if (partner) {
    setText($('shared-status'), '玩家 2 · ' + (state.duelBrush ? '得分手' : teamNames[partner.team] + ' ' + ROLE_NAMES[partner.role]) +
      ' · 高度 ' + partner.p.y.toFixed(2) + ' m');
    setText($('role-p2'), state.duelBrush ? pilotNames[1] + ' · ' + (state.blocked[1] ? '回己方半場' : '得分手') :
      '玩家 2 · ' + teamNames[partner.team] + ' · ' + ROLE_NAMES[partner.role]);
    $('role-p2').style.color = partner.team === 1 ? 'var(--blue)' : '';
    setText($('altitude-p2'), partner.p.y.toFixed(2));
    setText($('speed-p2'), Math.hypot(...Object.values(partner.v)).toFixed(2));
    setText($('collisions-p2'), partner.collisions);
    setText($('arm-p2'), '玩家 2 ' + (partner.armed ? '上鎖' : '解鎖') + '（' + humanKey(controls.keysP2[8]) + '）');
    setText($('turtle-p2'), '玩家 2 翻正（' + humanKey(controls.keysP2[9]) + '）');
    setText($('stop-p2'), '玩家 2 停槳（' + humanKey(controls.keysP2[10]) + '）');
    $('arm-p2').disabled = !partner.active || partner.flipped || Boolean(partner.recovering) ||
      ['break', 'finished'].includes(state.phase) || state.duelBrush && state.phase === 'countdown' || replay.active;
    $('turtle-p2').disabled = !partner.active || !partner.flipped || replay.active;
    $('stop-p2').disabled = !partner.active || !partner.armed;
    const controllers = [0, 1].map(slot => {
      const { pad, profile } = input.controller(slot);
      return '玩家 ' + (slot + 1) + ' · ' + (pad ? '插槽 ' + (pad.index + 1) + (profile ? '' : ' 待校正') : '鍵盤或觸控');
    });
    setText($('shared-pads'), controllers.join('　'));
  }
  setText(ui.pitch, deg(player?.pitch ?? 0));
  setText(ui.roll, deg(player?.roll ?? 0));
  setText(ui.heading, Math.round((((player?.yaw ?? 0) * 180 / Math.PI) % 360 + 360) % 360) % 360 + '°');
  const nearWall = player && (Math.abs(player.p.x) > state.field.length / 2 - .27 ||
    Math.abs(player.p.z) > state.field.width / 2 - .27 || player.p.y > state.field.height - .27);
  const tipping = training?.tipRemaining > 0;
  const finishedTraining = Boolean(training?.result);
  updateTouch(Boolean(player?.active && !replay.active && !briefing && !finishedTraining &&
    !['inspection', 'break', 'finished'].includes(state.phase)));
  const flightStatus = waiting ? '等待全員開始' : player ? (!player.active ? '暫停上場 · 罰球中' : tipping ? '正在原地翻覆' :
    player.flipped ? '翻覆 · 落地後按 T' : player.recovering ? '翻正中' :
    player.armed ? state.blocked[player.team] ? '回己方半場' : nearWall ? '接近網籠' : '已解鎖' : '待解鎖') : '觀戰';
  setText(ui['flight-status'], flightStatus);
  const armText = locale.translate(player?.armed ? '鎖定馬達 ' : '解鎖馬達 ');
  if (ui.arm.firstChild.nodeValue !== armText) ui.arm.firstChild.nodeValue = armText;
  ui.arm.disabled = waiting || !player?.active || player.flipped || Boolean(player.recovering) || tipping || finishedTraining || briefing ||
    ['inspection', 'break', 'finished'].includes(state.phase) || state.brushSeconds && state.phase === 'countdown' || replay.active;
  ui.turtle.disabled = waiting || !player?.active || !player.flipped || finishedTraining || quick && quickRun.finished || replay.active;
  ui.stop.disabled = waiting || !player?.active || !player.armed || finishedTraining || briefing || replay.active;
  ui.reset.disabled = waiting || mode === 'lan' || briefing || quick && quickRun.finished || replay.active;
  ui.pause.disabled = waiting || briefing;
  const primaryController = input.controller(0);
  renderControllerHint();
  if (quick && !briefing && !quickRun.finished) updateQuickGuide(primaryController);
  const padSource = primaryController.touching ? '觸控雙搖桿' :
    primaryController.pad ? primaryController.profile ? 'ELRS／手把' : '手把待校正' : '鍵盤';
  setText(ui['input-status'], padSource + (mode === 'lan' ? ' · ' +
    (lan.online ? (lan.latency>0?lan.latency+' ms':'延遲量測中') : '離線') : ''));
  $('controller-button').toggleAttribute('data-connected', Boolean(primaryController.profile || input.controller(1).profile));
  if ($('controller-dialog').open) updateControllerPanel();
  setText(ui['field-status'], [state.field.length, state.field.width, state.field.height].join(' × ') + ' m');
  const title = titleForState(state);
  const trainingCountdown = training && state.phase === 'countdown';
  const banner = waiting ? '等待全員開始' : training && (finishedTraining || trainingCountdown || state.phase === 'inspection') ? '' : title;
  ui.banner.hidden = quick || !banner || replay.active;
  setText(ui.banner, banner);
  if (now > toastUntil) ui['event-toast'].hidden = true;
  if (training) {
    $('training-strip').hidden = replay.active;
    $('training-check').hidden = state.phase !== 'inspection';
    $('training-result').hidden = !finishedTraining || replay.active;
    const stage = training.level.stages[training.stage];
    $('training-progress').value = training.stage;
    const step = stage ? (training.stage + 1) + '/' + training.level.stages.length + ' · ' +
      stageLabel(stage) + (stage.seconds ? '　' + training.hold.toFixed(1) + '/' + stage.seconds + ' 秒' : '') : '路線已完成';
    let instruction = step;
    if (trainingCountdown) {
      instruction = title;
    } else if (!training.started && training.takeoffTarget) {
      instruction = '解鎖後垂直起飛，先到 ' + training.takeoffTarget.y + ' m 的提示圈';
    } else if (stage?.type === 'turtle') {
      if (tipping) instruction = '正在原地翻覆';
      else if (player?.recovering) instruction = '翻正中，請等機體恢復直立';
      else instruction = '已翻覆，按 T 或點「翻正」';
    } else if (training.level.startTip && stage?.type === 'point' && !player?.armed) {
      instruction = '已翻正，解鎖後垂直起飛';
    }
    setText($('training-step'), instruction);
    if (training.result && !resultSaved) saveResult(training);
  }
  const setsText = state.sets?.length ? state.sets.map((score, index) =>
    'Set ' + (index + 1) + ' ' + score.join(' : ')+(state.setShootouts?.[index]?' · '+locale.translate('點球')+' '+state.setShootouts[index].score.join(' : '):'')).join('　') : '';
  if (timing.sets) setText(timing.sets, setsText);
  if (timing.penalties) setText(timing.penalties, '犯規 ' + (state.penalties ?? [0, 0]).join(' : '));
  if (timing.analysis) timing.analysis.hidden = !state.trace?.goals.length && !state.traceGoals?.length;
}

function updateQuickGuide(controller) {
  const phase = quickPhases[quickRun.phase];
  const pilot = local.drones[0];
  const demo=adaptiveQuickCue(local,quickRun.phase);
  const holdPosition=demo.direction==='center';
  const recovering = pilot.flipped || Boolean(pilot.recovering);
  setText($('quick-phase-title'), local.match ? phase.title + ' · 1 分鐘' : phase.exercise ? phase.title :
    '操控 ' + (quickRun.phase + 1) + '/' + quickControlCount + ' · ' + phase.title);
  setText($('quick-prompt'), pilot.flipped ? '已翻覆。等無人機落地後按「翻正」，再解鎖馬達。' :
    pilot.recovering ? '正在翻正，機體恢復直立後再解鎖。' :
    !pilot.armed ? '按「解鎖馬達」或空白鍵，再照下方示範操作。' :
    demo.text);
  const touch = touchPreference && (touchDevice.matches || navigator.maxTouchPoints > 0);
  const side = holdPosition ? null : cueStick(demo.axis, controls.stickMode);
  const direction = { up: '上', down: '下', left: '左', right: '右' }[demo.direction];
  const stick = side === 'left' ? '左搖桿' : '右搖桿';
  const axisName={throttle:'油門',pitch:'俯仰',roll:'滾轉',yaw:'偏航'}[demo.axis];
  const instruction = holdPosition ? '雙桿回中央' : axisName+' · '+stick + '向' + direction + '輕推，再回中央';
  setText($('quick-input-help'), recovering || holdPosition ? '' : controller.profile || touch ? 'Mode ' + controls.stickMode :
    (pilot.armed ? '' : 'Space 解鎖 · ') + (phase.exercise === 'defend' ? '短按 ' : '按 ') +
    humanKey(controls.keys[demo.key]) + '，到位前放開');
  setText($('quick-stick-instruction'), recovering || holdPosition ? '雙桿回中央' : instruction);
  for (const slot of ['left', 'right']) {
    const node = $('quick-stick-' + slot);
    const motion = !recovering && !holdPosition && slot === side ? demo.direction : '';
    if (node.dataset.motion !== motion) node.dataset.motion = motion;
  }
  const score = $('quick-score');
  score.hidden = !local.match;
  if (local.match) setText(score, local.soloBrush ? '進球 ' + local.score[0] : '紅 ' + local.score[0] + ' · 藍 ' + local.score[1]);
}

function renderControllerHint() {
  const list = $('controller-hud-live');
  const seats = isShared() ? 2 : 1;
  const statuses = Array.from({length:seats},(_,slot)=>{
    const {pad,profile} = input.controller(slot);
    return (seats>1?'P'+(slot+1)+' ':'')+(pad ? profile?'已連接':'待校正':groupSeat?'離線':'鍵盤');
  });
  setText($('controller-hud-label'),statuses.join(' · '));
  $('controller-hud-toggle').classList.toggle('connected',Boolean(input.controller(0).profile));
  list.hidden=!livePadHint;
  if(!livePadHint)return;
  setText(list,Array.from({length:seats},(_,slot)=>{
    const values=latestPilotInput[slot]||{};
    const motion=['throttle','yaw','pitch','roll'].map((key,i)=>['油','偏','俯','滾'][i]+' '+Math.round(100*(values[key]||0))+'%').join('　');
    return (seats>1?'P'+(slot+1)+'　':'')+motion;
  }).join('\n'));
}

function optionMenu(label, values, selected, run, id) {
  const slot = make('label', label);
  const select = make('select', '', id ? { id } : {});
  for (const [value, text] of values) select.append(make('option', text, { value: String(value) }));
  select.value = String(selected);
  select.onchange = () => run(select.value);
  slot.append(select);
  return slot;
}

function saveOptions() { store(editionKey('match-options'), options); }
function matchOptions(target, includeSize = false) {
  const items = [];
  if (includeSize) items.push(optionMenu('隊伍大小', [[3, '3v3'], [5, '5v5']], 3,
    value => lan.size(Number(value)), 'room-size'),
  optionMenu('賽制', matchFormats, 0, value => lan.brush(Number(value)), 'room-brush'));
  items.push(
    optionMenu('規則設定', Object.entries(profiles).filter(([id]) => id !== 'duel-1v1').map(([id, profile]) => [id, profile.name]),
      options.profileId, value => { options.profileId = value; saveOptions(); }),
    ...(!includeSize ? [
      optionMenu('AI 進攻強度', aiLevels, options.attackLevel, value => { options.attackLevel = aiLevel(value); saveOptions(); }),
      optionMenu('AI 防守強度', aiLevels, options.defenseLevel, value => { options.defenseLevel = aiLevel(value); saveOptions(); }),
    ] : []),
    optionMenu('每局時間', [...(includeSize ? [] : [[60,'1 分鐘快打']]), [120,'2 分鐘'], [180,'3 分鐘'], [240,'4 分鐘'], [300,'5 分鐘']],
      includeSize && options.setSeconds === 60 ? 180 : options.setSeconds, value => { options.setSeconds = Number(value); saveOptions(); }),
    optionMenu('局間休息', [[120,'2 分鐘'], [150,'2 分半'], [180,'3 分鐘'], [240,'4 分鐘'], [300,'5 分鐘']],
      options.breakSeconds, value => { options.breakSeconds = Number(value); saveOptions(); }),
    optionMenu('場地高度', [[3,'3 m'], [4,'4 m · 課程擴充']], options.height,
      value => { options.height = Number(value); saveOptions(); }),
  );
  target.replaceChildren(...items);
}

function renderFunControls(status) {
  const bar = $('relay-controls');
  bar.append(button('更換玩法',()=>openDialog('fun-start-dialog')));
  if (status && relay?.trainingCourse) {
    const board=make('section');board.className='obstacle-race-board';status.className='obstacle-race-status';board.append(status);
    const grid=make('div');grid.className='obstacle-race-progress';
    for(const [seat,gates] of relay.trainingCourse.entries()){
      const item=make('div');item.className='obstacle-race-seat';item.dataset.courseSeat=seat;
      const caption=make('span');caption.className='obstacle-race-label';
      const count=make('strong','0 / '+gates.length);count.className='obstacle-race-count';
      const meter=make('progress');meter.max=gates.length;meter.value=0;
      setText(caption,(relay.solo?'':'P'+(seat+1)+' · ')+locale.translate('通過球門：'));
      meter.setAttribute('aria-label',caption.textContent);item.append(caption,count,meter);grid.append(item);
    }
    board.append(grid);bar.append(board);
  } else if (status) bar.append(status);
  bar.append(button('重新挑戰', () => { input.clear(); openMode('relay'); }));
}

function renderMode() {
  timing = {};
  const extra = ui['mode-extra'];
  const selectorSlot = $('training-controls');
  const result = $('training-result');
  $('quick-result').hidden = true;
  extra.replaceChildren();
  selectorSlot.replaceChildren();
  selectorSlot.hidden = mode !== 'training';
  $('training-strip').hidden = mode !== 'training';
  result.replaceChildren();
  result.hidden = true;
  $('relay-controls').hidden = mode !== 'relay' && mode !== 'brush';
  $('relay-controls').replaceChildren();
  $('survival-controls').replaceChildren();
  $('survival-controls').hidden=!relay?.survival;
  $('relay-countdown').hidden = true;
  $('relay-result').hidden = true;
  if (mode === 'quick') {
    setText(ui['mode-title'], '快速體驗');
    setText(ui['mode-copy'], '依序練習基本操控、穿門得分與攔截防守，再進行單人刷分賽與 AI 對戰。');
  } else if (mode === 'training') {
    const training = local.training;
    setText(ui['mode-title'], training.level.title);
    setText(ui['mode-copy'], training.level.help);
    setText($('training-title'), '第 ' + selectedLevel + ' 關 · ' + training.level.title);
    setText($('training-help'), training.level.help);
    $('training-progress').max = training.level.stages.length;
    const selector = optionMenu('選擇訓練關卡', levels.map((level, i) =>
      [i + 1, (i < 10 ? '雛鳥' : i < 20 ? '麻雀' : '隼鷹') + ' ' + (i + 1) + '｜' + level.title]),
      selectedLevel, chosen => startLevel(Number(chosen)), 'level');
    selectorSlot.append(selector);
    if (training.level.opponent) {
      const key = training.level.opponent === 'attack' ? 'attackLevel' : 'defenseLevel';
      extra.append(optionMenu(key === 'attackLevel' ? 'AI 進攻強度' : 'AI 防守強度', aiLevels, options[key], value => {
        options[key] = aiLevel(value); saveOptions(); input.clear(); openMode('training');
      }));
    }
  } else if (mode === 'relay') {
    setText(ui['mode-title'], '趣味模式｜'+(relay.solo?'單人':'雙人')+(relay.survival?'生存賽':relay.obstacles?'障礙賽訓練場':'交替穿門'));
    setText(ui['mode-copy'], relay.survival ? (relay.solo?'與電腦對戰。':'同機分割對戰。')+
      ' 飛彈 +60%、子彈 +3%。道具只沿發射時的機頭方向直飛。損傷越高越難控制；100% 故障墜落，時間到則損傷較低者勝。' :
      relay.trainingCourse ? obstacleLayouts[obstacleLayout]+' · '+obstacleCount+' 個環 · '+relay.duration+' 秒。'+ '依序通過亮色球門，撞框扣分；雙人比較淨分，同分比較完賽時間。' : '限時 '+relay.duration+' 秒比淨分。依箭頭穿對一環加 1 分。');
    relayStatus = make('p');
    relayStatus.setAttribute('role', 'status');
    renderFunControls(relayStatus);
    if(relay.survival){
      for(let i=0;i<(relay.solo?1:2);i++){
        const row=make('div'), label=make('strong');
        setText(label,'玩家 '+(i+1)+' 道具');
        row.append(label);
        for(const [id,item] of Object.entries(survivalItems)){
          const node=button('',()=>playSurvivalItem(i,id));
          const shortcut=(i?7:1)+Object.keys(survivalItems).indexOf(id);
          node.append(make('span',item.label),make('kbd',String(shortcut)));
          node.dataset.player=i;node.dataset.item=id;
          row.append(node);
        }
        $('survival-controls').append(row);
      }
      const help=make('small');
      setText(help,'防護罩 10 秒 · 飛彈 1 顆 · 子彈無限｜P1：1／2／3'+(relay.solo?'':' · P2：7／8／9'));
      $('survival-controls').append(help);
    }
  } else if (stateNow()?.brushSeconds) {
    const state = stateNow();
    const duel = state.duelBrush;
    setText(ui['mode-title'], duel ? '雙人刷分賽' : '單人刷分賽');
    setText(ui['mode-copy'], duel ? '各自穿門和回場，時間到比較進球數。' :
      '全機正面穿過球門得 1 分。得分後回到起飛側，再挑戰下一球。');
    if (mode === 'brush') renderFunControls();
    if (mode === 'lan') extra.append(button('開啟房間', () => openDialog('lan-dialog')));
  } else if (mode === 'match' || mode === 'lan') {
    const state = stateNow();
    setText(ui['mode-title'], state.brushSeconds ? '刷分賽' : mode === 'lan' ? '聯機比賽' :
      local.attackDuel ? '1 對 1 · 球機 vs 守門' : local.teamSize + ' 對 ' + local.teamSize + ' · ' + matchNames[local.matchKind]);
    setText(ui['mode-copy'], (profiles[state.profileId]?.name ?? '') + (state.attackDuel ? ' · 球機至少進一球就贏；零失球則守門方獲勝。' : state.brushSeconds ? ' · 限時單局，以進球數決定勝負。' : ' · 先贏兩局。') +
      (mode === 'match' ? isShared() ? ' 兩位玩家各有自己的飛行視角。' : ' AI 訓練輔助。' : ' 由房主伺服器同步。'));
    timing.sets = make('p');
    timing.penalties = make('p');
    timing.analysis = button('檢視進球軌跡', () => openDialog('replay-dialog'));
    extra.append(timing.sets, timing.penalties, timing.analysis);
    if (mode === 'match' && local.attackDuel) extra.append(button('切換角色或時間', () => openDialog('match-start-dialog')));
    if (mode === 'match' && !local.attackDuel) {
      const details = make('details');
      details.append(make('summary', '比賽設定'));
      const box = make('div');
      matchOptions(box);
      details.append(box, button('選擇角色並開始新賽', () => openDialog('match-start-dialog')));
      extra.append(details);
    } else extra.append(button('開啟房間', () => openDialog('lan-dialog')));
  } else {
    setText(ui['mode-title'], '自由飛行');
    setText(ui['mode-copy'], '在紅藍球場練習起飛、懸停與穿門。');
    extra.append(optionMenu('場地高度', [[3,'3 m · 標準場地'], [4,'4 m · 課程擴充']], options.height,
      value => { options.height = Number(value); saveOptions(); $('flight-dialog').close(); openMode('free'); }));
  }
}

function startLevel(level) {
  selectedLevel = level;
  store(editionKey('level'), level);
  input.clear();
  openMode('training');
}

function saveResult(training) {
  resultSaved = true;
  const result = training.result;
  const tag = schoolDevice?'設備練習':edition==='league'?'個人挑戰':edition==='creator' ? runLearner?.student || '個人練習' : ($('student').value || 'PILOT').trim().replace(/^[=+@-]/, '') || 'PILOT';
  const row = { student: tag, date: new Date().toISOString(), level: selectedLevel, ...result, ...(runLearner??{}) };
  const next = canManageClassroom ? [row,...records] : [row,...records].slice(0,350);
  let recordWarning=false;
  if(canManageClassroom && !groupSeat){
    if(next.length>3000 || !store(editionKey('scores'),next)){recordWarning=true;showToast('本機訓練成績未儲存，請先匯出紀錄。',performance.now(),4500);}
    else records=next;
  } else if((edition==='league'||schoolDevice) && !groupSeat){if(store(editionKey(schoolDevice?'device-challenges':'personal-challenges'),next))records=next;else showToast('本機個人挑戰紀錄未儲存。',performance.now(),4500);}
  else if(!cloudEdition && !groupSeat) {records=next;store(editionKey('scores'),records);}
  brandCourse?.render();
  const pane = $('training-result');
  const hasNext = result.pass && selectedLevel < levels.length;
  const title = make('h2', result.pass ? (hasNext ? '第 ' + selectedLevel + ' 關通過' : '最終關通過') : '第 ' + selectedLevel + ' 關未通過',
    { id: 'training-result-title', tabindex: '-1' });
  const actions = make('div', '', { class: 'training-result-actions' });
  if (hasNext) actions.append(button('下一關', () => startLevel(selectedLevel + 1), { class: 'primary' }));
  actions.append(button('再試一次', () => startLevel(selectedLevel), hasNext ? undefined : { class: 'primary' }));
  pane.classList.toggle('fail', !result.pass);
  pane.append(title,
    make('p', (result.pass ? 'PASS' : 'RETRY') + ' · ' + result.score + ' 分 · ' + result.elapsed.toFixed(1) + ' 秒'),
    make('p', '碰撞 ' + result.collisions + ' 次 · 平均偏差 ' + result.deviation.toFixed(2) + ' m · 漏點 ' + result.missed));
  if(recordWarning)pane.append(make('p',locale.translate('本機訓練成績未儲存，請先匯出紀錄。')));
  if (!result.pass) pane.append(make('p', result.missed ? '依亮起的提示圈逐點完成。' :
    result.collisions ? '接近球門與邊界時先減速。' : '穩住高度，再沿提示路線飛行。'));
  pane.append(actions);
  if (!pane.hidden && !document.querySelector('dialog[open]')) {
    pane.scrollIntoView({ block: 'nearest' });
    title.focus({ preventScroll: true });
  }
}

function labelControllerCalibration() {
  setText($('pad-calibrate'), '開始 Mode ' + controls.stickMode + ' 校正');
}

function saveControls() {
  store('controls', controls);
  if (local) Object.assign(local.controls, controls);
  view?.shake(controls.shake);
  lan.updateControls();
}

function table(host, header, rows, owned = false) {
  if (owned) {
    const tableNode = make('table');
    const head = make('thead');
    const row = make('tr');
    for (const name of header) row.append(make('th', name));
    head.append(row);
    const body = make('tbody');
    tableNode.append(head, body);
    host.replaceChildren(tableNode);
    host = body;
  }
  host.replaceChildren(...rows.map(items => {
    const row = make('tr');
    for (const content of items) row.append(make('td', String(content)));
    return row;
  }));
}

function openDialog(id) {
  if(!canManageClassroom && id==='creator-classroom-dialog')return;
  if(id==='creator-demo-dialog' && edition!=='creator' || id==='creator-classroom-dialog' && edition!=='creator')return;
  input.clear();
  const popup = $(id);
  if (id === 'pause-dialog' && mode !== 'lan') local.paused = true;
  if(id==='fun-start-dialog'&&!popup.open){
    $('fun-variant').value=relayVariant;$('fun-players').value=String(relayPlayers);$('fun-duration').value=String(relayDuration);$('obstacle-layout').value=obstacleLayout;$('obstacle-count').value=String(obstacleCount);$('obstacle-course-options').hidden=relayVariant!=='obstacles';
  }
  if (id === 'match-start-dialog' && !popup.open) {
    const form = $('match-start-form');
    form.elements.namedItem('pilot-role').value = options.pilotRole === 'defender' ? 'defender' : 'striker';
    form.elements.namedItem('match-kind').value = Object.hasOwn(matchNames, options.matchKind) ? options.matchKind : 'solo';
    $('match-profile').value = Object.hasOwn(profiles, options.profileId) ? options.profileId : 'course-3v3';
    $('match-round').value = String(options.setSeconds);
    $('match-attack-level').value = String(options.attackLevel);
    $('match-defense-level').value = String(options.defenseLevel);
    $('match-advanced').open = options.profileId === 'duel-1v1';
    updateMatchHelp();
  }
  if (id === 'settings-dialog') {
    input.keyButtons($('key-settings'));
    input.keyButtons($('key-settings-p2'), $('key-settings-p2-status'));
    setText($('key-settings-p2-status'), '');
  }
  if (id === 'controller-dialog' && !popup.open) {
    $('pad-player-label').hidden = !isShared();
    $('pad-player').value = '1';
    input.selectCalibrationPlayer(1);
    controllerSignature = undefined;
    calibrationState = undefined;
    setText($('pad-detect'), '');
    updateControllerPanel();
  }
  if (id === 'controls-dialog') table($('quick-keys'), [], [
    ...labelKeys.map((label, i) => [label, humanKey((isShared() ? firstPilotKeys : controls.keys)[i])]),
    ['解鎖／鎖定馬達', 'Space'], ['翻正', 'T'], ['重設', 'Z'], ['切換視角', 'C'], ['停槳', 'X'],
    ...(isShared() ? secondKeyLabels.map((label, i) => ['玩家 2 · ' + label, humanKey(controls.keysP2[i])]) : []),
  ]);
  if (id === 'records-dialog') renderRecords();
  if(id==='creator-classroom-dialog')brandCourse?.render();
  if (id === 'replay-dialog') { if (mode === 'lan') lan.requestSummary(); renderGoals(); }
  if (!popup.open) popup.showModal();
}

document.addEventListener('click', event => {
  const node = event.target.closest('button');
  if (!node) return;
  audio.enable();
  const { mode: value, dialog } = node.dataset;
  if (value === 'quick') { if (mode !== 'quick' || quickRun.finished) openDialog('quick-dialog'); }
  else if (value === 'match') openDialog('match-start-dialog');
  else if (value === 'relay' && mainMenu?.open) openDialog('fun-start-dialog');
  else if (value) openMode(value);
  if (dialog) openDialog(dialog);
  if (node.hasAttribute('data-close')) node.closest('dialog')?.close();
});
function playRoleAnnouncement(role) {
  audio.enable();
  const fallback=()=>audio.sound('role');
  if(!voice.cue(role,undefined,{onFallback:fallback}))fallback();
}
function updateMatchHelp() {
  const profile = profiles[$('match-profile').value] ?? profiles['course-3v3'];
  const round = $('match-round');
  const role = $('match-start-form').elements.namedItem('pilot-role').value;
  const duel = profile.teamSize === 1;
  const kinds = $('match-start-form').elements.namedItem('match-kind');
  $('duel-help').hidden = !duel;
  for (const input of kinds) {
    input.disabled = duel && input.value !== 'versus';
    input.closest('label').hidden = input.disabled;
  }
  if (duel) kinds.value = 'versus';
  for (const option of round.options) option.hidden = option.disabled = duel && Number(option.value) > 180;
  if (duel && !['60', '120', '180'].includes(round.value)) round.value = '60';
  round.disabled = profile.manual;
  round.closest('label').hidden = round.disabled;
  setText($('match-team-size'), profile.teamSize + ' 對 ' + profile.teamSize);
  setText($('match-settings-summary'), ROLE_NAMES[role] + ' · 每局 ' +
    (profile.manual ? profile.setSeconds : Number(round.value)) / 60 + ' 分鐘');
}
$('quick-start').onclick = startQuick;
$('quick-retry').onclick = startQuick;
$('quick-exit').onclick = () => returnToMenu();
$('fun-variant').onchange=()=>{$('obstacle-course-options').hidden=$('fun-variant').value!=='obstacles';};
$('fun-start-form').onsubmit=event=>{event.preventDefault();relayVariant=$('fun-variant').value;relayPlayers=Number($('fun-players').value);relayDuration=Number($('fun-duration').value);obstacleLayout=Object.hasOwn(obstacleLayouts,$('obstacle-layout').value)?$('obstacle-layout').value:'highlow';obstacleCount=obstacleCounts.includes(Number($('obstacle-count').value))?Number($('obstacle-count').value):8;$('fun-start-dialog').close();openMode('relay');};
$('match-start-form').onchange = event => {
  if (event.target.name === 'pilot-role') { playRoleAnnouncement(event.target.value === 'striker' ? 'striker' : 'defender'); }
  if (event.target.id === 'match-profile' && event.target.value === 'duel-1v1') $('match-advanced').open = true;
  updateMatchHelp();
};
$('match-start-form').onsubmit = event => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  options.duelBrush = false;
  options.brushSeconds = 0;
  options.pilotRole = data.get('pilot-role');
  playRoleAnnouncement(options.pilotRole === 'striker' ? 'striker' : 'defender');
  options.matchKind = data.get('match-kind');
  const profile = data.get('profile');
  options.profileId = Object.hasOwn(profiles, profile) ? profile : 'course-3v3';
  options.attackLevel = aiLevel(data.get('attack-level'), options.attackLevel);
  options.defenseLevel = aiLevel(data.get('defense-level'), options.defenseLevel);
  if (data.has('round-seconds')) options.setSeconds = Number(data.get('round-seconds'));
  saveOptions();
  $('match-start-dialog').close();
  $('flight-dialog').close();
  openMode('match');
};
$('pause-dialog').addEventListener('close', () => { if (!replay.active) local.paused = mode === 'quick' && quickRun.briefing; });
$('settings-dialog').addEventListener('close', () => input.cancel());
$('reset-keys-p2').onclick = () => {
  input.resetSecondKeys();
  input.keyButtons($('key-settings-p2'), $('key-settings-p2-status'));
  setText($('key-settings-p2-status'), '已還原玩家 2 的預設鍵位。');
};
$('controller-dialog').addEventListener('close', () => { resetArmLearning(); input.cancel(); });
for (const id of ['arm', 'reset', 'turtle', 'stop', 'pause']) $(id).onclick = () => { action(id); $(id).blur(); };
$('restart-run').onclick = () => { $('pause-dialog').close(); restartCurrent(); };
$('return-free').onclick = () => returnToMenu();
$('arm-p2').onclick = () => action('arm', 2);
$('turtle-p2').onclick = () => action('turtle', 2);
$('stop-p2').onclick = () => action('stop', 2);
$('test-sound').onclick = () => { audio.enable(); audio.sound('goal'); };
$('student').value = cloudEdition ? '個人練習' : read('student', 'PILOT');
$('student').closest('label').hidden=Boolean(cloudEdition);
$('student').onchange = () => {if(!cloudEdition)store('student', $('student').value);};

const boxes = [...$('checklist').querySelectorAll('input')];
for (const box of boxes) box.onchange = () => { $('confirm-check').disabled = boxes.some(box => !box.checked); };
$('confirm-check').onclick = () => {
  $('safety-dialog').close();
  if (mode === 'training') doAction(local, local.pilotId, 'check');
  showToast('巡檢完成。');
};
function renderRecords() {
  if(edition==='league'||schoolDevice){
    $('records-dialog').querySelector('h2').textContent=locale.translate('個人挑戰紀錄');
    $('student').closest('label').hidden=true;
    $('export-records').hidden=true;
  }
  if (!records.length) $('record-table').replaceChildren(make('p', '目前沒有訓練成績。'));
  else table($('record-table'), [...(edition==='creator'?['班級','隊伍']:[]),'學員', '日期', '關卡', '時間', '碰撞', '得分', '結果'], records.map(row =>
    [...(edition==='creator'?[row.className??'—',row.team??'—']:[]),row.student, new Date(row.date).toLocaleDateString('zh-TW'), row.level, row.elapsed.toFixed(1) + ' s',
      row.collisions, row.score, row.pass ? 'PASS' : 'RETRY']), true);
  $('export-records').disabled = !records.length;
  $('training-demo').disabled = mode !== 'training' || !local.training;
}
$('export-records').onclick = () => edition!=='league' && !schoolDevice && download('training-scores.csv', csv([
  [...(edition==='creator'?['班級','隊伍']:[]),'學員代號', '日期', '關卡', '秒', '碰撞', '偏差公尺', '得分', '結果'],
  ...records.map(row => [...(edition==='creator'?[row.className??'',row.team??'']:[]),row.student, row.date, row.level, row.elapsed.toFixed(2), row.collisions,
    row.deviation.toFixed(3), row.score, row.pass ? 'PASS' : 'RETRY']),
]), 'text/csv;charset=utf-8');
$('training-demo').onclick = () => { if (local.training) replay.demonstrate(local.training, trainingPath); };

const traceNow = () => mode === 'lan' ? remoteFull : local.trace?.goals.length ? local.trace : previousTrace;
function mergeRoomClips() {
  const clips = [...remoteClips.values()];
  return {
    ...clips.at(-1),
    goals: clips.flatMap(clip => clip.goals).sort((a, b) => a.t - b.t),
    samples: [...new Map(clips.flatMap(clip => clip.samples)
      .map(frame => [frame.id + ':' + frame.t, frame])).values()].sort((a, b) => a.t - b.t),
    events: [...new Map(clips.flatMap(clip => clip.events)
      .map(event => [event.id, event])).values()].sort((a, b) => a.t - b.t),
  };
}
function withTrace(callback, goalId, needsAll = false) {
  if (mode === 'lan') {
    const cached = needsAll ? remoteFull : remoteClips.get(goalId) ?? remoteFull;
    if (cached && (remote?.phase === 'finished' || goalId && remote?.time > (cached.goals.find(goal => goal.goalId === goalId)?.t ?? 0) + 2.1)) {
      callback(cached);
    } else if (lan.online) {
      const requestId = ++requestCount;
      traceRequests.set(requestId, callback);
      setTimeout(() => traceRequests.delete(requestId), 12000);
      lan.requestTrace(needsAll ? undefined : goalId, requestId);
    }
  } else {
    const trace = traceNow();
    if (trace) callback(trace);
  }
}
function renderGoals() {
  const goals = mode === 'lan' ? remote?.traceGoals ?? remoteSummary?.goals ?? [] : traceNow()?.goals ?? [];
  for (const name of ['compare-goals', 'export-json', 'export-goals']) $(name).disabled = !goals.length;
  const list = $('goal-list');
  if (!goals.length) {
    list.replaceChildren(make('p', '完成一場練習賽的首次進球後，軌跡會顯示在這裡。'));
    return;
  }
  list.replaceChildren(...goals.map((goal, i) => button('第 ' + (i + 1) + ' 球 · Set ' + goal.set +
    ' · ' + TEAM_NAMES[goal.team] + ' · ' + goal.player + ' · ' + clock(goal.clock) + ' · ' + goal.score.join(' : '),
  () => withTrace(result => {
    const selected = result.goals.find(item => item.goalId === goal.goalId);
    if (selected && !replay.select(result, selected)) list.prepend(make('p', '這球的軌跡取樣尚未完成，請稍後再試。'));
  }, goal.goalId))));
}
$('compare-goals').onclick = () => withTrace(trace => replay.compare(trace), undefined, true);
$('export-json').onclick = () => withTrace(trace => download('match-trace.json', JSON.stringify(trace), 'application/json'), undefined, true);
$('export-goals').onclick = () => withTrace(trace => download('goals.csv', csv([
  ['局', '得分隊', '選手代號', '局剩餘秒數', '比分', '進球速度', '角度', '路徑長度', '攻擊秒數'],
  ...trace.goals.map(goal => {
    const data = metrics(trace, goal);
    return [goal.set, TEAM_NAMES[goal.team], goal.player, goal.clock, goal.score.join(':'), goal.speed,
      goal.angle, data.length, data.duration];
  }),
]), 'text/csv;charset=utf-8'), undefined, true);

function range(object, key, name, min, max, step, change) {
  const label = make('label');
  const caption = make('span', name);
  const value = make('output', String(object[key]));
  caption.append(value);
  const input = make('input', '', { type: 'range', min, max, step, value: object[key] });
  input.oninput = () => { object[key] = Number(input.value); value.textContent = input.value; change(); };
  label.append(caption, input);
  return label;
}
function check(object, key, name, change) {
  const wrap = make('label', name);
  const control = make('input', '', { type: 'checkbox' });
  control.checked = object[key];
  control.onchange = () => { object[key] = control.checked; change(); };
  wrap.prepend(control);
  return wrap;
}
const settingsTabs = [...document.querySelectorAll('[data-settings]')];
for (const tab of settingsTabs) tab.onclick = () => {
  for (const item of settingsTabs) {
    const active = item === tab;
    item.setAttribute('aria-pressed', String(active));
    $(item.getAttribute('aria-controls')).hidden = !active;
  }
};

function settingChoices(title, id, choices, selected, change) {
  const row = make('fieldset', '', { class: 'setting-choice' });
  row.append(make('legend', title));
  const items = choices.map(([value, name, hint]) => {
    const node = button(name, () => {
      change(value);
      for (const item of items) item.setAttribute('aria-pressed', String(item === node));
    }, { ['data-' + id]: String(value), 'aria-pressed': String(value === selected) });
    if (hint) node.append(make('small', hint));
    return node;
  });
  row.append(...items);
  return row;
}

labelControllerCalibration();
const advancedFlight = make('details');
const flightAdjustments = make('div', '', { class: 'form-grid' });
flightAdjustments.append(
  range(controls, 'sensitivity', '搖桿靈敏度', .4, 1.8, .05, saveControls),
  range(controls, 'tilt', '最大傾角 °', 15, 45, 1, saveControls),
  range(controls, 'thrust', '推力', .7, 1.4, .05, saveControls),
  range(controls, 'damping', '阻尼', .5, 1.7, .05, saveControls),
  range(controls, 'bounce', '碰撞反彈', .15, .65, .05, saveControls),
);
advancedFlight.append(make('summary', '進階飛行調校'), flightAdjustments);
$('flight-settings').replaceChildren(
  settingChoices('搖桿配置', 'stick-mode', [
    [2, '美國手 · Mode 2', '左手油門、右手俯仰'],
    [1, '日本手 · Mode 1', '右手油門、左手俯仰'],
  ], controls.stickMode, value => {
    input.clear();
    input.cancelCalibration();
    controls.stickMode = value;
    labelControllerCalibration();
    saveControls();
  }),
  settingChoices('飛行輔助', 'flight-assist', [
    [true, '初學自穩', '鬆桿後較快穩定'],
    [false, '進階操控', '傾斜時需自行補油門'],
  ], controls.stabilize, value => { controls.stabilize = value; saveControls(); }),
  advancedFlight,
);
$('sound-settings').replaceChildren(
  settingChoices('畫質', 'quality', [['low','省電'], ['medium','標準'], ['high','精細']],
    controls.quality, value => { controls.quality = value; view?.quality(value); saveControls(); }),
  check(controls, 'shake', '碰撞鏡頭震動', saveControls),
  range(controls, 'volume', '主音量', 0, 1, .05, saveControls),
  range(controls, 'effects', '音效音量', 0, 1, .05, saveControls),
  check(controls, 'muted', '靜音', () => {if(controls.muted)voice.stop();saveControls();}),
  optionMenu('進球音效', [['horn','競技號角'], ['electronic','電子脈衝'], ['cheer','校園歡呼']], controls.sound,
    value => { controls.sound = value; saveControls(); }),
);
const saveTeacher = () => {
  store(editionKey('teacher'), course);
  if (local?.training) Object.assign(local.training.settings, course);
};
$('teacher-settings').replaceChildren(
  range(course, 'pass', 'PASS 門檻', 75, 100, 1, saveTeacher),
  range(course, 'collisionPenalty', '碰撞扣分', 0, 8, 1, saveTeacher),
  range(course, 'timeScale', '限時倍率', .75, 2, .05, saveTeacher),
  check(course, 'hints', '顯示訓練提示球', saveTeacher),
);
const controllerMeters = padBindings.map(({ key, name }) => {
  const label = make('label', name);
  const value = make('output', '0.00');
  const meter = make('meter', '', { min: '-1', max: '1', value: '0' });
  label.append(value, meter);
  $('pad-meters').append(label);
  return { key, value, meter };
});

function renderPadButtons(){
  const pad=input.pad, bindings=input.padCommands, switches=input.padSwitches;
  $('pad-button-settings').replaceChildren(...Object.entries(padCommandLabels).map(([key,label])=>{
    const row=make('label',label+' '),select=make('select');
    select.append(make('option','不指定',{value:''}));
    for(let index=0;index<(pad?.buttons.length??0);index++){
      const assigned=Object.entries(bindings).find(([other,i])=>other!==key&&i===index);
      const option=make('option','按鍵 '+(index+1)+(assigned?'（已分配）':''),{value:String(index)});
      option.disabled=Boolean(assigned);
      select.append(option);
    }
    if (switches[key]) select.options[0].textContent = '已使用撥桿（選按鍵可替換）';
    select.value=String(bindings[key]??'');
    select.onchange=()=>{
      const number=select.value===''?null:Number(select.value);
      const ok=input.bindPadButton(key,number);
      setText($('pad-button-status'),ok?'已儲存：'+label+(number===null?'不指定':' → 按鍵 '+(number+1)):'未能儲存，請確認按鍵未分配且瀏覽器允許保存設定。');
      renderPadButtons();
    };
    row.append(select);
    return row;
  }));
}

const armText = '可按實體鍵或扳動撥桿，不必查編號；若沒反應，請用下方 USB 訊號監看。';
function resetArmLearning(message = armText) {
  armLearning = undefined;
  $('pad-arm-confirm').hidden = true;
  $('pad-arm-cancel').hidden = true;
  setText($('pad-arm-status'), message);
}
function updateArmLearning(pad, running) {
  const player = $('pad-player').value;
  $('pad-arm-learn').disabled = !(pad?.buttons.length || input.profile) || Boolean(running) || Boolean(armLearning);
  const command = $('pad-learn-command').value;
  $('pad-arm-clear').hidden = !(input.padSwitches[command] || Number.isInteger(input.padCommands[command])) || Boolean(armLearning);
  $('pad-learn-command').disabled = Boolean(armLearning);
  const assigned = input.padSwitches[command] ? '撥桿' : Number.isInteger(input.padCommands[command]) ? '按鍵 ' + (input.padCommands[command] + 1) : '未指定';
  setText($('pad-learn-current'), '目前設定：' + assigned);
  if (!armLearning) return;
  if (!pad || running || player !== armLearning.player || input.selectedKey !== armLearning.key) {
    resetArmLearning('控制器已切換或離線。請重新設定。');
    return;
  }
  const states = padButtonStates(pad, armLearning.previous);
  const edges = padPressEdges(armLearning.previous, states, document.hidden);
  armLearning.previous = states;
  if (armLearning.candidate !== undefined || document.hidden) return;
  if (edges.length > 1) {
    setText($('pad-arm-status'), '一次只按一個實體鍵。請重試。');
    return;
  }
  if (edges.length === 1) {
    const index = edges[0];
    if (Object.entries(input.padCommands).some(([name, number]) => name !== command && number === index)) {
      setText($('pad-arm-status'), '這個鍵已有其他用途。請按另一個鍵。');
      return;
    }
    armLearning.candidate = index;
    setText($('pad-arm-status'), '玩家 ' + player + ' 已偵測到按鍵 ' + (index + 1) + '，請確認。');
  } else {
    const axes = changedArmAxes(pad, input.profile, armLearning.baseline);
    if (axes.length !== 1) {
      armLearning.stable = undefined;
      return;
    }
    const [candidate] = axes;
    const now = performance.now(), stable = armLearning.stable;
    if (stable?.axis !== candidate.axis || Math.abs(stable.on - candidate.on) > .12) {
      armLearning.stable = { ...candidate, since: now };
      return;
    }
    if (now - stable.since < 180) return;
    if (Object.entries(input.padSwitches).some(([name, value]) => name !== command && value.axis === candidate.axis)) {
      setText($('pad-arm-status'), '這支撥桿已有其他用途。請換一支。');
      return;
    }
    armLearning.candidate = candidate;
    setText($('pad-arm-status'), '玩家 ' + player + ' 已偵測到撥桿。' +
      (command === 'arm' ? '這個位置是解鎖，原本位置是上鎖。' : '扳到這個位置觸發一次，扳回後可再次使用。'));
  }
  $('pad-arm-confirm').hidden = false;
}
$('pad-learn-command').onchange = () => { resetArmLearning(); updateControllerPanel(); };
$('pad-arm-learn').onclick = () => {
  const pad = input.pad;
  if (!pad || !(pad.buttons.length || input.profile)) return;
  const command = $('pad-learn-command').value;
  armLearning = { command, player: $('pad-player').value, key: input.selectedKey, previous: padButtonStates(pad), baseline: [...pad.axes] };
  $('pad-arm-cancel').hidden = false;
  setText($('pad-arm-status'), input.profile ? '請按玩家 ' + armLearning.player + ' 的實體鍵，或把撥桿從原位扳到觸發位置並停住。不要移動飛行搖桿。' : '請按玩家 ' + armLearning.player + ' 的遙控器實體鍵。若要用撥桿，請先完成四軸校正。');
  updateControllerPanel();
};
$('pad-arm-confirm').onclick = () => {
  const attempt = armLearning;
  if (!attempt || attempt.candidate === undefined) return;
  if (attempt.player !== $('pad-player').value || attempt.key !== input.selectedKey ||
      !(typeof attempt.candidate === 'number' ? input.bindPadButton(attempt.command, attempt.candidate) : input.bindPadSwitch(attempt.command, attempt.candidate))) {
    resetArmLearning('未能儲存。請確認控制器仍連線、按鍵未重複，再試一次。');
  } else {
    resetArmLearning('已儲存玩家 ' + attempt.player + ' 的「' + padCommandLabels[attempt.command] + '」。');
    renderPadButtons();
  }
  updateControllerPanel();
};
$('pad-arm-clear').onclick = () => {
  const command = $('pad-learn-command').value;
  resetArmLearning(input.bindPadButton(command, null) ? '已移除此功能的遙控器設定。' : '未能移除設定。');
  renderPadButtons();
  updateControllerPanel();
};
$('pad-arm-cancel').onclick = () => {
  resetArmLearning('已取消，原有設定不變。');
  updateControllerPanel();
};

let padMonitor;
$('pad-monitor-start').onclick = () => {
  const pad = input.pad;
  if (!pad) return;
  padMonitor = { key: input.selectedKey, axes: [...pad.axes], buttons: padButtonStates(pad), events: new Set() };
  updatePadMonitor(pad, input.selectedKey);
};
function updatePadMonitor(pad, key) {
  if (!$('pad-usb-monitor').open) return;
  $('pad-monitor-start').disabled = !pad;
  setText($('pad-monitor-count'), pad ? '瀏覽器收到：' + pad.axes.length + ' 個軸、' + pad.buttons.length + ' 個按鍵欄位。' : '瀏覽器目前沒有收到這支控制器。');
  if (!pad || padMonitor?.key !== key) {
    padMonitor = undefined;
    setText($('pad-monitor-events'), pad ? '尚未開始監看。' : '控制器中斷或未選定。');
    return;
  }
  if (!padMonitor || document.hidden) return;
  const buttons = padButtonStates(pad, padMonitor.buttons);
  for (const i of padPressEdges(padMonitor.buttons, buttons, false)) padMonitor.events.add('按鍵 ' + (i + 1));
  padMonitor.buttons = buttons;
  for (const [i, value] of pad.axes.entries()) {
    if (Math.abs(value - padMonitor.axes[i]) < .25) continue;
    const kind = !input.profile ? '未校正' : input.profile.axes.includes(i) ? '飛行軸，不綁定' :
      Math.abs(value - padMonitor.axes[i]) < .65 ? '變化太小，請扳到底' : '可嘗試綁定';
    padMonitor.events.add('軸 ' + (i + 1) + '（' + kind + '）');
  }
  setText($('pad-monitor-events'), padMonitor.events.size ?
    '本次已看到：' + [...padMonitor.events].join('、') : '監看中，尚未看到新的按鍵或明顯的軸變化。');
}
$('pad-usb-monitor').ontoggle = () => { padMonitor = undefined; updatePadMonitor(input.pad, input.selectedKey); };

function updateControllerPanel() {
  const pad = input.pad;
  const devices = input.devices;
  const chosen = input.selectedKey;
  updatePadMonitor(pad, chosen);
  const signature=JSON.stringify([$('pad-player').value,chosen,devices,pad?.axes.length,pad?.buttons.length]);
  $('pad-shortcuts').hidden=!pad?.buttons.length;
  if(pad?.buttons.length){
    const down=padButtonStates(pad).flatMap((pressed,i)=>pressed?[i+1]:[]);
    setText($('pad-button-live'),down.length?'按下：按鍵 '+down.join('、'):'尚無按鍵按下');
  }
  if (signature !== controllerSignature) {
    controllerSignature = signature;
    $('pad-device').replaceChildren(make('option', '自動偵測', { value: '' }), ...devices.map(device =>
      make('option', '插槽 ' + (device.index + 1) + ' · ' + (device.id || '控制器'), { value: device.key })));
    $('pad-device').value = chosen;
    $('pad-device').disabled = !devices.length;
    $('pad-pairing').open = !pad;
    renderPadSettings();
    renderPadButtons();
  }
  const ready = Boolean(input.profile);
  const descriptor = pad ? (pad.id || '遊戲控制器') + ' · ' + pad.axes.length + ' 軸 · ' +
    (ready ? '可操作' : pad.axes.length < 4 ? '需至少四軸' : '請校正') : input.padError ?? '';
  setText($('pad-description'), descriptor || '等待控制器。配對後請動一下搖桿或按鍵。');
  const calibration = input.calibration;
  const running = calibration && !calibration.done && !calibration.error;
  $('pad-calibrate').disabled = !pad || pad.axes.length < 4 || Boolean(running) || Boolean(armLearning);
  updateArmLearning(pad, running);
  $('pad-cancel').hidden = !running;
  $('pad-meters').hidden = !pad || !ready;
  $('pad-advanced').hidden = !pad || Boolean(running);
  if (calibration) {
    const state = calibration.error || (calibration.done ? '四軸校正完成。下一步可設定解鎖與道具鍵。' :
      calibration.returning ? '把搖桿放回中央。' : (calibration.axes.length + 1) + '／4　' +
        padInstruction(calibration.axes.length, controls.stickMode) + '，其他搖桿保持置中。');
    if (calibrationState !== state) {
      calibrationState = state;
      setText($('pad-detect'), state);
      if (calibration.done) renderPadSettings();
    }
  }
  if (!pad || !ready) return;
  const values = padValues(input.profile, pad.axes);
  for (const { key, value, meter } of controllerMeters) {
    const amount = values[key];
    meter.value = amount;
    setText(value, amount.toFixed(2));
  }
}

function renderPadSettings() {
  if (!input.pad) {
    $('pad-settings').replaceChildren();
    return;
  }
  const profile = input.editProfile();
  const save = () => input.saveProfile(profile);
  const axes = Array.from({ length: input.pad.axes.length }, (_, number) => [number, '軸 ' + (number + 1)]);
  const widgets = padBindings.map(({ name }, index) => {
    const group = make('div');
    group.append(optionMenu(name + '軸', axes, profile.axes[index], value => {
      profile.axes[index] = Number(value);
      profile.centers[index] = 0;
      save();
    }), check(profile.reverse, index, '反轉', save),
    button('偵測' + name, () => {
      const detected = input.detect(index, number => {
        setText($('pad-detect'), name + '已配對軸 ' + (number + 1));
        renderPadSettings();
      });
      setText($('pad-detect'), detected ? '請移動「' + name + '」對應的搖桿。' : '尚未讀到已連線手把。');
    }));
    return group;
  });
  $('pad-settings').replaceChildren(range(profile, 'deadzone', '搖桿死區', 0, .3, .01, save), ...widgets);
}
$('pad-device').onchange = () => {
  resetArmLearning();
  input.choosePad($('pad-device').value);
  setText($('pad-detect'), '');
};
$('pad-player').onchange = () => {
  resetArmLearning();
  input.selectCalibrationPlayer(Number($('pad-player').value));
  calibrationState = undefined;
  setText($('pad-detect'), '');
  updateControllerPanel();
};
$('pad-calibrate').onclick = () => {
  resetArmLearning();
  if (!input.startCalibration()) return;
  calibrationState = undefined;
  updateControllerPanel();
};
$('pad-cancel').onclick = () => {
  input.cancelCalibration();
  setText($('pad-detect'), '已取消校正。');
};
$('pad-center').onclick = () => {
  setText($('pad-detect'), input.center() ? '已記錄四軸中位。' : '尚未讀到已連線手把。');
  renderPadSettings();
};
$('pad-clear').onclick = () => {
  input.cancelCalibration();
  input.clearProfile();
  renderPadSettings();
  setText($('pad-detect'), '已清除這支控制器的個別校正。');
};

table($('rules-body'), [], [
  ['F9A-B 護框標稱 20 cm、上限 22 cm；含電池 ≤300 g', '使用直徑 20 cm 的球形碰撞體；重量為簡化模型參考值', '部分對照'],
  ['最多四個馬達、最高 4S、槳長上限 3 吋且禁金屬槳', '四旋翼視覺模型', '硬體規格參考'],
  ['標準飛行區 6 × 3 × 3 m', '預設 6 × 3 × 3 m；4 m 高與部分加寬訓練場', '符合／課程自訂'],
  ['兩側底線中央須標示起飛區，F9A-B 寬度不超過 1 m', '紅藍起飛區各寬 1 m、深 0.45 m，比賽飛手從區內起飛', '符合／課程尺寸'],
  ['球門建議外徑 70 cm、內徑 40 cm、厚度 ≤10 cm，底線內 1 m', '比賽使用 70／40／10 cm、離地 2 m 及底線內 1 m', '符合場地尺寸'],
  ['每隊 3–5 人，雙方人數相同。系列賽另見賽事公告', '3v3 或 5v5，空位由 AI 補上', '主辦單位可設定／課程 AI'],
  ['僅 Striker 可得分；整顆無人機向對手底線穿越', '碰撞後從正面完整穿門仍計 1 分', '符合'],
  ['得分隊所有仍飛行的隊員回半場後才能再次進攻', '返回己方半場前鎖定得分資格', '符合'],
  ['三個 Set，各 3 分鐘；先贏兩局，局間通常 2–3 分鐘', '手動練習採 3 分鐘／休息 2 分鐘；本機可選 1 分鐘快打', '符合／課程自訂'],
  ['提前起飛、非法守門等由裁判處置；罰球 10 秒暫停 Set 時鐘', '簡化判罰流程，得分手對一名防守者', '規則練習'],
  ['允許飛手主動翻正；正式比賽限制自動定位與航線修正', 'T 可翻正，手動設定停用玩家飛行輔助', 'AI 僅供模擬練習'],
  ['平手處理依賽事公告', '採黃金進球', '課程自訂'],
]);

mountRulesLesson(level => {
  selectedLevel = level;
  store(editionKey('level'), level);
  $('rules-dialog').close();
  openMode('training');
});
matchOptions($('room-options'), true);
$('lan-return').onclick = () => {
  if (!remote) return;
  $('lan-dialog').close();
  openMode('lan');
};
if(!cloudEdition)savedTrace().then(trace => { if (!previousTrace) previousTrace = trace; }).catch(() => {});
brandCourse=mountBrandCourse({edition:cloudEdition && !groupCount && !groupSeat?edition:null,classroomAllowed:canManageClassroom,locale,getWorkspace:()=>classroom,
  saveWorkspace:next=>{ if(!store(editionKey('classroom'),next))return false;classroom=next;return true; },getRecords:()=>records,startLevel,openDialog,
  startCreatorPreset:(preset,count)=>{
    const choice=creatorDemoPresets[preset];if(!choice||edition!=='creator')return;
    if(choice.variant){relayVariant=choice.variant;relayPlayers=count;relayDuration=choice.seconds;}
    openMode(choice.mode);if(choice.camera)changeCamera(choice.camera);
  }});
if(edition==='league'||schoolDevice)for(const b of document.querySelectorAll('[data-dialog="records-dialog"]'))b.textContent='個人挑戰紀錄';
locale.mount(voice, () => audio.enable());
if(!groupCount&&!groupSeat)mainMenu=mountMainMenu({locale,voice,edition,onBack:()=>returnToMenu()});
openMode('free',{keepMenu:true});
if(mainMenu){mainMenu.show();local.paused=true;}
startAccess().then(() => { if (!groupCount && !groupSeat) lan.restore(); });
if (groupCount) mountQuickGroup(groupCount,locale);
if (groupSeat) {
  ensureView();
  local.paused = true;
  $('quick-players').value = '1';
  $('quick-players').disabled = true;
  mountQuickSeat(groupSeat,{
    start: startAt => {
      quickSeatStarted = true;
      startQuick(startAt);
    },
    arm: () => {
      // Group keyboard unlock is idempotent and honors the tutorial / whistle.
      if(mode==='quick'&&!quickRun.briefing&&!quickRun.finished&&local.phase!=='countdown'&&!document.querySelector('dialog[open]')) action('arm',1,true);
    },
    ready: () => Boolean(input.controller(0).profile && view && !$('controller-dialog').open),
    stop: () => {
      const pilot = local?.drones.find(value => value.id === local.pilotId);
      if (pilot) pilot.armed = false;
      input.clear();
    },
  });
}
// The selected edition's start menu (or four-seat setup) is now fully mounted.
document.documentElement.classList.remove('sim-booting');
// Load render code in the background after the first menu paint, not a WebGL
// context. A click may start it sooner; the same promise is reused.
if(mainMenu)requestAnimationFrame(()=>requestAnimationFrame(()=>preloadView().catch(()=>{})));
window.addEventListener('pagehide', () => {
  voice.stop();
  if (local?.trace?.goals.length) saveSessionTrace(local.trace).catch(() => {});
});

function frame(now) {
  if (groupCount) return;
  requestAnimationFrame(frame);
  if(mainMenu?.open){
    last=now;accumulator=0;lan.tick(now,null);
    if($('controller-dialog').open){
      input.poll(true);
      const state=input.calibration;
      if(armLearning)updateArmLearning(input.pad,Boolean(state&&!state.done&&!state.error));
      if(now-lastHud>70){lastHud=now;updateControllerPanel();}
    }
    return;
  }
  const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
  last = now;
  if(modeLoading && modePaintFrames>0){modePaintFrames--;last=now;accumulator=0;return;}
  if(modeLoading&&!view&&!viewFailed){ensureView();lan.tick(now,null);accumulator=0;return;}
  if (mode === 'quick' && !modeLoading) advanceQuick();
  const briefing = mode === 'quick' && quickRun.briefing;
  const blocked = modeLoading || quickSeatWaiting() || Boolean(document.querySelector('dialog[open]')) || replay.active || briefing;
  const viewingRules = $('rules-dialog').open;
  const values = input.poll(blocked);
  const partner = input.secondaryInput(blocked);
  latestPilotInput = [values, partner];
  if (armLearning && $('controller-dialog').open) {
    const state = input.calibration;
    updateArmLearning(input.pad,Boolean(state && !state.done && !state.error));
  }
  if (mode === 'lan') lan.tick(now, values);
  else {
    lan.tick(now, null);
    accumulator += dt;
    while (accumulator >= STEP) {
      if (!modeLoading && !quickSeatWaiting() && !briefing && !viewingRules) {
        if(relay?.survival?.crashing&&!blocked&&!local.paused)tickSurvivalCrash(relay,local.drones,STEP);
        if (!relay || (!blocked && !local.paused && !relay.finished)) {
          const pre = relay && local.drones.map(p => ({...p.p}));
          if (relay && relay.ready > 0) {
            relay.ready=local.drones.every(p=>p.armed) ? Math.max(0,relay.ready-STEP) : 3;
            if (relay.ready <= 1e-9) {relay.ready=0;relay.go=.65;}
            accumulator -= STEP;
            continue;
          }
          if (relay) relay.go=Math.max(0,relay.go-STEP);
          if (!relay || relay.started || local.drones.every(p=>p.armed)) {
            const elapsed=relay?.survival ? relay.duration-relay.remaining : 0;
            const first=relay?.survival?survivalControl(values,relay.survival.seats[0].damage,elapsed):values;
            const rawSecond=relay?.solo&&relay.survival?survivalBotInput(local.drones[1],elapsed,local.drones[0]):partner;
            const second=relay?.survival?survivalControl(rawSecond,relay.survival.seats[1].damage,elapsed,1):rawSecond;
            tickGame(local,{[local.pilotId]:first,[secondPilotId]:second},STEP);
          }
          if (relay?.survival) tickSurvival(relay,local.drones,STEP,pre,local.field);
          else if (relay) {
            if(relay.obstacles&&!relay.trainingCourse){
              const elapsed=relay.duration-relay.remaining;
              relay.previousObstacles=movingRelayObstacles(elapsed);
              relay.activeObstacles=movingRelayObstacles(elapsed+STEP);
            }
            tickDuel(relay, pre, local.drones, STEP);
            const best=relay.solo?relayNet(relay,0):Math.max(relayNet(relay,0),relayNet(relay,1));
            if (relay.finished && best > relayBest) {
              relayBest = best;
              store(relayBestKey(), relayBest);
            }
          }
        }
      }
      accumulator -= STEP;
    }
    if (mode === 'training' && local.training && local.time - lastTrialSample >= .1) {
      lastTrialSample = local.time;
      const actor = local.drones[0];
      trainingPath.push({ id: '實飛', team: 1, role: 'striker', t: local.time, active: true,
        p: Object.values(actor.p), v: Object.values(actor.v), rotation: [actor.pitch, actor.yaw, actor.roll] });
    }
    if (local.trace && local.trace.goals.length) {
      const goal = local.trace.goals.at(-1);
      if (persisted < local.trace.goals.length * 2 - 1 ||
          persisted < local.trace.goals.length * 2 && (local.time > goal.t + 2.05 || local.phase === 'finished')) {
        persisted = local.trace.goals.length * 2 -
          (local.time > goal.t + 2.05 || local.phase === 'finished' ? 0 : 1);
        previousTrace = local.trace;
        saveSessionTrace(local.trace).catch(() => {});
        if ($('replay-dialog').open) renderGoals();
      }
    }
  }
  const state = stateNow();
  const own = ownNow();
  events(state, own, now);
  if (now - lastHud > 70) { lastHud = now; updateHud(now); }
  if (replay.active) replay.tick(dt);
  else if (view && now - lastDraw >= (controls.quality === 'low' ? 28 : 14)) {
    const sinceDraw = Math.min(.1, (now - lastDraw) / 1000);
    lastDraw = now;
    const online = mode === 'lan';
    const drawn=view.draw(online ? onlineMotion.sample(state, own, now) : state, own, sinceDraw, {
      training: mode === 'training' || mode === 'quick' && !quickRun.finished ? local.training : null,
      hints: mode === 'quick' || course.hints,
      relayCourses:relay?.trainingCourse??null,relayCoursePoints:relay?.points??[],
      relayGates: relay && !relay.trainingCourse && !relay.survival && !relay.finished ? relay.points.slice(0,relay.solo?1:2).map((x,i)=>relayGate(x,i,relay.obstacles)) : null,
      relayObstacles: relay?.obstacles && !relay.trainingCourse ? relay.activeObstacles ?? movingRelayObstacles(0) : [], relayContacts: relay?.contact, survival:relay?.survival,
      partner: isShared() ? secondPilotId : undefined, partnerLens: partnerCamera, online });
    if(modeLoading && drawn) endModePaint(true);
  }
}
requestAnimationFrame(frame);
