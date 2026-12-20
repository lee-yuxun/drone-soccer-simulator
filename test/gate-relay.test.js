import test from 'node:test';
import assert from 'node:assert/strict';
import { crossedRelayGate, newRelay, tickRelay, RELAY_GATES } from '../src/sim/gate-relay.js';
const side=(g,n)=>({...g,x:g.x+g.direction*n});
test('only the active full-aperture forward crossing scores, and gates alternate direction',()=>{
 const r=newRelay(), [a,b]=RELAY_GATES;
 tickRelay(r,side(a,-1),side(a,1),false,1); assert.equal(r.remaining,60);
 tickRelay(r,side(b,-1),side(b,1),true,1); assert.equal(r.score,0);
 assert.equal(crossedRelayGate(side(a,1),side(a,-1),a),false);
 assert.equal(crossedRelayGate({...side(a,-1),z:a.z+.45},{...side(a,1),z:a.z+.45},a),false);
 tickRelay(r,side(a,-1),side(a,1),true,1); assert.equal(r.score,1);
 tickRelay(r,side(a,-1),side(a,1),true,1); assert.equal(r.score,1);
 tickRelay(r,side(b,-1),side(b,1),true,1); assert.equal(r.score,2);
});
test('timer ends exactly at zero and new rounds reset independently',()=>{
 const r=newRelay(), a=RELAY_GATES[0];tickRelay(r,side(a,-1),side(a,1),true,60);
 assert.deepEqual(r,{started:true,remaining:0,score:0,finished:true});
 tickRelay(r,side(a,-1),side(a,1),true,1);assert.equal(r.score,0);
 assert.equal(newRelay().remaining,60);
});
import { relayGate, relayHit, tickDuel, relayNet } from '../src/sim/gate-relay.js';
test('two users start together and score on mirrored routes',()=>{
 const r={...newRelay(),points:[0,0],penalties:[0,0],contact:[false,false]};
 const g=[relayGate(0),relayGate(0,1)];
 const a=g.map(x=>side(x,-.1)), b=g.map(x=>({armed:true,p:side(x,.1)}));
 tickDuel(r,a,[b[0],{...b[1],armed:false}],1);assert.equal(r.remaining,60);
 tickDuel(r,a,b,1);assert.deepEqual(r.points,[1,1]);assert.equal(r.remaining,59);
 assert.equal(relayNet(r,1),1);
});
test('obstacle path collision catches crossings, and deducts once per contact',()=>{
 const p={x:0,y:.8,z:-.45,r:.30},a={...p,x:-1},b={...p,x:0};
 assert.ok(relayHit(a,b,p));
 const r={...newRelay(),obstacles:true,points:[2,0],penalties:[0,0],contact:[false,false]};
 const pos={armed:true,p:b}, other={armed:true,p:{x:2,y:2,z:1}};
 tickDuel(r,[a,other.p],[pos,other],1);tickDuel(r,[b,other.p],[pos,other],1);
 assert.equal(relayNet(r,0),1);
});

import { resolveRelayObstacle, relayResult, RELAY_OBSTACLES } from '../src/sim/gate-relay.js';
import { gameCreate } from '../src/sim/game.js';
test('solid obstacle blocks a high-speed pass and reflects the inward velocity',()=>{
 const o=RELAY_OBSTACLES[0], a={x:-.9,y:o.y,z:o.z};
 const p={p:{x:.9,y:o.y,z:o.z},v:{x:9,y:0,z:0}};
 assert.equal(resolveRelayObstacle(a,p,o),true);
 assert.ok(p.p.x < -.4 && p.v.x < 0);
 const away={p:{x:-.8,y:o.y,z:o.z},v:{x:-2,y:0,z:0}};
 assert.equal(resolveRelayObstacle(p.p,away,o),false);
});
test('single player has one drone and does not need a second pilot to start',()=>{
 const {drones}=gameCreate({mode:'relay',relaySolo:true});
 assert.equal(drones.length,1);
 const r={...newRelay(),solo:true,points:[0,0],penalties:[0,0],contact:[false,false]};
 const gate=relayGate(0);
 tickDuel(r,[side(gate,-.1)],[{p:side(gate,.1),armed:true}],1);
 assert.equal(r.remaining,59);
 assert.deepEqual(relayResult(r),{title:'挑戰完成',score:'本局 1 分'});
});
test('final result distinguishes both possible winners and a tie at time zero',()=>{
 for(const [points,title] of [[[2,1],'玩家 1 獲勝'],[[1,2],'玩家 2 獲勝'],[[1,1],'平手']]){
  const r={...newRelay(),remaining:.01,started:true,points,penalties:[0,0],contact:[false,false]};
  tickDuel(r,[],[],.02);
  assert.equal(r.remaining,0);
  assert.ok(r.finished);
  assert.equal(relayResult(r).title,title);
 }
});

import { movingRelayObstacles, newSurvival, useSurvivalItem, tickSurvival, tickSurvivalCrash, survivalControl } from '../src/sim/gate-relay.js';
test('obstacles move with time and a moving obstacle collides even with a stationary player',()=>{
 assert.notDeepEqual(movingRelayObstacles(1),movingRelayObstacles(0));
 assert.deepEqual(movingRelayObstacles(1),movingRelayObstacles(1));
 const o={x:0,y:.9,z:0,r:.3}, p={armed:true,p:{x:.5,y:.9,z:0},v:{x:0,y:0,z:0}};
 const r={...newRelay(),obstacles:true,points:[0,0],penalties:[0,0],contact:[false,false],
   previousObstacles:[o],activeObstacles:[{...o,x:.24}]};
 tickDuel(r,[{...p.p}],[p],.01);
 assert.equal(r.penalties[0],1);
 assert.ok(p.p.x>.64);
});
const survivalRound=(duration=60)=>({...newRelay(),remaining:duration,duration,survival:newSurvival()});
const pair=()=>[0,1].map(i=>({armed:true,yaw:i?Math.PI:0,p:{x:i?1.45:-1.45,y:1,z:0},v:{x:0,y:0,z:0}}));
test('shield lasts 10 in-game seconds, blocks contact, and consumes one charge',()=>{
 const r=survivalRound(),p=pair();
 assert.equal(useSurvivalItem(r,p,0,'burst'),false);
 tickSurvival(r,p,.01);
 assert.ok(useSurvivalItem(r,p,1,'shield'));
 assert.equal(r.survival.seats[1].guard,10);
 assert.ok(useSurvivalItem(r,p,0,'burst'));
 tickSurvival(r,p,.4);
 assert.equal(r.survival.seats[1].damage,0);
 assert.equal(r.survival.impacts[0].blocked,true);
 tickSurvival(r,p,9.6);
 assert.equal(r.survival.seats[1].guard,0);
 assert.equal(useSurvivalItem(r,p,1,'shield'),false);
 assert.equal(useSurvivalItem(r,p,0,'burst'),false);
});
test('an aimed game token can miss a moving avatar and never follows after launch',()=>{
 const r=survivalRound(),p=pair();
 tickSurvival(r,p,.01);
 useSurvivalItem(r,p,0,'pulse');
 p[1].p.z=1;
 p[0].yaw=Math.PI/2;
 tickSurvival(r,p,.02);
 assert.equal(r.survival.shots[0].p.z,0);
 tickSurvival(r,p,.31);
 assert.equal(r.survival.shots[0],null);
 assert.equal(r.survival.seats[1].damage,0);
 assert.equal(r.survival.seats[0].pulse,Infinity);
});
test('60 percent rocket plus 3 percent per pellet leads to visible collapse at the cap',()=>{
 const r=survivalRound(120),p=pair();
 tickSurvival(r,p,.01);
 useSurvivalItem(r,p,0,'burst');
 assert.equal(r.survival.seats[1].damage,0);
 tickSurvival(r,p,.8);
 assert.equal(r.survival.seats[1].damage,60);
 for(let i=1;i<=14;i++){
  assert.equal(useSurvivalItem(r,p,0,'pulse'),true);
  tickSurvival(r,p,.38);
  assert.equal(r.survival.seats[1].damage,Math.min(100,60+i*3));
 }
 assert.ok(r.finished&&r.survival.crashing&&p[0].armed&&!p[1].armed);
 assert.equal(p[1].p.y,1);
 tickSurvivalCrash(r,p,1/60);
 assert.ok(p[1].p.y<1&&p[1].p.y>.10);
 for(let i=0;i<60;i++)tickSurvivalCrash(r,p,1/60);
 assert.equal(p[1].p.y,.10);
 assert.equal(relayResult(r).title,'玩家 1 獲勝');
 const t=survivalRound(120);
 tickSurvival(t,pair(),120);
 assert.equal(relayResult(t).title,'平手');
 t.survival.seats[0].damage=42;
 assert.equal(relayResult(t).title,'玩家 2 獲勝');
});
test('damage reduces steering response and introduces bounded deterministic drift',()=>{
 const base={throttle:1,roll:1,pitch:1,yaw:1};
 assert.deepEqual(survivalControl(base,0,1),base);
 const slight=survivalControl(base,30,1),severe=survivalControl(base,90,1);
 assert.ok(severe.pitch<slight.pitch&&severe.yaw<slight.yaw&&severe.throttle<slight.throttle);
 assert.notEqual(survivalControl(base,90,1).roll,survivalControl(base,90,2).roll);
});
