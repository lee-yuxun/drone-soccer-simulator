import {test} from 'node:test';
import assert from 'node:assert/strict';
import {schoolCapacity} from '../src/sim/school-ui.js';
test('school buyer panel counts only non-revoked seats and never invents capacity',()=>{
 assert.deepEqual(schoolCapacity(null),{used:0,limit:0,available:0,active:false});
 assert.deepEqual(schoolCapacity({school:{seatLimit:3,active:true},seats:[{seatId:'a',revoked:false},{seatId:'b',revoked:true},{seatId:'c',revoked:false}]}),{used:2,limit:3,available:1,active:true});
 assert.deepEqual(schoolCapacity({school:{seatLimit:1,active:false},seats:[{seatId:'a'},{seatId:'b'}]}),{used:2,limit:1,available:0,active:false});
});
