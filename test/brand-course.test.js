import {test} from 'node:test';
import assert from 'node:assert/strict';
import {brandStorageKey,emptyClassroom,normalizeClassroom,createClass,selectClass,createLearner,selectLearner,selectedLearner,classProgress,teamProgress,creatorDemoPresets,hasClassroom} from '../src/sim/brand-course.js';

test('branded account and browser seat keys cannot share old offline progress or other brand / account keys',()=>{
  const a='f'.repeat(64),b='e'.repeat(64);
  const league=brandStorageKey('league',a,'scores'), creator=brandStorageKey('creator',a,'scores');
  assert.notEqual(league,creator);
  assert.notEqual(league,brandStorageKey('league',b,'scores'));
  assert.notEqual(league,'scores');
  assert.equal(brandStorageKey('invalid',a,'scores'),null);
  assert.equal(brandStorageKey('league','abc','scores'),null);
});
test('classroom stores separate groups, rejects duplicate aliases and captures a learner selection',()=>{
  let s=createClass(emptyClassroom(),'A班','class-a');
  assert.equal(createClass(s,'a班','class-b'),null);
  s=createLearner(s,'A01','飛行隊甲','learner-a');
  assert.equal(createLearner(s,'a01','隊乙','learner-b'),null);
  const snapshot=selectedLearner(s);
  assert.deepEqual(snapshot,{classId:'class-a',learnerId:'learner-a',className:'A班',student:'A01',team:'飛行隊甲'});
  s=createClass(s,'B班','class-b');
  assert.equal(selectedLearner(s),null);
  s=createLearner(s,'A01','飛行隊乙','learner-b');
  assert.equal(selectedLearner(s).classId,'class-b');
  assert.equal(snapshot.classId,'class-a');
  s=selectClass(s,'class-a');
  assert.equal(selectedLearner(s),null);
  assert.equal(selectLearner(s,'learner-b'),null);
  s=selectLearner(s,'learner-a');
  assert.equal(selectedLearner(s).student,'A01');
});
test('classroom counts unique passed levels, attempts and teams only for active class',()=>{
  let s=createClass(emptyClassroom(),'一班','class-1');
  s=createLearner(s,'S1','紅組','student-1');
  s=createLearner(s,'S2','紅組','student-2');
  const attempt=(learnerId,level,score,pass,classId='class-1')=>({classId,learnerId,level,score,pass});
  const data=[attempt('student-1',1,95,true),attempt('student-1',1,97,true),
    attempt('student-1',2,70,false),attempt('student-2',3,94,true),attempt('student-1',2,99,true,'other-class'),
    attempt('student-3',1,99,true),attempt('student-1',31,99,true),null];
  const rows=classProgress(s,data);
  assert.deepEqual(rows.map(({passed,attempts,best,next})=>({passed,attempts,best,next})),[
    {passed:1,attempts:3,best:97,next:2},{passed:1,attempts:1,best:94,next:1}
  ]);
  assert.deepEqual(teamProgress(rows),[{team:'紅組',learners:2,passed:2,attempts:4}]);
});
test('classroom normalization ignores malformed or foreign selections, strips spreadsheet formula prefixes',()=>{
  const dirty={version:1,classes:[null,{name:'oops'},{id:'c1',name:'=class',learners:[null,{id:'l1',tag:'@student',team:'-alpha'}]}],classId:'c1',learnerId:'not-in-class'};
  assert.deepEqual(normalizeClassroom(dirty),{version:1,classes:[{id:'c1',name:'class',learners:[{id:'l1',tag:'student',team:'alpha'}]}],classId:'c1',learnerId:null});
  assert.deepEqual(normalizeClassroom({version:2,classes:[]}),emptyClassroom());
});
test('creator demo presets route to free-flight sideline and sports obstacle, crossing and scoring modes',()=>{
  assert.deepEqual(creatorDemoPresets.display,{mode:'free',camera:'sideline'});
  assert.deepEqual(creatorDemoPresets.obstacle,{mode:'relay',variant:'obstacles',seconds:60});
  assert.deepEqual(creatorDemoPresets.crossing,{mode:'relay',variant:'cross',seconds:60});
  assert.deepEqual(creatorDemoPresets.scoring,{mode:'relay',variant:'brush',seconds:60});
});

test('classroom belongs exclusively to creator edition',()=>{assert.equal(hasClassroom('creator'),true);for(const e of ['league',undefined,null,'legacy'])assert.equal(hasClassroom(e),false);});
