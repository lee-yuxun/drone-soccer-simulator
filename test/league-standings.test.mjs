import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLeagueStandings,pilotId,teamId,periods,validateLeagueResults} from '../scripts/league-standings.mjs';
import {gameCreate,tickGame} from '../src/sim/game.js';
const day=Date.UTC(2026,11,31,15,59,59);
const teams=(from=0)=>[0,1].map(side=>Array.from({length:3},(_,i)=>pilotId('qa-user-'+(from+side*3+i))));
function finishGame() {
  const roster=[0,1].flatMap(team=>['striker','support','defender'].map((role,i)=>({id:'QA'+team+i,team,role,online:true})));
  const g=gameCreate({mode:'lan',size:3,profileId:'course-3v3',roster,settings:{setSeconds:60}});
  assert.ok(g.drones.every(d=>!d.ai));
  // Simulate authentic engine advancing two winning sets; no result setter exposed by network.
  g.phase='playing';g.remaining=.001;g.score=[1,0];tickGame(g,{},.01);assert.equal(g.phase,'break');
  g.remaining=.001;tickGame(g,{},.01);g.phase='playing';g.remaining=.001;g.score=[2,1];tickGame(g,{},.01);
  assert.equal(g.phase,'finished'); assert.deepEqual(g.wins,[2,0]);return g;
}
test('Taiwan boundary switches day/month/quarter/year together',()=>{
  assert.deepEqual(periods(day),{day:'2026-12-31',month:'2026-12',quarter:'2026-Q4',year:'2026'});
  assert.deepEqual(periods(day+1000),{day:'2027-01-01',month:'2027-01',quarter:'2027-Q1',year:'2027'});
  assert.equal(periods(Date.UTC(2026,2,31,16)).quarter,'2026-Q2');
});
test('persist result only once, exact-roster identity, no current-period champions, ties and restart',()=>{
  const dir=mkdtempSync(join(tmpdir(),'league-qa-'));try{
    const path=join(dir,'rank.json'), store=createLeagueStandings(path);
    assert.deepEqual(store.standings(day).periods.year.champions,[]);
    const game=finishGame(), pair=teams();
    assert.equal(store.record({game,teams:pair,finishedAt:day}),'recorded');
    assert.equal(store.record({game,teams:pair,finishedAt:day}),'duplicate');
    assert.equal(store.record({game:finishGame(),teams:[pair[1],pair[0]],finishedAt:day}),'same-pair-today');
    const current=store.standings(day).periods.month;
    assert.equal(current.personal.filter(p=>p.rank===1).length,3);
    assert.equal(current.teams[0].id,teamId(pair[0].slice().reverse()));
    assert.equal(current.teams[0].points,3);
    assert.equal(current.champions.length,0);
    const restarted=createLeagueStandings(path),prev=restarted.standings(day+1000).periods.year.champions[0];
    assert.equal(prev.period,'2026');assert.equal(prev.personal.length,3);assert.equal(prev.teams[0].points,3);
    assert.equal(restarted.standings(day+1000).periods.month.matches,0);
    assert.equal(restarted.record({game:finishGame(),teams:pair,finishedAt:day+1000}),'recorded');
    const raw=readFileSync(path,'utf8');assert.ok(!raw.includes('qa-user-'));assert.equal(validateLeagueResults(JSON.parse(raw)).results.length,2);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('unfinished and AI excluded, repeated opponent and personal daily cap enforced',()=>{
  const dir=mkdtempSync(join(tmpdir(),'league-qa-'));try{
    const s=createLeagueStandings(join(dir,'rank.json')),pair=teams();
    const a=finishGame();a.phase='playing';assert.equal(s.record({game:a,teams:pair,finishedAt:day}),'ineligible');
    const b=finishGame();b.drones[0].ai=true;assert.equal(s.record({game:b,teams:pair,finishedAt:day}),'ineligible');
    for(let i=0;i<3;i++)assert.equal(s.record({game:finishGame(),teams:[pair[0],teams(10+i*10)[1]],finishedAt:day}),'recorded');
    assert.equal(s.record({game:finishGame(),teams:[pair[0],teams(100)[1]],finishedAt:day}),'daily-cap');
    assert.throws(()=>validateLeagueResults({version:1,results:[{id:'bad'}]}));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
