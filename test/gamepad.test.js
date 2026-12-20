import assert from 'node:assert/strict';
import test from 'node:test';
import { neutral } from '../src/sim/flight.js';
import { padInstruction, padValues, startPadCalibration, updatePadCalibration } from '../src/sim/gamepad.js';

test('ELRS Mode 2 calibration detects nonstandard axis order, centers and direction', () => {
  const center = [.04, -.03, .08, -.07, 1, -1];
  const calibration = startPadCalibration(center);
  for (const [axis, value] of [[3, -.82], [2, .9], [0, .82], [1, -.9]]) {
    const movement = [...center];
    movement[axis] = value;
    updatePadCalibration(calibration, movement);
    assert.equal(calibration.returning, true);
    updatePadCalibration(calibration, movement);
    assert.equal(calibration.returning, true);
    updatePadCalibration(calibration, center);
    assert.equal(calibration.returning, false);
  }
  assert.equal(calibration.done, true);
  assert.deepEqual(calibration.axes, [3, 2, 0, 1]);
  assert.deepEqual(calibration.reverse, [true, true, false, false]);
  assert.deepEqual(padValues(calibration, center), neutral());
  assert.deepEqual(padValues(calibration, [1, -1, 1, -1]), { yaw: 1, throttle: 1, roll: 1, pitch: 1 });
  assert.deepEqual(padValues(calibration, []), neutral());
});

test('calibration detects non-centering throttle at its endpoint', () => {
  const calibration = startPadCalibration([0, 0, -1, 0]);
  updatePadCalibration(calibration, [0, 0, .1, 0]);
  assert.match(calibration.error, /行程中間/);
  assert.equal(calibration.axes.length, 0);
});

test('Mode 1 moves throttle to the right stick without changing yaw or roll', () => {
  assert.equal(padInstruction(1, 1), '右搖桿向上');
  assert.equal(padInstruction(3, 1), '左搖桿向上');
});

import { padCommands, padPressEdges } from '../src/sim/gamepad.js';
test('nonstandard buttons can arm and use each game item without holding repeats or activation on hotplug',()=>{
 const pad={ mapping:'',buttons:Array(8).fill({pressed:false}) };
 assert.deepEqual(padCommands(pad),[]);
 assert.deepEqual(padCommands(pad,{arm:4,shield:5,burst:6,pulse:7}),[['arm',4],['shield',5],['burst',6],['pulse',7]]);
 assert.deepEqual(padCommands({...pad,mapping:'standard'},{arm:4,shield:7}),[['arm',4],['turtle',1],['stop',3],['shield',7]]);
 assert.deepEqual(padPressEdges([false,false],[false,true],false),[1]);
 assert.deepEqual(padPressEdges([false,true],[false,true],false),[]);
 assert.deepEqual(padPressEdges([false,false],[false,true],true),[]);
 assert.deepEqual(padPressEdges([],[false,true],false),[]);
});
