import assert from 'node:assert/strict';
import test from 'node:test';
import { STEP } from '../src/sim/config.js';
import { neutral } from '../src/sim/flight.js';
import { doAction, tickGame } from '../src/sim/game.js';
import { advanceQuickExperience, createQuickGame, cueStick, newQuickExperience, quickPhases, quickRemaining } from '../src/sim/quick-experience.js';

function run(game, seconds, input) {
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) tickGame(game, input);
}

test('quick experience allocates one minute to practice, two to AI and one to score attack', () => {
  const start = 10000;
  const session = newQuickExperience(start);
  assert.deepEqual(quickPhases.map(phase => phase.endsAt), [15000, 30000, 45000, 60000, 180000, 240000]);
  assert.equal(quickRemaining(session, start), 240000);
  assert.equal(advanceQuickExperience(session, start + 10000, true), false);
  assert.equal(session.phase, 0);
  assert.equal(advanceQuickExperience(session, start + 59999, true), true);
  assert.equal(session.phase, 3);
  assert.deepEqual(session.outcomes.slice(0, 4), [true, null, null, null]);
  assert.equal(advanceQuickExperience(session, start + 60000, true), true);
  assert.equal(quickPhases[session.phase].mode, 'match');
  assert.equal(advanceQuickExperience(session, start + 179999, [2, 1]), false);
  assert.equal(advanceQuickExperience(session, start + 180000, [2, 1]), true);
  assert.equal(quickPhases[session.phase].mode, 'brush');
  assert.equal(quickRemaining(session, start + 239000), 1000);
  assert.equal(advanceQuickExperience(session, start + 240000, [3, 0]), true);
  assert.deepEqual(session.outcomes.slice(4), [[2, 1], [3, 0]]);
  assert.equal(session.finished, true);
  assert.equal(quickRemaining(session, start + 241000), 0);
});

test('quick flight starts aligned, supports keyboard practice and scores in both real competition modes', () => {
  const controls = createQuickGame(0);
  const student = controls.drones[0];
  assert.ok(!student.armed);
  doAction(controls, student.id, 'arm');
  run(controls, 1, { [student.id]: { ...neutral(), throttle: .6 } });
  assert.equal(controls.training.stage, 1);

  for (const index of [4, 5]) {
    const game = createQuickGame(index);
    assert.equal(game.drones.length, index === 4 ? 6 : 1);
    assert.equal(game.goals.length, index === 4 ? 2 : 1);
    const [striker] = game.drones;
    assert.ok(striker.armed);
    assert.equal(striker.p.y, 2);
    assert.equal(game.remaining, index === 4 ? 120 : 60);
    run(game, 2.05, { [striker.id]: { ...neutral(), pitch: 1 } });
    assert.equal(game.score[0], 1);
    assert.ok(game.blocked[0]);
  }
});

test('stick demonstration follows Mode 1 and Mode 2 axis placement', () => {
  assert.deepEqual(['throttle', 'pitch', 'roll', 'yaw'].map(axis => cueStick(axis, 1)), ['right', 'left', 'right', 'left']);
  assert.deepEqual(['throttle', 'pitch', 'roll', 'yaw'].map(axis => cueStick(axis, 2)), ['left', 'right', 'right', 'left']);
});
