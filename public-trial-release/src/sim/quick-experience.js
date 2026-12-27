import { courseDefaults, field, goalAt, radius } from './config.js';
import { point, angleDelta } from './flight.js';
import { gameCreate } from './game.js';
import { homeGoalFor,goalkeeperTarget } from './soccer-ai.js';
import { aiTuning } from './ai-intensity.js';

const practiceDuration = 60000;
const exerciseDuration = 30000;
const briefingDuration = 5000;
const roundDuration = 60000;

const stage = (x, y, z, extra) => ({ type: 'point', p: point(x, y, z), radius: .29, ...extra });
const awayGoal = goalAt(2);
const homeGoal = goalAt(-2);
const drill = (title, stages, airborneStart = true) => ({
  title, start: [-1.45, .9, 0, 0], stages, field, goals: [], previewStages: 1, airborneStart,
});
const cue = (axis, direction, key, text) => ({ axis, direction, key, text });

export const quickPhases = [
  {
    title: '油門升降', mode: 'training',
    cues: [cue('throttle', 'up', 0, '解鎖馬達，輕推油門讓無人機升到 0.9 m。接近提示圈時回中。'),
      cue('throttle', 'down', 1, '輕拉油門降低高度。到達 0.45 m 的提示圈再回中。')],
    level: drill('油門升降', [stage(-1.45, .9, 0), stage(-1.45, .45, 0, { radius: .18 })], false),
  },
  {
    title: '前進與後退', mode: 'training',
    cues: [cue('pitch', 'up', 4, '保持高度，輕推俯仰桿向前。快到提示圈時回中。'),
      cue('pitch', 'down', 5, '保持機頭朝前，輕拉俯仰桿倒飛回起點。')],
    level: drill('前進與後退', [stage(-.3, .9, 0), stage(-1.45, .9, 0)]),
  },
  {
    title: '左右平移', mode: 'training',
    cues: [cue('roll', 'right', 7, '機頭保持朝前，輕推滾轉桿向右平移，進圈後回中。'),
      cue('roll', 'left', 6, '輕推滾轉桿向左平移，到另一側提示圈時回中。')],
    level: drill('左右平移', [stage(-1.45, .9, .65), stage(-1.45, .9, -.55)]),
  },
  {
    title: '轉動機頭', mode: 'training',
    cues: [cue('yaw', 'right', 3, '保持位置與高度，輕推偏航桿，把機頭向右轉約 45°。'),
      cue('yaw', 'left', 2, '輕推偏航桿向左，讓機頭轉回正前方。')],
    level: drill('轉動機頭', [
      stage(-1.45, .9, 0, { type: 'turn', radius: .48, yaw: Math.PI / 4 }),
      stage(-1.45, .9, 0, { type: 'turn', radius: .48, yaw: 0 }),
    ]),
  },
  {
    title: '得分練習', mode: 'training', exercise: 'score',
    cues: [cue('pitch', 'up', 4, '保持 2 m 高度，向前飛，讓整台無人機從正面穿過藍色球門。進 1 球就完成。')],
    level: { ...drill('得分練習', [stage(awayGoal.x, awayGoal.y, 0, { type: 'goal', gate: awayGoal.id })]),
      start: [-.65, awayGoal.y, 0, 0], goals: [awayGoal] },
  },
  {
    title: '防守練習', mode: 'training', exercise: 'defend',
    level: { ...drill('防守練習', [stage(-1.5, homeGoal.y, 0, { type: 'defend' })]),
      start: [-1.5, homeGoal.y, .48, 0], goals: [homeGoal], opponent: 'attack', opponentStart: [1.3, homeGoal.y, 0] },
  },
  { title: '單人刷分賽', mode: 'brush', briefing: '在 1 分鐘內盡量得分。整台無人機從正面穿過球門得 1 分。進球後繞門回到己方半場，再進攻。' },
  { title: 'AI 對戰', mode: 'match', briefing: '在 1 分鐘內突破 AI 防守，正面穿門得分。藍隊進攻時，回到紅門前攔截。' },
];

export const quickControlCount = quickPhases.filter(phase => phase.mode === 'training' && !phase.exercise).length;

export const quickCues = {
  attack: cue('pitch', 'up', 4, '把機頭對準藍色球門，保持 2 m 高度，向前完整穿門。'),
  defend: cue('roll', 'left', 6, '藍隊進攻中。用左右平移移到紅門前，擋住藍隊得分手的路線。'),
  returnHome: cue('yaw', 'right', 3, '進球後在門外轉向，從球門旁繞回己方半場，再發動進攻。'),
};

// Guidance for the on-screen simulated sticks only. Never inject player input.
const directionCues = {
  throttle: { positive: cue('throttle', 'up', 0, '高度偏低，輕推油門向上。'),
    negative: cue('throttle', 'down', 1, '高度偏高，輕拉油門向下。') },
  pitch: { positive: cue('pitch', 'up', 4, '輕推俯仰桿向前，接近目標時回中。'),
    negative: cue('pitch', 'down', 5, '輕拉俯仰桿向後，接近目標時回中。') },
  roll: { positive: cue('roll', 'right', 7, '輕推滾轉桿向右，接近目標時回中。'),
    negative: cue('roll', 'left', 6, '輕推滾轉桿向左，接近目標時回中。') },
  yaw: { positive: cue('yaw', 'right', 3, '輕推偏航桿向右轉，對準後回中。'),
    negative: cue('yaw', 'left', 2, '輕推偏航桿向左轉，對準後回中。') },
};
const holdCue = (text = '雙桿回中央，保持目前位置與高度。') => cue(null, 'center', null, text);
const correction = (axis, error) => directionCues[axis][error > 0 ? 'positive' : 'negative'];
const frameError = (pilot, target) => {
  const dx = target.x - pilot.p.x, dz = target.z - pilot.p.z;
  return {
    throttle: target.y - pilot.p.y,
    pitch: Math.cos(pilot.yaw) * dx + Math.sin(pilot.yaw) * dz,
    roll: -Math.sin(pilot.yaw) * dx + Math.cos(pilot.yaw) * dz,
  };
};

export function adaptiveQuickCue(game, phaseIndex) {
  const phase = quickPhases[phaseIndex];
  const pilot = game?.drones?.[0];
  if (!phase || !pilot || !pilot.active || pilot.flipped || pilot.recovering) return holdCue();
  const run = game.training;
  if (run?.result) return holdCue();
  const activeStage = run?.level?.stages[run.stage];
  const defaultCue = phase.cues?.[run?.stage ?? 0];
  const blocked = Boolean(game.blocked?.[0]);
  const threat = game.mode === 'match' && game.drones.some(drone => drone.team === 1 &&
    drone.role === 'striker' && drone.active && drone.p.x < -.45 && drone.v.x < -.15);
  const defending = phase.exercise === 'defend' || (!activeStage && !blocked && threat);
  const scoring = activeStage?.type === 'goal' || (!activeStage && !defending && !blocked);
  const opposing = game.goals?.find(goal => goal.direction === 1) ?? awayGoal;
  const own = game.goals?.find(goal => goal.direction === -1) ?? homeGoal;
  let target = activeStage?.p;

  if (blocked && !activeStage) {
    const progress = (pilot.p.x - opposing.x) * opposing.direction;
    const clearance = opposing.outer + radius + .27;
    const lane = (Math.sign(pilot.p.z - opposing.z) || 1) * clearance + opposing.z;
    const boundary = opposing.halfDepth + radius;
    // Return around the outside of the scoring ring, not backwards through it.
    target = progress >= -boundary - .22
      ? point(Math.abs(pilot.p.z - opposing.z) < clearance - .08 ?
        opposing.x + opposing.direction * (boundary + .21) : -.7, opposing.y, lane)
      : point(-.7, opposing.y, pilot.p.z);
  } else if (scoring) {
    // Align with the opening, then continue through it far enough for the ball.
    target = point(opposing.x + opposing.direction * (opposing.halfDepth + radius + .2),
      opposing.y, opposing.z);
  } else if (defending && !target) {
    target = point(own.x + .5, own.y, own.z);
  }
  if (!target) return holdCue();

  const error = frameError(pilot, target);
  // A goal has a much smaller opening than the practice waypoints.
  const altitudeTolerance = scoring ? .05 : activeStage?.type === 'point' ? .10 : .13;
  if (Math.abs(error.throttle) > altitudeTolerance) return correction('throttle', error.throttle);

  if (activeStage?.type === 'turn') {
    // Position recovery takes precedence if drifting outside the turn marker.
    if (Math.hypot(error.pitch, error.roll) < .23) {
      const yaw = angleDelta(pilot.yaw, activeStage.yaw);
      return Math.abs(yaw) > .20 ? correction('yaw', yaw) : holdCue();
    }
  }
  // Corrections are in the simulated craft's local frame, not screen/world axes.
  // During goal practice align the lateral component before advancing in X.
  let axes = ['pitch', 'roll'];
  if (scoring && pilot.p.x < opposing.x - .15 && Math.abs(pilot.p.z - opposing.z) > .05) {
    const lateral = frameError(pilot, point(pilot.p.x, pilot.p.y, opposing.z));
    const axis = Math.abs(lateral.pitch) >= Math.abs(lateral.roll) ? 'pitch' : 'roll';
    return correction(axis, lateral[axis]);
  }
  if (defaultCue && axes.includes(defaultCue.axis) && !scoring) {
    axes = [defaultCue.axis, ...axes.filter(axis => axis !== defaultCue.axis)];
  } else if (Math.abs(error.roll) > Math.abs(error.pitch)) {
    axes.reverse();
  }
  const positionTolerance = scoring ? .055 : defending ? .12 : .10;
  const axis = axes.find(axis => Math.abs(error[axis]) > positionTolerance);
  if (axis) return correction(axis, error[axis]);
  return holdCue(defending ? '雙桿回中央，留在紅門前的防守位置。' :
    blocked ? '雙桿回中央，等待全隊完成返場。' : undefined);
}

export function cueStick(axis, mode) {
  return axis === 'yaw' || axis === (mode === 1 ? 'pitch' : 'throttle') ? 'left' : 'right';
}

export function createQuickGame(index, controls, intensities = {}) {
  const phase = quickPhases[index];
  const seconds = roundDuration / 1000;
  const game = gameCreate({ mode: phase.mode,
    drill: phase.level && { ...phase.level, limit: (phase.exercise ? exerciseDuration : practiceDuration) / 1000 },
    profileId: 'course-3v3', pilotRole: 'striker', difficulty: 'easy',
    attackLevel: intensities.attackLevel, defenseLevel: intensities.defenseLevel,
    controls: { ...controls, stabilize: true }, course: courseDefaults,
    settings: { setSeconds: seconds, brushSeconds: phase.mode === 'brush' ? seconds : 0 } });
  if (game.match) {
    // The experience owns the briefing. This game starts ready to fly once it ends.
    game.phase = 'playing';
    game.remaining = seconds;
    const pilot = game.drones[0];
    pilot.p = point(-.65, awayGoal.y, 0);
    pilot.prev = { ...pilot.p };
    pilot.armed = true;
    if(phase.mode==='match' && Number.isInteger(game.defenseLevel)) {
      // A quick match opens directly into active play, unlike the normal
      // match's takeoff countdown. Stage its virtual teammates and opponents
      // once at game creation so the player faces a ready formation.
      for(const drone of game.drones.slice(1)){
        const side=drone.team===0?-1:1,goal=homeGoalFor(game,drone.team);
        const tuning=aiTuning(drone.role,game.difficulty,game.attackLevel,game.defenseLevel);
        const start=drone.role==='defender'&&goal?goalkeeperTarget(game,drone,tuning):
          drone.role==='striker'?point(side*.85,1.9,.14*side):
          point(side*1.05,1.55,side*.72);
        drone.p={...start};drone.prev={...start};drone.armed=true;
      }
    }
  }
  return game;
}

export function newQuickExperience(now) {
  return { deadline: now + practiceDuration, phase: 0, outcomes: quickPhases.map(() => null), briefing: false, finished: false };
}

export function quickRemaining(run, now) {
  return run.finished ? 0 : Math.max(0, run.deadline - now);
}

export function advanceQuickExperience(run, now, result) {
  if (run.finished) return false;
  const expired = now >= run.deadline;
  if (run.briefing) {
    if (!expired) return false;
    run.briefing = false;
    run.deadline = now + roundDuration;
    return true;
  }

  const phase = quickPhases[run.phase];
  if (phase.mode === 'training') {
    if (!expired && result !== true) return false;
    run.outcomes[run.phase++] = result === true;
    if (expired && !phase.exercise) {
      while (run.phase < quickControlCount) run.outcomes[run.phase++] = false;
    }
    const next = quickPhases[run.phase];
    if (next.mode === 'training') {
      if (next.exercise) run.deadline = now + exerciseDuration;
      return true;
    }
  } else {
    if (!expired) return false;
    run.outcomes[run.phase++] = result;
  }

  run.finished = run.phase === quickPhases.length;
  if (!run.finished) {
    run.briefing = true;
    run.deadline = now + briefingDuration;
  }
  return true;
}
