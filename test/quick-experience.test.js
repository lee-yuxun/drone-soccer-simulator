import assert from 'node:assert/strict';
import test from 'node:test';
import { STEP } from '../src/sim/config.js';
import { neutral } from '../src/sim/flight.js';
import { doAction, tickGame } from '../src/sim/game.js';
import { advanceQuickExperience, createQuickGame, cueStick, newQuickExperience, quickPhases, quickRemaining } from '../src/sim/quick-experience.js';

function run(game, seconds, input) {
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) tickGame(game, input);
}

test('controls and exercises advance on completion before score attack and AI briefings', () => {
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
  assert.equal(quickPhases[session.phase].exercise, 'score');
  assert.equal(quickRemaining(session, start + 10000), 30000);
  assert.equal(advanceQuickExperience(session, start + 11000, true), true);
  assert.equal(quickPhases[session.phase].exercise, 'defend');
  assert.equal(quickRemaining(session, start + 11000), 30000);
  assert.equal(advanceQuickExperience(session, start + 12000, true), true);
  assert.deepEqual(session.outcomes.slice(4, 6), [true, true]);
  assert.equal(quickPhases[session.phase].mode, 'brush');
  assert.equal(session.briefing, true);
  assert.equal(quickRemaining(session, start + 12000), 5000);
  assert.equal(advanceQuickExperience(session, start + 16999), false);
  assert.equal(advanceQuickExperience(session, start + 17000), true);
  assert.equal(session.briefing, false);
  assert.equal(quickRemaining(session, start + 17000), 60000);
  assert.equal(advanceQuickExperience(session, start + 76999, [3, 0]), false);
  assert.equal(advanceQuickExperience(session, start + 77000, [3, 0]), true);
  assert.equal(quickPhases[session.phase].mode, 'match');
  assert.equal(session.briefing, true);
  assert.equal(quickRemaining(session, start + 77000), 5000);
  assert.equal(advanceQuickExperience(session, start + 81999), false);
  assert.equal(advanceQuickExperience(session, start + 82000), true);
  assert.equal(session.briefing, false);
  assert.equal(quickRemaining(session, start + 82000), 60000);
  assert.equal(advanceQuickExperience(session, start + 141999, [2, 1]), false);
  assert.equal(advanceQuickExperience(session, start + 142000, [2, 1]), true);
  assert.deepEqual(session.outcomes.slice(6), [[3, 0], [2, 1]]);
  assert.equal(session.finished, true);
  assert.equal(quickRemaining(session, start + 143000), 0);
});

test('practice time runs out once for all unfinished controls', () => {
  const session = newQuickExperience(0);
  assert.equal(advanceQuickExperience(session, 1000, true), true);
  assert.equal(advanceQuickExperience(session, 59999, false), false);
  assert.equal(advanceQuickExperience(session, 60000, false), true);
  assert.deepEqual(session.outcomes.slice(0, 4), [true, false, false, false]);
  assert.equal(quickPhases[session.phase].exercise, 'score');
  assert.equal(quickRemaining(session, 60000), 30000);
  assert.equal(advanceQuickExperience(session, 90000, false), true);
  assert.equal(quickPhases[session.phase].exercise, 'defend');
  assert.equal(quickRemaining(session, 90000), 30000);
  assert.equal(advanceQuickExperience(session, 120000, false), true);
  assert.deepEqual(session.outcomes.slice(4, 6), [false, false]);
  assert.equal(quickPhases[session.phase].mode, 'brush');
  assert.equal(quickRemaining(session, 120000), 5000);
  assert.equal(advanceQuickExperience(session, 126000), true);
  assert.equal(quickRemaining(session, 126000), 60000);
});

test('scoring practice requires a complete crossing and defense requires intercepting the attacker', () => {
  const scoring = createQuickGame(4);
  run(scoring, 1, { pilot: { ...neutral(), pitch: 1 } });
  assert.equal(scoring.training.stage, 0);
  run(scoring, .8, { pilot: { ...neutral(), pitch: 1 } });
  assert.equal(scoring.training.stage, 1);
  assert.ok(scoring.events.some(event => event.type === 'goal' && event.player === 'pilot'));

  const defense = createQuickGame(5);
  run(defense, 3, {});
  assert.equal(defense.training.stage, 0);
  assert.ok(defense.drones[1].p.x > -2, 'AI circles back for another attempt');
  const intercept = createQuickGame(5);
  run(intercept, .2, { pilot: { ...neutral(), roll: -1 } });
  run(intercept, 2, {});
  assert.equal(intercept.training.stage, 1);
  assert.ok(intercept.events.some(event => event.type === 'collision' && event.obstacle === 'AI-training'));
});

test('quick flight starts aligned, supports keyboard practice and scores in both real competition modes', () => {
  const controls = createQuickGame(0);
  const student = controls.drones[0];
  assert.ok(!student.armed);
  doAction(controls, student.id, 'arm');
  run(controls, 1, { [student.id]: { ...neutral(), throttle: .6 } });
  assert.equal(controls.training.stage, 1);

  for (const index of [6, 7]) {
    const game = createQuickGame(index);
    assert.equal(game.drones.length, index === 6 ? 1 : 6);
    assert.equal(game.goals.length, index === 6 ? 1 : 2);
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
