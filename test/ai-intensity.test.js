import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiLevel, aiLevelFromDifficulty, aiTuning, applyAIIntensity, returnReminderTeams } from '../src/sim/ai-intensity.js';
import { gameCreate, tickGame } from '../src/sim/game.js';
import { STEP } from '../src/sim/config.js';

test('ten virtual training intensities increase monotonically and reject invalid values', () => {
  for (const role of ['striker','defender']) {
    const tunings = Array.from({ length:10 }, (_, i) => aiTuning(role,'normal',i+1,i+1));
    for (let i=1;i<10;i++) {
      assert.ok(tunings[i].gain > tunings[i-1].gain);
      assert.ok(tunings[i].authority > tunings[i-1].authority);
    }
  }
  for (const value of [null, undefined, '', true, '9.1', NaN, -1, 11, Infinity]) assert.equal(aiLevel(value, null), null);
  assert.equal(aiLevel('10'),10);
  assert.equal(aiLevelFromDifficulty('normal'),5);
  assert.equal(aiTuning('striker','easy').gain,.75);
  assert.equal(aiTuning('defender','hard').authority,1);
  assert.equal(applyAIIntensity({pitch:1,roll:1,throttle:1,yaw:0}, aiTuning('striker','normal',10,1)).pitch,1);
});

function running(a,d) {
  const game = gameCreate({mode:'match', attackLevel:a, defenseLevel:d, settings:{setSeconds:180}});
  game.phase='playing'; game.remaining=180;
  tickGame(game, {}, STEP);
  return game;
}
test('actual local match assigns independent attack and defense intensity without changing human controls', () => {
  const low = running(1,1), attackHigh = running(10,1), defenseHigh = running(1,10);
  const input = (game, id) => game.drones.find(d=>d.id===id).input;
  assert.notDeepEqual(input(low,'AI-1-striker'),input(attackHigh,'AI-1-striker'));
  assert.deepEqual(input(low,'AI-1-striker'),input(defenseHigh,'AI-1-striker'));
  assert.deepEqual(input(low,'AI-1-defender'),input(attackHigh,'AI-1-defender'));
  assert.notDeepEqual(input(low,'AI-1-defender'),input(defenseHigh,'AI-1-defender'));
  assert.deepEqual(input(low,'pilot'),input(attackHigh,'pilot'));
  assert.deepEqual(input(low,'pilot'),input(defenseHigh,'pilot'));
  assert.deepEqual(low.score,[0,0]);
});
test('return reminder persists for each blocked virtual team and hides when ready or paused', () => {
  const s={phase:'playing', blocked:[true,false]};
  assert.deepEqual(returnReminderTeams(s),[0]);
  assert.deepEqual(returnReminderTeams(s),[0]);
  s.blocked[1]=true;
  assert.deepEqual(returnReminderTeams(s),[0,1]);
  s.blocked[0]=false;
  assert.deepEqual(returnReminderTeams(s),[1]);
  s.paused=true;
  assert.deepEqual(returnReminderTeams(s),[]);
  s.paused=false; s.phase='finished';
  assert.deepEqual(returnReminderTeams(s),[]);
  s.phase='playing'; s.blocked[1]=false;
  assert.deepEqual(returnReminderTeams(s),[]);
});
