import assert from 'node:assert/strict';
import test from 'node:test';
import { STEP } from '../src/sim/config.js';
import { neutral, point } from '../src/sim/flight.js';
import { doAction, gameCreate, tickGame } from '../src/sim/game.js';
import { advanceQuickExperience, newQuickExperience, quickPhases, quickRemaining } from '../src/sim/quick-experience.js';

function run(game, seconds, input) {
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) tickGame(game, input);
}

test('quick experience shares one four-minute clock across phases, including elapsed time away', () => {
  const start = 10000;
  const session = newQuickExperience(start);
  assert.equal(quickRemaining(session, start), 240000);
  assert.equal(advanceQuickExperience(session, start + 10000, 'passed'), true);
  assert.equal(session.phase, 1);
  assert.equal(quickRemaining(session, start + 10000), 230000);
  assert.equal(advanceQuickExperience(session, start + 160000, 'passed'), true);
  assert.equal(session.phase, 2);
  assert.deepEqual(session.outcomes, ['passed', 'timeout', null]);
  assert.equal(quickRemaining(session, start + 239000), 1000);
  assert.equal(advanceQuickExperience(session, start + 240000), true);
  assert.equal(session.finished, true);
  assert.deepEqual(session.outcomes, ['passed', 'timeout', 'timeout']);
  assert.equal(quickRemaining(session, start + 241000), 0);
});

test('quick flight practices takeoff, scores through a real goal, and intercepts a retrying attacker', () => {
  const controls = gameCreate({ mode: 'training', drill: quickPhases[0].level });
  const student = controls.drones[0];
  assert.ok(!student.armed);
  doAction(controls, student.id, 'arm');
  run(controls, 1, { [student.id]: { ...neutral(), throttle: .6 } });
  assert.equal(controls.training.stage, 1);

  const attack = gameCreate({ mode: 'training', drill: quickPhases[1].level });
  const [striker] = attack.drones;
  const [goal] = attack.goals;
  assert.ok(striker.armed);
  assert.equal(striker.p.y, goal.y);
  run(attack, 1.8, { [striker.id]: { ...neutral(), pitch: 1 } });
  assert.equal(attack.training.stage, 1);
  assert.ok(attack.events.some(event => event.type === 'goal'));
  striker.p = point(-.65, 1.35, 0);
  run(attack, .1);
  assert.equal(attack.training.stage, 2);

  const defend = gameCreate({ mode: 'training', drill: quickPhases[2].level, difficulty: 'easy' });
  const [defender, attacker] = defend.drones;
  const spawn = attacker.p.x;
  let restarted = false;
  for (let tick = 0; tick < 1200; tick++) {
    const prior = attacker.p.x;
    tickGame(defend);
    if (prior < -2 && attacker.p.x === spawn) { restarted = true; break; }
  }
  assert.ok(restarted, 'A missed interception should start another AI approach');
  assert.ok(!defend.training.result);
  defender.p = { ...defend.practice.stages[0].p };
  run(defend, 6);
  assert.equal(defend.training.stage, 1);
});
