import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineMotion } from '../src/sim/online-motion.js';

function state(time, { phase = 'playing', setNumber = 1, x = time, yaw = 0 } = {}) {
  const drone = id => ({ id, active: true, p: { x, y: 1, z: 0 }, yaw, pitch: 0, roll: 0 });
  return { id: 'match', phase, setNumber, time, drones: [drone('own'), drone('other')] };
}

test('uneven updates interpolate other drones while the local pilot uses the newest state', () => {
  const motion = createOnlineMotion();
  motion.receive(state(0), 0);
  motion.receive(state(.05), 35);
  motion.receive(state(.10), 125);
  const latest = state(.15);
  motion.receive(latest, 150);
  const first = motion.sample(latest, 'own', 150);
  const second = motion.sample(latest, 'own', 166);
  assert.strictEqual(first.drones[0], latest.drones[0]);
  assert.ok(first.drones[1].p.x > 0 && first.drones[1].p.x < latest.drones[1].p.x);
  assert.ok(second.drones[1].p.x > first.drones[1].p.x);
  for (let now = 183; now < 500; now += 16) {
    assert.ok(motion.sample(latest, 'own', now).drones[1].p.x <= latest.drones[1].p.x);
  }
});

test('interpolation takes the shortest angle and resets at pauses, new sets and long gaps', () => {
  const motion = createOnlineMotion();
  motion.receive(state(0, { yaw: Math.PI - .07 }), 0);
  const latest = state(.1, { yaw: -Math.PI + .07 });
  motion.receive(latest, 100);
  assert.ok(Math.abs(motion.sample(latest, null, 100).drones[1].yaw) > 3);

  const gap = state(.5);
  motion.receive(gap, 500);
  assert.strictEqual(motion.sample(gap, null, 500), gap);
  const pause = state(.5, { phase: 'break' });
  motion.receive(pause, 549);
  assert.strictEqual(motion.sample(pause, null, 549), pause);
  const restarted = state(.5, { setNumber: 2, x: -2 });
  motion.receive(restarted, 600);
  assert.strictEqual(motion.sample(restarted, null, 600), restarted);
});
