import assert from 'node:assert/strict';
import test from 'node:test';
import { goalAt } from '../src/sim/config.js';
import { droneAt, resolveGoalContact, crossedGoal } from '../src/sim/flight.js';
import { gameCreate, snapshot, tickGame } from '../src/sim/game.js';
import { goalRingPose, hitGoalRing } from '../src/sim/goal-motion.js';
import { createGoalDisplay } from '../src/sim/goal-display.js';
import { createOnlineMotion } from '../src/sim/online-motion.js';

const goal = goalAt(2);
const impact = x => ({ x, y: 0, z: 0, offsetY: -.08, offsetZ: .19 });

test('goal impact swings, overshoots and returns; a second impact accumulates within safe limits', () => {
  const initial = hitGoalRing(undefined, 1, impact(3.5));
  assert.equal(goalRingPose(initial, .99).x, 0);
  assert.ok(goalRingPose(initial, 1.17).x > .06);
  assert.ok(goalRingPose(initial, 1.17).twist > 0);
  assert.ok(goalRingPose(initial, 1.65).x < 0);
  assert.deepEqual(goalRingPose(initial, 4), { x: 0, tilt: 0, twist: 0 });
  const retrigger = hitGoalRing(initial, 1.18, impact(-7));
  assert.deepEqual(goalRingPose(retrigger, 1.18), goalRingPose(initial, 1.18));
  for (let t = 1.18; t < 4; t += .003) {
    const { x, tilt, twist } = goalRingPose(retrigger, t);
    assert.ok(Math.abs(x) <= .115 && Math.abs(tilt) <= .13 && Math.abs(twist) <= .095);
  }
});

test('clean centre pass still scores and does not move the hoop; actual rim contact rebounds', () => {
  const good = droneAt({ x: goal.x + .05, y: goal.y, z: goal.z });
  good.prev.x = goal.x - .2;
  good.v.x = 3.7;
  assert.equal(resolveGoalContact(good, goal, .28), undefined);
  assert.equal(crossedGoal(good, goal), false);
  good.prev.x = good.p.x;
  good.p.x = goal.x + .17;
  assert.equal(crossedGoal(good, goal), true);
  const hit = droneAt({ x: goal.x - .11, y: goal.y, z: goal.z + .26 });
  hit.prev.x = goal.x - .17;
  hit.v.x = 2.4;
  assert.ok(resolveGoalContact(hit, goal, .28).x > 2.4);
  assert.ok(hit.v.x < 0);
  const drift = droneAt({ x: goal.x - .11, y: goal.y, z: goal.z + .26 });
  drift.prev.x = goal.x - .17;
  drift.v.x = .05;
  assert.equal(resolveGoalContact(drift, goal, .28), undefined);
  assert.ok(drift.nextContacts.has(goal.id));
});

test('host publishes rim motion independently of scoring and old clients can omit it', () => {
  const game = gameCreate();
  const g = game.goals[1];
  const pilot = game.drones[0];
  Object.assign(pilot.p, { x: g.x - .11, y: g.y, z: g.z + .26 });
  pilot.v.x = 3.6;
  const before = snapshot(game);
  tickGame(game);
  const after = snapshot(game);
  assert.ok(after.goalMotion[g.id]);
  assert.deepEqual(before.goalMotion, {});
  assert.deepEqual(after.score, [0, 0]);
  assert.deepEqual(after.goals, gameCreate().goals);
  const lan = createOnlineMotion();
  const old = { ...before, time: 0 };
  delete old.goalMotion;
  lan.receive(old, 1000);
  lan.receive({ ...after, time: .05 }, 1050);
  const frame = { ...after, time: .1 };
  lan.receive(frame, 1100);
  const display = lan.sample(frame, pilot.id, 1100);
  assert.ok(display.time >= after.goalMotion[g.id].t);
  assert.equal(display.goalMotion[g.id], after.goalMotion[g.id]);
});

test('visible hoop uses goal dimensions while straps keep fixed top anchors', () => {
  const model = createGoalDisplay(goal, { length: 6, width: 3, height: 3 });
  const rim = model.mesh.getObjectByName('Padded rim');
  rim.geometry.computeBoundingBox();
  assert.ok(Math.abs(rim.geometry.boundingBox.max.y - goal.outer) < .001);
  const strapTop = mesh => mesh.geometry.attributes.position && mesh.position.clone()
    .add(mesh.position.clone().set(0, mesh.scale.y / 2, 0).applyQuaternion(mesh.quaternion));
  const strap = model.mesh.getObjectByName('Suspension strap');
  model.draw(null, 0);
  const fixed = strapTop(strap);
  model.draw(hitGoalRing(null, 0, impact(3)), .17);
  assert.ok(rim.parent.position.x > .04);
  assert.ok(strapTop(strap).distanceTo(fixed) < 1e-6);
  const floor = model.mesh.getObjectByName('Floor perspective guide');
  assert.ok(floor.position.x > goal.halfDepth && Math.abs(floor.position.z) > goal.outer);
  assert.equal(model.mesh.position.x, goal.x);
});
