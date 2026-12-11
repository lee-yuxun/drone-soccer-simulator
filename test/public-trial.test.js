import test from 'node:test';
import assert from 'node:assert/strict';
import { readTrial,startTrial,trialKey,TRIAL_MS,trialCountdown } from '../src/sim/trial-clock.js';

test('public trial starts only on request and reopening does not reset 15 minutes', () => {
 const map=new Map();
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 assert.equal(readTrial(storage,1000).status,'new');
 assert.equal(map.size,0);
 const started=startTrial(storage,1000);
 assert.equal(started.deadline,1000+TRIAL_MS);
 assert.equal(trialCountdown(started.deadline,1000),'15:00');
 assert.deepEqual(startTrial(storage,1001),started);
 assert.equal(readTrial(storage,started.deadline).status,'expired');
 assert.equal(startTrial(storage,started.deadline+500).status,'expired');
 storage.setItem(trialKey,'bad');
 assert.equal(readTrial(storage,1001).status,'unavailable');
 assert.equal(readTrial(undefined,1001).status,'unavailable');
});
