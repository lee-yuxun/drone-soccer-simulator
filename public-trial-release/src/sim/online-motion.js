import { angleDelta, clamp, distance } from './flight.js';

const moving = new Set(['playing', 'penalty', 'golden']);
const lerp = (from, to, amount) => from + (to - from) * amount;
const angle = (from, to, amount) => from + angleDelta(from, to) * amount;

export function createOnlineMotion() {
  const frames = [];
  let jitter = 0;
  let cadence = .05;
  let displayTime;
  let drawnAt;

  function reset() {
    frames.length = 0;
    displayTime = drawnAt = undefined;
    jitter = 0;
    cadence = .05;
  }

  return {
    reset,
    receive(state, now) {
      const previous = frames.at(-1);
      if (!moving.has(state.phase) || previous && (state.id !== previous.state.id ||
          state.setNumber !== previous.state.setNumber || state.phase !== previous.state.phase ||
          state.time < previous.state.time || now - previous.receivedAt > 350)) reset();
      if (!moving.has(state.phase)) return;
      const last = frames.at(-1);
      if (last) {
        const interval = state.time - last.state.time;
        if (interval <= 0) return;
        const variation = Math.abs((now - last.receivedAt) / 1000 - interval);
        cadence = lerp(cadence, clamp(interval, .025, .1), .15);
        jitter = lerp(jitter, Math.min(.15, variation), .2);
      }
      frames.push({ state, receivedAt: now, drones: new Map(state.drones.map(drone => [drone.id, drone])) });
      if (frames.length > 12) frames.shift();
    },
    sample(state, own, now) {
      if (frames.length < 2 || frames.at(-1).state !== state) return state;
      const newest = frames.at(-1);
      // Start near one snapshot interval; increase the buffer only as arrival jitter requires.
      const delay = clamp(cadence + .012 + jitter * 2, .055, .145);
      const expected = state.time + clamp((now - newest.receivedAt) / 1000, 0, .06) - delay;
      if (displayTime === undefined) displayTime = expected;
      else {
        // Correct the playback rate gradually when updates arrive unevenly.
        const elapsed = clamp((now - drawnAt) / 1000, 0, .1);
        displayTime += elapsed * clamp(1 + (expected - displayTime) * 10, .65, 1.35);
      }
      drawnAt = now;
      displayTime = clamp(displayTime, frames[0].state.time, state.time);
      const right = Math.max(1, frames.findIndex(frame => frame.state.time >= displayTime));
      const before = frames[right - 1];
      const after = frames[right];
      const amount = clamp((displayTime - before.state.time) / (after.state.time - before.state.time), 0, 1);
      const shownGoalMotion = {};
      for (const [id, motion] of Object.entries(after.state.goalMotion ?? {})) {
        const candidate = motion.t <= displayTime ? motion : before.state.goalMotion?.[id];
        if (candidate) shownGoalMotion[id] = candidate;
      }
      return { ...state, time: displayTime, goalMotion: shownGoalMotion, drones: state.drones.map(drone => {
        if (drone.id === own) return drone;
        const older = before.drones.get(drone.id);
        const newer = after.drones.get(drone.id);
        if (!older || !newer || older.active !== drone.active || newer.active !== drone.active ||
            distance(older.p, newer.p) > 1.45) return drone;
        return { ...drone, p: {
          x: lerp(older.p.x, newer.p.x, amount), y: lerp(older.p.y, newer.p.y, amount), z: lerp(older.p.z, newer.p.z, amount),
        }, yaw: angle(older.yaw, newer.yaw, amount), pitch: angle(older.pitch, newer.pitch, amount),
        roll: angle(older.roll, newer.roll, amount) };
      }) };
    },
  };
}

// Preserve every meaningful control change within a 60 Hz budget while keeping
// the old bounded backlog and periodic heartbeat. Copy input values because the
// controller poller may reuse its object. This does not change server physics.
export function createOnlineInputSender() {
  let previous;
  let sentAt = -Infinity;
  return {
    reset() { previous = undefined; sentAt = -Infinity; },
    shouldSend(now, input, bufferedBytes) {
      if (!Number.isFinite(now) || bufferedBytes >= 2048 || now - sentAt < 16) return false;
      const changed = !previous || Object.keys(input).some(axis =>
        Math.abs(input[axis] - previous[axis]) >= .008 ||
        (input[axis] === 0 && previous[axis] !== 0));
      if (!changed && now - sentAt < 110) return false;
      previous = { ...input };
      sentAt = now;
      return true;
    },
  };
}
