// Sports-only virtual opponent tuning; does not alter human input or match rules.
const legacyGain = { easy: .75, normal: 1.12, hard: 1.55 };
export const aiLevelFromDifficulty = difficulty => ({ easy: 3, normal: 5, hard: 8 }[difficulty] ?? 5);
export const aiLevel = (value, fallback = 5) => {
  const n = typeof value === 'number' || typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : fallback;
};
export function aiTuning(role, difficulty, attackLevel, defenseLevel) {
  const defense = role === 'defender' || role === 'sweeper';
  const supplied = defense ? defenseLevel : attackLevel;
  const level = aiLevel(supplied, null);
  if (level === null) return { level, gain: legacyGain[difficulty] ?? 1.1, authority: 1, tracking: null };
  // Ten increasing steps. Level 5 retains the original normal horizontal gain.
  const gain = level <= 5 ? .48 + (level - 1) * .16 : 1.12 + (level - 5) * .13;
  return { level, gain, authority: .46 + .06 * (level - 1), tracking: (level - 1) / 9 };
}
export function applyAIIntensity(input, tuning) {
  return { ...input, pitch: input.pitch * tuning.authority, roll: input.roll * tuning.authority,
    throttle: input.throttle * tuning.authority };
}
export function returnReminderTeams(state) {
  if (!state || !['playing','golden'].includes(state.phase) || state.penalty || state.paused) return [];
  return [0,1].filter(team => state.blocked?.[team] === true);
}
