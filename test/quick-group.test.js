import test from 'node:test';
import assert from 'node:assert/strict';
import { groupCount, quickGroupCount, quickSeat, uniqueAssignments, validAssignments } from '../src/sim/quick-group.js';
import { padButtonStates, padPressEdges } from '../src/sim/gamepad.js';
const pad=(index,id='Same RC')=>({index,id,connected:true,axes:[0,0,0,0,0],buttons:[]});
test('four same-model pads have distinct index-based seats',()=>{
  const pads=[pad(0),pad(1),pad(3),pad(5)];
  assert.deepEqual(uniqueAssignments(pads,4),['0:Same RC','1:Same RC','3:Same RC','5:Same RC']);
  assert.ok(validAssignments(pads,4,uniqueAssignments(pads,4)));
  assert.equal(validAssignments(pads,4,['0:Same RC','1:Same RC','1:Same RC','5:Same RC']),false);
});
test('missing or unsuitable controllers must not allow start',()=>{
  const pads=[pad(0),{...pad(1),axes:[0,0]}, {...pad(2),connected:false},null,pad(3)];
  assert.deepEqual(uniqueAssignments(pads,4),['0:Same RC','3:Same RC','','']);
  assert.equal(validAssignments(pads,4,uniqueAssignments(pads,4)),false);
  assert.equal(validAssignments(pads,2,['0:Same RC','3:Same RC']),true);
});
test('preferred unique slots survive a scan; duplicates canonicalized',()=>{
  const pads=[pad(0),pad(1),pad(2),pad(3)];
  assert.deepEqual(uniqueAssignments(pads,4,['2:Same RC','0:Same RC','','0:Same RC']),['2:Same RC','0:Same RC','1:Same RC','3:Same RC']);
});
test('group and seat markers cannot be selected by a standalone query',()=>{
  const standalone={location:{href:'https://example.test/?quick-group=4&quick-seat=2'}};standalone.parent=standalone;
  assert.equal(quickGroupCount(standalone),4);
  assert.equal(quickSeat(standalone),null);
  assert.equal(groupCount(0),0);assert.equal(groupCount(5),0);
  const child={location:{href:'https://example.test/?quick-seat=2'},frameElement:{dataset:{quickSeat:'2',padKey:'1:RC'}}};
  child.parent={document:{getElementById:()=>({contains:frame=>frame===child.frameElement})}};
  assert.deepEqual(quickSeat(child),{seat:2,key:'1:RC'});
  assert.equal(quickGroupCount(child),0);
  child.parent.document.getElementById=()=>null;
  assert.equal(quickSeat(child),null);
});
test('analog button hysteresis captures weak output once; releases before retrigger',()=>{
  const physical=value=>({buttons:[{pressed:false,value}]});
  let before=padButtonStates(physical(0));
  let after=padButtonStates(physical(.32),before);
  assert.deepEqual(padPressEdges(before,after,false),[0]);
  before=after;after=padButtonStates(physical(.2),before);
  assert.deepEqual(after,[true]);
  assert.deepEqual(padPressEdges(before,after,false),[]);
  before=after;after=padButtonStates(physical(.1),before);
  assert.deepEqual(after,[false]);
  before=after;after=padButtonStates(physical(.35),before);
  assert.deepEqual(padPressEdges(before,after,false),[0]);
  assert.deepEqual(padPressEdges(before,after,true),[]);
});
