import { field, goalAt } from './config.js';
import { point } from './flight.js';

export const quickDuration = 240000;

const stage = (x, y, z, extra) => ({ type: 'point', p: point(x, y, z), radius: .36, ...extra });
const awayGoal = goalAt(2);
const homeGoal = goalAt(-2);
const drill = (title, start, stages, extra) => ({
  title, start, stages, field, goals: [], previewStages: 1, limit: quickDuration / 1000, ...extra,
});

export const quickPhases = [
  {
    title: '基本操控', endsAt: 70000,
    prompts: ['解鎖馬達，垂直升到 0.9 m 的提示圈。', '保持高度，向前飛過提示圈。',
      '機頭朝前，向右平移到下一個提示圈。', '留在提示圈內，把機頭向右轉。'],
    level: drill('基本操控', [-1.45, .9, 0, 0], [
      stage(-1.45, .9, 0), stage(-.15, .9, 0), stage(-.15, .9, .65),
      stage(-.15, .9, .65, { type: 'turn', radius: .5, yaw: Math.PI / 4 }),
    ]),
  },
  {
    title: '進攻得分', endsAt: 155000,
    prompts: ['保持門心高度，向前讓整台無人機正面穿門。', '得分了！繞開球門，回到己方半場。'],
    level: drill('進攻得分', [-.35, awayGoal.y, 0, 0], [
      stage(awayGoal.x, awayGoal.y, awayGoal.z, { type: 'goal', gate: awayGoal.id, radius: .11 }),
      stage(-.65, 1.35, 0, { type: 'home', radius: .55 }),
    ], { goals: [awayGoal], airborneStart: true }),
  },
  {
    title: '防守攔截', endsAt: quickDuration,
    prompts: ['向左平移到門前提示圈，攔下直線飛來的藍隊得分手。'],
    level: drill('防守攔截', [-1.45, homeGoal.y, .62, 0], [
      stage(-1.45, homeGoal.y, 0, { type: 'defend', radius: .33 }),
    ], { goals: [homeGoal], airborneStart: true, opponent: 'attack', opponentStart: [1.4, homeGoal.y, 0] }),
  },
];

export function newQuickExperience(now) {
  return { startedAt: now, phase: 0, outcomes: quickPhases.map(() => null), finished: false };
}

export function quickRemaining(run, now) {
  return run.finished ? 0 : Math.max(0, run.startedAt + quickDuration - now);
}

// Evaluate the shared clock before accepting a completion or a skip.
export function advanceQuickExperience(run, now, outcome) {
  if (run.finished) return false;
  const previous = run.phase;
  while (run.phase < quickPhases.length && now >= run.startedAt + quickPhases[run.phase].endsAt) {
    run.outcomes[run.phase++] = 'timeout';
  }
  if (run.phase === previous && outcome) run.outcomes[run.phase++] = outcome;
  run.finished = run.phase >= quickPhases.length;
  return previous !== run.phase;
}
