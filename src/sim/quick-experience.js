import { courseDefaults, field, goalAt } from './config.js';
import { point } from './flight.js';
import { gameCreate } from './game.js';

export const quickDuration = 240000;

const stage = (x, y, z, extra) => ({ type: 'point', p: point(x, y, z), radius: .29, ...extra });
const awayGoal = goalAt(2);
const drill = (title, stages, airborneStart = true) => ({
  title, start: [-1.45, .9, 0, 0], stages, field, goals: [], previewStages: 1, airborneStart,
});
const cue = (axis, direction, key, text) => ({ axis, direction, key, text });

export const quickPhases = [
  {
    title: '油門升降', endsAt: 15000, mode: 'training',
    cues: [cue('throttle', 'up', 0, '解鎖馬達，輕推油門讓無人機升到 0.9 m。接近提示圈時回中。'),
      cue('throttle', 'down', 1, '輕拉油門降低高度。到達 0.45 m 的提示圈再回中。')],
    level: drill('油門升降', [stage(-1.45, .9, 0), stage(-1.45, .45, 0, { radius: .18 })], false),
  },
  {
    title: '前進與後退', endsAt: 30000, mode: 'training',
    cues: [cue('pitch', 'up', 4, '保持高度，輕推俯仰桿向前。快到提示圈時回中。'),
      cue('pitch', 'down', 5, '保持機頭朝前，輕拉俯仰桿倒飛回起點。')],
    level: drill('前進與後退', [stage(-.3, .9, 0), stage(-1.45, .9, 0)]),
  },
  {
    title: '左右平移', endsAt: 45000, mode: 'training',
    cues: [cue('roll', 'right', 7, '機頭保持朝前，輕推滾轉桿向右平移，進圈後回中。'),
      cue('roll', 'left', 6, '輕推滾轉桿向左平移，到另一側提示圈時回中。')],
    level: drill('左右平移', [stage(-1.45, .9, .65), stage(-1.45, .9, -.55)]),
  },
  {
    title: '轉動機頭', endsAt: 60000, mode: 'training',
    cues: [cue('yaw', 'right', 3, '保持位置與高度，輕推偏航桿，把機頭向右轉約 45°。'),
      cue('yaw', 'left', 2, '輕推偏航桿向左，讓機頭轉回正前方。')],
    level: drill('轉動機頭', [
      stage(-1.45, .9, 0, { type: 'turn', radius: .48, yaw: Math.PI / 4 }),
      stage(-1.45, .9, 0, { type: 'turn', radius: .48, yaw: 0 }),
    ]),
  },
  { title: 'AI 對戰', endsAt: 180000, mode: 'match' },
  { title: '單人刷分賽', endsAt: quickDuration, mode: 'brush' },
];

export const quickCues = {
  attack: cue('pitch', 'up', 4, '把機頭對準藍色球門，保持 2 m 高度，向前完整穿門。'),
  defend: cue('roll', 'left', 6, '藍隊進攻中。用左右平移移到紅門前，擋住藍隊得分手的路線。'),
  returnHome: cue('yaw', 'right', 3, '進球後在門外轉向，從球門旁繞回己方半場，再發動進攻。'),
};

export function cueStick(axis, mode) {
  return axis === 'yaw' || axis === (mode === 1 ? 'pitch' : 'throttle') ? 'left' : 'right';
}

export function quickPhaseSeconds(index) {
  return (quickPhases[index].endsAt - (quickPhases[index - 1]?.endsAt ?? 0)) / 1000;
}

export function createQuickGame(index, controls) {
  const phase = quickPhases[index];
  const seconds = quickPhaseSeconds(index);
  const game = gameCreate({ mode: phase.mode, drill: phase.level && { ...phase.level, limit: seconds },
    profileId: 'course-3v3', pilotRole: 'striker', difficulty: 'easy',
    controls: { ...controls, stabilize: true }, course: courseDefaults,
    settings: { setSeconds: seconds, brushSeconds: phase.mode === 'brush' ? seconds : 0 } });
  if (game.match) {
    // The shared experience clock owns the changeover. Start ready to fly.
    game.phase = 'playing';
    game.remaining = seconds;
    const pilot = game.drones[0];
    pilot.p = point(-.65, awayGoal.y, 0);
    pilot.prev = { ...pilot.p };
    pilot.armed = true;
  }
  return game;
}

export function newQuickExperience(now) {
  return { startedAt: now, phase: 0, outcomes: quickPhases.map(() => null), practicePassed: false, finished: false };
}

export function quickRemaining(run, now) {
  return run.finished ? 0 : Math.max(0, run.startedAt + quickDuration - now);
}

export function advanceQuickExperience(run, now, result) {
  if (run.finished) return false;
  const previous = run.phase;
  while (run.phase < quickPhases.length && now >= run.startedAt + quickPhases[run.phase].endsAt) {
    run.outcomes[run.phase++] = result;
    result = null;
  }
  if (run.phase === previous) return false;
  run.practicePassed = false;
  run.finished = run.phase === quickPhases.length;
  return true;
}
