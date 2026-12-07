import assert from 'node:assert/strict';
import test from 'node:test';
import { STEP } from '../src/sim/config.js';
import { neutral } from '../src/sim/flight.js';
import { doAction, tickGame } from '../src/sim/game.js';
import { advanceQuickExperience, createQuickGame, cueStick, newQuickExperience, quickPhases, quickRemaining } from '../src/sim/quick-experience.js';

function run(game, seconds, input) {
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) tickGame(game, input);
}

test('completed controls advance immediately to score attack and AI with separate briefings', () => {
  const start = 10000;
  const session = newQuickExperience(start);
  assert.equal(quickRemaining(session, start), 60000);
  assert.equal(advanceQuickExperience(session, start + 500, false), false);
  for (const [index, elapsed] of [2500, 5000, 7500, 10000].entries()) {
    assert.equal(advanceQuickExperience(session, start + elapsed, true), true);
    assert.equal(session.phase, index + 1);
    if (index < 3) assert.equal(quickRemaining(session, start + elapsed), 60000 - elapsed);
  }
  assert.deepEqual(session.outcomes.slice(0, 4), [true, true, true, true]);
  assert.equal(quickPhases[session.phase].mode, 'brush');
  assert.equal(session.briefing, true);
  assert.equal(quickRemaining(session, start + 10000), 5000);
  assert.equal(advanceQuickExperience(session, start + 14999), false);
  assert.equal(advanceQuickExperience(session, start + 15000), true);
  assert.equal(session.briefing, false);
  assert.equal(quickRemaining(session, start + 15000), 60000);
  assert.equal(advanceQuickExperience(session, start + 74999, [3, 0]), false);
  assert.equal(advanceQuickExperience(session, start + 75000, [3, 0]), true);
  assert.equal(quickPhases[session.phase].mode, 'match');
  assert.equal(session.briefing, true);
  assert.equal(quickRemaining(session, start + 75000), 5000);
  assert.equal(advanceQuickExperience(session, start + 79999), false);
  assert.equal(advanceQuickExperience(session, start + 80000), true);
  assert.equal(session.briefing, false);
  assert.equal(quickRemaining(session, start + 80000), 60000);
  assert.equal(advanceQuickExperience(session, start + 139999, [2, 1]), false);
  assert.equal(advanceQuickExperience(session, start + 140000, [2, 1]), true);
  assert.deepEqual(session.outcomes.slice(4), [[3, 0], [2, 1]]);
  assert.equal(session.finished, true);
  assert.equal(quickRemaining(session, start + 141000), 0);
});

test('practice time runs out once for all unfinished controls', () => {
  const session = newQuickExperience(0);
  assert.equal(advanceQuickExperience(session, 1000, true), true);
  assert.equal(advanceQuickExperience(session, 59999, false), false);
  assert.equal(advanceQuickExperience(session, 60000, false), true);
  assert.deepEqual(session.outcomes.slice(0, 4), [true, false, false, false]);
  assert.equal(quickPhases[session.phase].mode, 'brush');
  assert.equal(quickRemaining(session, 60000), 5000);
  assert.equal(advanceQuickExperience(session, 66000), true);
  assert.equal(quickRemaining(session, 66000), 60000);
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
    assert.equal(game.drones.length, index === 4 ? 1 : 6);
    assert.equal(game.goals.length, index === 4 ? 1 : 2);
    const [striker] = game.drones;
    assert.ok(striker.armed);
    assert.equal(striker.p.y, 2);
    assert.equal(game.remaining, 60);
    run(game, 2.05, { [striker.id]: { ...neutral(), pitch: 1 } });
    assert.equal(game.score[0], 1);
    assert.ok(game.blocked[0]);
  }
});

test('stick demonstration follows Mode 1 and Mode 2 axis placement', () => {
  assert.deepEqual(['throttle', 'pitch', 'roll', 'yaw'].map(axis => cueStick(axis, 1)), ['right', 'left', 'right', 'left']);
  assert.deepEqual(['throttle', 'pitch', 'roll', 'yaw'].map(axis => cueStick(axis, 2)), ['left', 'right', 'right', 'left']);
});
