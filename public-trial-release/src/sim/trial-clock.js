export const TRIAL_MS = 15 * 60 * 1000;
export const trialKey = 'kleague:public-trial:deadline:v1';

export function readTrial(storage, now = Date.now()) {
  try {
    const raw = storage.getItem(trialKey);
    if (raw === null) return {status:'new'};
    const deadline = Number(raw);
    if (!Number.isSafeInteger(deadline) || deadline - now > TRIAL_MS) return {status:'unavailable'};
    return deadline > now ? {status:'active', deadline} : {status:'expired'};
  } catch { return {status:'unavailable'}; }
}

export function startTrial(storage, now = Date.now()) {
  const state = readTrial(storage, now);
  if (state.status !== 'new') return state;
  try {
    storage.setItem(trialKey, String(now + TRIAL_MS));
    return readTrial(storage, now);
  } catch { return {status:'unavailable'}; }
}

export function trialCountdown(deadline, now = Date.now()) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
