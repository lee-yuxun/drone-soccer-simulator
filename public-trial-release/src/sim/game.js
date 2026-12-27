import {obstacleField,courseSpawn} from './obstacle-course.js';
import { controlDefaults, courseDefaults, field, profiles, radius, rolesFor, secondPilotId, standardGoals, STEP, takeoffArea } from './config.js';
import { autopilot, boundDrone, clamp, collideDrones, crossedGoal, distance, droneAt, neutral, point,
  goalCoordinate, resolveGoalContact, stepDrone, turtle } from './flight.js';
import { evaluateTraining, levels, newTraining, tipDuration } from './training.js';
import { hitGoalRing } from './goal-motion.js';
import { newTrace, recordFrame, recordGoal } from './trace.js';
import { aiLevel, aiTuning, applyAIIntensity } from './ai-intensity.js';
import { goalkeeperTarget,coverTarget,soccerAttackTarget } from './soccer-ai.js';

const randomId = () => globalThis.crypto?.randomUUID?.() ?? (Date.now() + '-' + Math.random().toString(36).slice(2));
const homeSide = team => team === 0 ? -1 : 1;
const inHome = drone => drone.p.x * homeSide(drone.team) >= radius;
const timeValid = phase => ['playing', 'golden', 'penalty'].includes(phase);

function emit(game, type, data = {}) {
  const event = { id: game.id + ':' + ++game.eventId, type, t: game.time, ...data };
  game.events.push(event);
  if (game.events.length > 100) game.events.shift();
  if (game.trace && game.trace.events.length < 20000) game.trace.events.push(event);
  return event;
}

export function gameCreate(options = {}) {
  const { mode = 'free', level = 1, profileId = 'course-3v3', pilotId = 'pilot', roster = [],
    pilotRole, controls, course, settings, difficulty = 'normal', size } = options;
  const attackDuel = mode === 'match' && profileId === 'duel-1v1';
  const profile = (profileId === 'duel-1v1' && !attackDuel ? null : profiles[profileId]) ?? profiles['course-3v3'];
  const practice = mode === 'training' ? options.drill ?? levels[clamp(level - 1, 0, levels.length - 1)] : null;
  const match = mode === 'brush' || mode === 'match' || mode === 'lan';
  const brushSeconds = match && !attackDuel && [60, 120].includes(settings?.brushSeconds) ? settings.brushSeconds : mode === 'brush' ? 60 : 0;
  const duelBrush = (mode === 'match' || mode === 'brush') && brushSeconds > 0 && settings?.duelBrush === true;
  const soloBrush = brushSeconds > 0 && !duelBrush;
  const goals = standardGoals(field.length);
  const teamSize = attackDuel || brushSeconds ? 1 : size === 5 ? 5 : size === 3 ? 3 : profile.teamSize;
  const game = {
    id: randomId(), options, mode, pilotId, profileId, teamSize, difficulty, match, practice, attackDuel,
    attackLevel: aiLevel(options.attackLevel, null), defenseLevel: aiLevel(options.defenseLevel, null),
    teamNames: attackDuel ? (pilotRole === 'defender' ? ['守門方', '球機方'] : ['球機方', '守門方']) : options.teamNames,
    pilotRole: !brushSeconds && pilotRole === 'defender' ? 'defender' : 'striker',
    matchKind: attackDuel || duelBrush ? 'versus' : !soloBrush && ['versus', 'coop'].includes(options.matchKind) ? options.matchKind : 'solo',
    field: mode==='relay'&&options.relayCourse?{...obstacleField,obstacleCourse:true}:practice?.field ?? { ...field, height: settings?.height === 4 && !profile.manual ? 4 : field.height },
    goals: mode === 'relay' ? [] : practice?.goals ?? (soloBrush ? goals.filter(goal => goal.direction > 0) : goals),
    goalMotion: {},
    controls: { ...controlDefaults, ...controls }, manual: match && profile.manual,
    brushSeconds, soloBrush, duelBrush,
    setSeconds: attackDuel ? ([60, 120, 180].includes(settings?.setSeconds) ? settings.setSeconds : 60) : brushSeconds ||
      (profile.manual ? profile.setSeconds : settings?.setSeconds ?? profile.setSeconds),
    breakSeconds: profile.manual ? profile.breakSeconds : settings?.breakSeconds ?? profile.breakSeconds,
    events: [], eventId: 0, time: 0, phase: 'playing', remaining: 0, paused: false,
    setNumber: 1, score: [0, 0], wins: [0, 0], sets: [], setShootouts: [], shootout: null, blocked: [false, false],
    attackStart: [0, 0], penalties: [0, 0], penaltyQueue: [], penalty: null, seatSettings: {},
    training: practice ? newTraining(practice, { ...courseDefaults, ...course }) : null,
  };
  game.drones = createRoster(game, roster);
  if (practice?.airborneStart) {
    game.training.takeoffTarget = null;
    game.training.started = true;
  }
  if (match) {
    game.phase = 'countdown';
    game.remaining = 3;
    game.trace = newTrace(game);
  } else if (practice?.countdown) {
    game.phase = practice.stages[0]?.type === 'check' ? 'inspection' : 'countdown';
    game.remaining = practice.countdown;
  }
  return game;
}

function createRoster(game, roster) {
  if(game.mode==='relay'&&game.options.relayCourse)return game.options.relayCourse.map((gates,i)=>droneAt({id:i?secondPilotId:game.pilotId,team:i,...courseSpawn(gates)}));
  if (game.mode === 'relay') return [
    droneAt({id:game.pilotId,x:-1.45}),
    ...(game.options.relaySolo ? [] : [droneAt({id:secondPilotId,team:1,x:1.45,yaw:Math.PI})]),
  ];
  if (game.attackDuel) return [0, 1].map(team => {
    const role = team === 0 ? game.pilotRole : game.pilotRole === 'defender' ? 'striker' : 'defender';
    return droneAt({ id: team === 0 ? game.pilotId : secondPilotId, team, role,
      x: homeSide(team) * (role === 'striker' ? 2.6 : 1.45), yaw: team ? Math.PI : 0 });
  });
  if (game.brushSeconds) {
    const distance = game.field.length / 2 - takeoffArea.depth * .79;
    const pilot = droneAt({ id: game.pilotId, x: -distance });
    return game.duelBrush ? [pilot, droneAt({ id: secondPilotId, team: 1, x: distance, yaw: Math.PI })] : [pilot];
  }
  if (game.match) {
    const localRoster = game.mode === 'match' ? [{ id: game.pilotId, team: 0, role: game.pilotRole }] : roster;
    if (game.mode === 'match' && game.matchKind !== 'solo') {
      const versus = game.matchKind === 'versus';
      localRoster.push({ id: secondPilotId, team: versus ? 1 : 0,
        role: versus || game.pilotRole === 'defender' ? 'striker' : 'defender' });
    }
    return [0, 1].flatMap(team => rolesFor(game.teamSize).map((role, slot) => {
      const player = localRoster.find(seat => seat.team === team && seat.role === role);
      const sign = homeSide(team);
      return droneAt({ id: player?.id ?? 'AI-' + team + '-' + role, team, role, ai: !player,
        x: (game.field.length / 2 - takeoffArea.depth * (slot < 3 ? .79 : .28)) * sign,
        y: radius, z: slot === 0 ? 0 : (slot % 2 ? -1 : 1) * takeoffArea.span * .30,
        yaw: team ? Math.PI : 0,
      });
    }));
  }
  const start = game.practice?.start ?? [-1.45, radius, 0, 0];
  const [x, height, z, yaw] = start;
  const player = droneAt({ id: game.pilotId, x, y: game.practice?.airborneStart ? height : radius, z, yaw });
  if (game.practice?.airborneStart) player.armed = true;
  if (game.practice?.opponent) {
    const attacking = game.practice.opponent === 'attack';
    const [opponentX, opponentY, opponentZ] = game.practice.opponentStart ?? [attacking ? 1.3 : 1.5, radius, attacking ? 0 : .55];
    return [player, droneAt({ id: 'AI-training', team: 1, role: attacking ? 'striker' : 'defender',
      ai: true, x: opponentX, y: opponentY, z: opponentZ, yaw: Math.PI })];
  }
  return [player];
}

export function doAction(game, id, action) {
  const drone = game.drones.find(drone => drone.id === id);
  if (!drone || game.paused || game.phase === 'finished' || game.training?.result || game.training?.tipRemaining > 0) return;
  if (action === 'check' && game.phase === 'inspection') {
    game.training.checked = true;
    game.phase = 'countdown';
  }
  if (action === 'arm' && drone.active && !drone.flipped && !drone.recovering) {
    if (game.phase !== 'countdown' && timeValid(game.phase)) {
      drone.armed = !drone.armed;
      emit(game, drone.armed ? 'arm' : 'disarm', { player: id });
    } else if (game.match && !game.brushSeconds && !game.attackDuel && game.phase === 'countdown' && !drone.early) {
      drone.early = true;
      foul(game, drone, '提前解鎖起飛');
    }
  }
  if (action === 'stop') {
    drone.armed = false;
    emit(game, 'stop', { player: id });
  }
  if (action === 'turtle' && turtle(drone)) {
    if (game.training) {
      game.training.recovered = true;
      game.training.started = true;
    }
    emit(game, 'turtle', { player: id });
  }
}

function foul(game, drone, reason) {
  const team = 1 - drone.team;
  game.penalties[drone.team]++;
  if (!game.brushSeconds && !game.attackDuel && !game.penalty && game.penaltyQueue.length < 8) game.penaltyQueue.push(team);
  emit(game, 'foul', { team: drone.team, player: drone.id, reason });
}

function startPenalty(game, team = game.penaltyQueue.shift(), kind = 'foul') {
  const attacker = game.drones.find(drone => drone.team === team && drone.role === 'striker');
  const defender = game.drones.find(drone => drone.team !== team && drone.role === 'defender');
  game.penalty = { team, kind, attacker: attacker.id, defender: defender.id, lasts: 10,
    phase: game.phase, remaining: game.remaining };
  game.phase = 'penalty';
  for (const drone of game.drones) {
    drone.active = drone === attacker || drone === defender;
    if (!drone.active) continue;
    const x = (drone === attacker ? 0.45 : 1.51) * -homeSide(team);
    moveDrone(drone, x, drone === attacker ? 1.7 : 1.95, drone === attacker ? 0 : .42);
  }
  game.attackStart[team] = game.time;
  emit(game, 'penalty', { team, kind, round: game.shootout?.round });
}

function moveDrone(drone, x, y, z) {
  drone.p = point(x, y, z);
  drone.prev = { ...drone.p };
  drone.v = point();
  drone.crossing = {};
  drone.ownGoalDwell=0;drone.ownGoalDwellFouled=false;
  drone.contacts.clear();
  drone.roll = 0;
  drone.pitch = 0;
  drone.flipped = false;
  drone.recovering = 0;
  drone.yaw = drone.team ? Math.PI : 0;
}

function startShootoutAttempt(game) {
  const q=game.shootout;
  const team=q.attempt===0?q.first:1-q.first;
  startPenalty(game,team,'shootout');
}
function startShootout(game) {
  game.shootout={round:1,attempt:0,first:(game.setNumber-1)%2,score:[0,0]};
  game.remaining=0;
  game.blocked=[false,false];
  for(const drone of game.drones)drone.returnGoal=null;
  emit(game,'shootoutStart');
  startShootoutAttempt(game);
}
function endPenalty(game, scored = false) {
  if (!game.penalty) return;
  const penalty=game.penalty;
  game.phase=penalty.phase;
  game.remaining=penalty.remaining;
  game.penalty=null;
  for (const drone of game.drones) drone.active = true;
  if(penalty.kind==='shootout'){
    const q=game.shootout;
    if(scored)q.score[penalty.team]++;
    emit(game,'shootoutAttempt',{team:penalty.team,scored,round:q.round,score:[...q.score]});
    if(q.attempt===0){q.attempt=1;startShootoutAttempt(game);return;}
    if(q.score[0]!==q.score[1]){
      const winner=q.score[0]>q.score[1]?0:1;
      finishSet(game,winner,{rounds:q.round,score:[...q.score]});
      return;
    }
    q.round++;q.attempt=0;q.first=1-q.first;startShootoutAttempt(game);return;
  }
  emit(game, 'resume');
}
function finishSet(game,winner,shootout=null) {
  game.sets.push([...game.score]);
  game.setShootouts.push(shootout);
  game.shootout=null;
  for (const goal of game.trace.goals) if (goal.set === game.setNumber) goal.setEnded = true;
  game.wins[winner]++;
  if (game.wins[winner] === 2 || game.setNumber === 3) {
    game.phase = 'finished';game.remaining=0;
    emit(game, 'finished', { team: winner });
  } else {
    game.phase = 'break';
    game.remaining = game.breakSeconds;
    emit(game, 'setEnd', { team: winner });
  }
}
function advanceSet(game) {
  if (game.attackDuel) {
    const striker = game.drones.find(drone => drone.role === 'striker');
    const team = game.score[striker.team] > 0 ? striker.team : 1 - striker.team;
    game.wins[team] = 1;
    game.sets.push([...game.score]);
    for (const goal of game.trace.goals) goal.setEnded = true;
    game.remaining = 0;
    game.phase = 'finished';
    emit(game, 'finished', { team });
    return;
  }
  const winner = game.score[0] === game.score[1] ? null : game.score[0] > game.score[1] ? 0 : 1;
  if (game.brushSeconds) {
    game.sets.push([...game.score]);
    for (const goal of game.trace.goals) goal.setEnded = true;
    if (game.duelBrush && winner !== null) game.wins[winner]++;
    game.remaining = 0;
    game.phase = 'finished';
    emit(game, 'finished', { team: game.duelBrush ? winner : null });
    return;
  }
  if (winner === null) { startShootout(game); return; }
  finishSet(game,winner);
}

function nextSet(game) {
  game.setNumber++;
  game.score = [0, 0];
  game.blocked = [false, false];
  game.drones = createRoster(game, game.options.roster ?? []);
  game.phase = 'countdown';
  game.remaining = 3;
}

function registerScore(game, drone, goal) {
  if (drone.role !== 'striker' || homeSide(drone.team) === goal.direction) return false;
  if (game.penalty && drone.id !== game.penalty.attacker) return false;
  if(game.penalty?.kind==='shootout'){
    emit(game,'shootoutGoal',{team:drone.team,player:drone.id});
    endPenalty(game,true);return true;
  }
  if (game.match && !game.penalty && game.blocked[drone.team]) {
    if (game.time - (drone.lastReturnFoul ?? -10) > 1) {
      drone.lastReturnFoul = game.time;
      foul(game, drone, '全隊尚未回到己方半場');
    }
    return false;
  }
  if (game.mode !== 'training') game.score[drone.team]++;
  const event = emit(game, 'goal', { team: drone.team, player: drone.id, score: [...game.score] });
  if (game.trace) recordGoal(game.trace, event, drone, goal, game);
  if (game.match) {
    game.blocked[drone.team] = true;
    if(!game.brushSeconds&&!game.attackDuel)drone.returnGoal=goal.id;
    if (game.penalty) endPenalty(game);
    if (game.phase === 'golden') advanceSet(game);
  }
  return true;
}

function routeAroundGoal(drone, goal, target) {
  const progress = (drone.p.x - goal.x) * goal.direction;
  const midcourt = (target.x - goal.x) * goal.direction < -goal.halfDepth - radius;
  const boundary = goal.halfDepth + radius;
  if (!midcourt || progress < -boundary - .22) {
    if (drone.aiBypass?.goal === goal.id) drone.aiBypass = undefined;
    return;
  }
  if (progress < boundary && drone.aiBypass?.goal !== goal.id) return;
  if (drone.aiBypass?.goal !== goal.id) {
    const side = Math.sign(drone.p.z - goal.z) || (drone.team === 0 ? 1 : -1);
    drone.aiBypass = { goal: goal.id, side };
  }
  const lateral = (drone.p.z - goal.z) * drone.aiBypass.side;
  const clearance = goal.outer + radius + .27;
  target.z = goal.z + clearance * drone.aiBypass.side;
  target.y = Math.max(target.y, goal.y - .23);
  if (lateral < clearance - .08) {
    // Hold on the end-line side until the cage clears the outside of the ring.
    target.x = goal.x + goal.direction * (boundary + .21);
    target.y = goal.y;
  }
}

function aiControl(game, drone, index) {
  const defending = drone.role === 'defender';
  const sign = homeSide(drone.team);
  const goal = game.goals.find(goal => goal.direction === -sign);
  const tuning = aiTuning(drone.role, game.difficulty, game.attackLevel, game.defenseLevel);
  const { gain } = tuning;
  if (drone.flipped) {
    turtle(drone);
    return neutral();
  }
  if (!drone.recovering) drone.armed = true;
  let target;
  if (game.penalty && drone.id === game.penalty.defender) {
    target = goalkeeperTarget(game,drone,tuning);
  } else if (!game.penalty && game.blocked[drone.team]) {
    target = point((1.45 + index % 3 * .31) * sign, 1.42 + index % 2 * .52, (index % 5 - 2) * .36);
    if (inHome(drone)) target.x = drone.p.x;
    drone.aiApproach = false;
    drone.aiRetry = null;
  } else if (defending) {
    target = goalkeeperTarget(game,drone,tuning);
  } else if (drone.role === 'striker' && goal) {
    target = soccerAttackTarget(game,drone,goal,tuning);
  } else {
    target = coverTarget(game,drone,index,tuning);
  }
  for (const other of game.drones) {
    if (other === drone || !other.active) continue;
    const gap = distance(other.p, drone.p);
    if (gap <= .25 || gap > .43 || other.team !== drone.team || defending) continue;
    target.z += (drone.p.z - other.p.z) / gap * .3;
    target.y += (drone.p.y - other.p.y) / gap * .15;
  }
  if (game.match && !game.penalty) {
    for (const ring of game.goals) routeAroundGoal(drone, ring, target);
  }
  return applyAIIntensity(autopilot(drone, target, gain), tuning);
}

function observeContacts(game, drone) {
  for (const key of drone.nextContacts) {
    if (drone.contacts.has(key)) continue;
    drone.collisions++;
    emit(game, 'collision', { player: drone.id, obstacle: key, p: Object.values(drone.p) });
  }
  drone.contacts = drone.nextContacts;
}

function updateTrainingStart(game) {
  const run = game.training;
  if (run.started) return;
  const player = game.drones[0];
  if (!player.armed) return;
  const [x, height, z] = run.level.start;
  if (!run.takeoffTarget || (Math.hypot(player.p.x - x, player.p.z - z) <= .38 &&
      Math.abs(player.p.y - height) <= .17)) {
    run.started = true;
  }
}

export function tickGame(game, inputs = {}, dt = STEP) {
  if (game.paused || game.phase === 'finished' || game.training?.result) return;
  if (game.phase === 'inspection') return;
  if (game.phase === 'break' || game.phase === 'countdown') {
    game.remaining = Math.max(0, game.remaining - dt);
    if (game.remaining > 1e-7) return;
    if (game.phase === 'break') {
      nextSet(game);
      return;
    }
    game.phase = 'playing';
    game.remaining = game.match ? game.setSeconds : 0;
    game.attackStart = [game.time, game.time];
    if (game.training?.timedFromWhistle) game.training.started = true;
    emit(game, 'start');
    if (game.penaltyQueue.length) startPenalty(game);
    return;
  }
  const training = game.training;
  if (training?.tipRemaining > 0) {
    training.tipRemaining = Math.max(0, training.tipRemaining - dt);
    const progress = 1 - training.tipRemaining / tipDuration;
    const drone = game.drones[0];
    drone.roll = Math.PI * progress * progress * (3 - 2 * progress);
    drone.flipped = training.tipRemaining === 0;
    return;
  }
  game.time += dt;
  if (game.penalty) game.penalty.lasts -= dt;
  else if (game.match && game.phase === 'playing') game.remaining -= dt;
  const live = game.drones.filter(drone => drone.active);
  if (game.training) updateTrainingStart(game);
  const trainingGoals = [];
  let defended = false;
  const crossings = [];
  let retakePenalty=false;

  for (const [i, drone] of live.entries()) {
    const oldYaw = drone.yaw;
    const wasHome = inHome(drone);
    const input = drone.ai ? (
      !game.training || game.training.started || drone.role==='defender' && game.drones[0]?.armed ? aiControl(game, drone, i) : neutral()
    ) : inputs[drone.id] ?? neutral();
    drone.input = input;
    stepDrone(drone, input, dt, { ...game.controls, ...game.seatSettings[drone.id] },
      game.manual && !drone.ai);
    drone.yawDelta = drone.yaw - oldYaw;
    boundDrone(drone, game.field, game.controls.bounce);
    if (game.match && wasHome !== inHome(drone)) emit(game, 'half', { player: drone.id, home: !wasHome });
  }
  if (!game.duelBrush && game.mode !== 'relay') for (const [i, a] of live.entries()) {
    for (const b of live.slice(i + 1)) {
      collideDrones(a, b, game.controls.bounce);
      if (game.training && a.id === game.pilotId && a.nextContacts.has(b.id) &&
          distance(a.p, game.practice.stages[game.training.stage].p) < .47) defended = true;
    }
  }
  for (const drone of live) {
    for (const goal of game.goals) {
      if (game.duelBrush && goal.direction === homeSide(drone.team)) continue;
      const hit = resolveGoalContact(drone, goal, game.controls.bounce);
      if (hit) game.goalMotion[goal.id] = hitGoalRing(game.goalMotion[goal.id], game.time, hit);
      if (crossedGoal(drone, goal)) crossings.push({ drone, goal });
      // A scoring striker may return around the ring, but completing a
      // full reverse passage through the scoring ring is a foul until home.
      if(game.match&&!game.brushSeconds&&!game.attackDuel&&!game.penalty&&drone.returnGoal===goal.id){
        if(crossedGoal(drone,{...goal,id:goal.id+':reverse-return',direction:-goal.direction}))
          foul(game,drone,'得分後反穿球門返場');
      }
      // Count uninterrupted occupancy, not momentary entry. Reset only
      // after exiting the opening. All defending-side players are covered.
      if(game.match&&!game.brushSeconds&&!game.attackDuel&&homeSide(drone.team)===goal.direction&&(!game.penalty||drone.id===game.penalty.defender)){
        const inside=Math.abs(drone.p.x-goal.x)<=goal.halfDepth+radius&&goalCoordinate(drone.p,goal)<goal.inner;
        if(!inside){drone.ownGoalDwell=0;drone.ownGoalDwellFouled=false;}
        else{
          drone.ownGoalDwell=(drone.ownGoalDwell??0)+dt;
          if(drone.ownGoalDwell>=3-1e-7&&!drone.ownGoalDwellFouled){
            drone.ownGoalDwellFouled=true;foul(game,drone,'己方球門停留達3秒');
            if(game.penalty)retakePenalty=true;
          }
        }
      }
    }
  }
  for (const drone of live) observeContacts(game, drone);
  if (game.trace) recordFrame(game.trace, game.drones, game.time);

  if(retakePenalty&&game.penalty){
    const p=game.penalty;game.phase=p.phase;game.remaining=p.remaining;game.penalty=null;
    emit(game,'penaltyRetake',{team:p.team});startPenalty(game,p.team,p.kind);return;
  }
  for (const { drone, goal } of crossings) {
    if (game.phase === 'break' || game.phase === 'finished') break;
    if (game.training) {
      if (game.training.started && drone.id === game.pilotId) {
        trainingGoals.push(goal.id);
        emit(game, 'goal', { team: drone.team, player: drone.id });
      } else if (drone.ai && game.practice.opponentStart) {
        moveDrone(drone, ...game.practice.opponentStart);
        drone.aiApproach = false;
      }
    } else {const attempt=game.penalty;registerScore(game,drone,goal);if(attempt!==game.penalty&&attempt?.kind==='shootout')break;}
  }

  if (game.training) {
    const run = game.training;
    if (run.started || run.level.stages[run.stage].type === 'check') {
      evaluateTraining(run, game.drones[0], trainingGoals, dt, defended);
    }
    return;
  }
  if (!game.match || !timeValid(game.phase)) return;
  for(const drone of game.drones)if(drone.returnGoal&&inHome(drone))drone.returnGoal=null;
  if (game.penalty && game.penalty.lasts <= 0) endPenalty(game);
  if (!game.penalty) {
    for (const team of [0, 1]) {
      if (!game.blocked[team]) continue;
      const pilots = game.drones.filter(drone => drone.active && drone.team === team);
      const returned = game.brushSeconds ? pilots.some(inHome) : pilots.filter(drone => drone.p.y > radius + .02).every(inHome);
      if (returned) {
        game.blocked[team] = false;
        game.attackStart[team] = game.time;
        const goal = game.trace.goals.findLast(goal => goal.team === team && goal.returned == null);
        if (goal) goal.returned = game.time - goal.t;
        emit(game, 'return', { team });
      }
    }
    if (game.penaltyQueue.length) startPenalty(game);
    else if (game.phase === 'playing' && game.remaining <= 1e-7) advanceSet(game);
  }
}

export function snapshot(game) {
  return {
    id: game.id, mode: game.mode, profileId: game.profileId, brushSeconds: game.brushSeconds,
    soloBrush: game.soloBrush, duelBrush: game.duelBrush, attackDuel: game.attackDuel,
    field: game.field, goals: game.goals, goalMotion: { ...game.goalMotion },
    phase: game.phase, time: game.time, remaining: game.penalty?.lasts ?? game.remaining,
    setNumber: game.setNumber, score: game.score, blocked: game.blocked, wins: game.wins, sets: game.sets,
    shootout:game.shootout,setShootouts:game.setShootouts,
    teamNames: game.teamNames,
    penalties: game.penalties, penalty: game.penalty, events: game.events.slice(-20),
    drones: game.drones.map(({ id, team, role, ai, p, v, yaw, pitch, roll, armed, flipped, recovering,
      active, collisions, input }) =>
      ({ id, team, role, ai, p, v, yaw, pitch, roll, armed, flipped, recovering, active, collisions, input })),
    traceGoals: game.trace?.goals.map(({ highlight, ...summary }) => summary),
  };
}
