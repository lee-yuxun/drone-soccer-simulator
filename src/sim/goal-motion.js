// Render-only suspension. The established goal contact and scoring plane stay fixed.
const DAMP = 2.8;
const RINGS = {
  x: { hz: 7, travel: .115, speed: .93 },
  tilt: { hz: 10, travel: .13, speed: 1.55 },
  twist: { hz: 12, travel: .095, speed: 1.35 },
};
const clip = (x, max) => Math.max(-max, Math.min(x, max));
const zero = { x: 0, tilt: 0, twist: 0 };
function advance(mode, position, velocity, elapsed) {
  if (elapsed > 2.5) return [0, 0];
  const { hz, travel } = mode;
  const c = Math.cos(hz * elapsed);
  const s = Math.sin(hz * elapsed);
  const b = (velocity + DAMP * position) / hz;
  const decay = Math.exp(-DAMP * elapsed);
  const p = decay * (position * c + b * s);
  const v = decay * (-hz * position * s + hz * b * c) - DAMP * p;
  return [clip(p, travel), v];
}
export function goalRingPose(motion, time) {
  if (!motion || time < motion.t) return zero;
  const elapsed = time - motion.t;
  return Object.fromEntries(Object.entries(RINGS).map(([axis, mode]) =>
    [axis, advance(mode, motion.p[axis], motion.v[axis], elapsed)[0]]));
}
export function hitGoalRing(previous, time, hit) {
  const { x, y, z, offsetY, offsetZ } = hit;
  const axial = x * .21;
  const p = {}, v = {};
  const impulse = { x: axial, tilt: -axial * (.85 - offsetY * 2.1) + y * .075,
    twist: axial * offsetZ * 2.1 + z * .11 };
  for (const [axis, mode] of Object.entries(RINGS)) {
    const old = previous && time >= previous.t
      ? advance(mode, previous.p[axis], previous.v[axis], time - previous.t) : [0, 0];
    p[axis] = old[0];
    v[axis] = clip(old[1] + impulse[axis], mode.speed);
  }
  // New objects preserve old LAN snapshots for interpolation.
  return { t: time, p, v };
}
