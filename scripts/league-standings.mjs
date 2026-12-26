import {createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {dirname} from 'node:path';
const hash = (prefix,value)=>prefix+createHash('sha256').update(prefix+':'+value).digest('hex').slice(0,24);
export const pilotId = id=>hash('P-',id);
export const teamId = members=>hash('T-',[...members].sort().join(','));
const validPilot = value=>typeof value==='string'&&/^P-[a-f0-9]{24}$/.test(value);
const dateFormat = new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
export function periods(time) {
  const parts=Object.fromEntries(dateFormat.formatToParts(time).map(p=>[p.type,p.value]));
  return {day:parts.year+'-'+parts.month+'-'+parts.day,month:parts.year+'-'+parts.month,
    quarter:parts.year+'-Q'+Math.ceil(Number(parts.month)/3),year:parts.year};
}
const pair = teams=>teams.map(teamId).sort().join(':');
const validScore = s=>Array.isArray(s)&&s.length===2&&s.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100000);
export function validateLeagueResults(data) {
  if (!data||data.version!==1||!Array.isArray(data.results))throw Error('League result schema invalid');
  const seen=new Set(), dailyPairs=new Set(), dailyPilots=new Map();
  for(const r of data.results) {
    if(!r||typeof r.id!=='string'||!/^[A-Za-z0-9-]{8,80}$/.test(r.id)||seen.has(r.id)||
       !Number.isSafeInteger(r.finishedAt)||r.finishedAt<0||r.finishedAt>8640000000000000||
       ![3,5].includes(r.size)||!Array.isArray(r.teams)||r.teams.length!==2||
       r.teams.some(t=>!Array.isArray(t)||t.length!==r.size||!t.every(validPilot))||
       new Set(r.teams.flat()).size!==r.size*2||!validScore(r.wins)||!Array.isArray(r.sets)||
       r.sets.length<2||r.sets.length>3||!r.sets.every(validScore))throw Error('League result invalid');
    const wins=[0,0];for(const [a,b] of r.sets)if(a!==b)wins[a>b?0:1]++;
    if(wins.some((n,i)=>n!==r.wins[i])||Math.max(...wins)>2||
       (r.sets.length===2&&Math.max(...wins)!==2)||r.sets.slice(0,-1).filter(([a,b])=>a>b).length>=2||
       r.sets.slice(0,-1).filter(([a,b])=>b>a).length>=2)throw Error('League result inconsistent');
    seen.add(r.id);
    const day=periods(r.finishedAt).day;const key=day+':'+pair(r.teams);
    if(dailyPairs.has(key))throw Error('Duplicate daily league pairing');dailyPairs.add(key);
    for(const id of r.teams.flat()){
      const k=day+':'+id,n=(dailyPilots.get(k)||0)+1;
      if(n>3)throw Error('League daily cap exceeded');dailyPilots.set(k,n);
    }
  }return data;
}
function atomic(path,data) {
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const temp=path+'.'+randomUUID()+'.tmp';
  let fd;
  try{fd=openSync(temp,'wx',0o600);writeFileSync(fd,JSON.stringify(data));fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(temp,path);}
  catch(e){if(fd!==undefined)closeSync(fd);try{unlinkSync(temp)}catch{}throw e;}
}
function eligible(results,teams,time) {
  const day=periods(time).day, today=results.filter(r=>periods(r.finishedAt).day===day);
  if(today.some(r=>pair(r.teams)===pair(teams)))return 'same-pair-today';
  if(teams.flat().some(id=>today.filter(r=>r.teams.flat().includes(id)).length>=3))return 'daily-cap';
  return null;
}
function table(results,kind) {
  const items=new Map();
  for(const r of results)for(const [side,players] of r.teams.entries()) {
    const won=r.wins[side]>r.wins[1-side],draw=r.wins[side]===r.wins[1-side];
    for(const id of kind==='team'?[teamId(players)]:players) {
      const row=items.get(id)||{id,points:0,played:0,won:0,draw:0,lost:0,...(kind==='team'?{members:[...players].sort()}: {})};
      row.played++;row.points+=draw?1:won?3:0;row[draw?'draw':won?'won':'lost']++;items.set(id,row);
    }
  }
  const rows=[...items.values()].sort((a,b)=>b.points-a.points||a.id.localeCompare(b.id));
  return rows.map((row,i)=>({...row,rank:i&&rows[i-1].points===row.points?rows.findIndex(r=>r.points===row.points)+1:i+1}));
}
export function createLeagueStandings(path) {
  let data=existsSync(path)?validateLeagueResults(JSON.parse(readFileSync(path,'utf8'))):{version:1,results:[]};
  return {
    eligibility(teams,time){return eligible(data.results,teams,time);},
    record({game,teams,finishedAt}){
      if(data.results.some(r=>r.id===game.id))return 'duplicate';
      if(game.phase!=='finished'||game.brushSeconds||game.attackDuel||game.mode!=='lan'||!Array.isArray(game.drones)||
         game.drones.length!==game.teamSize*2||game.drones.some(d=>d.ai))return 'ineligible';
      const reject=eligible(data.results,teams,finishedAt);if(reject)return reject;
      const r={id:game.id,finishedAt,size:game.teamSize,teams,wins:[...game.wins],sets:game.sets.map(s=>[...s])};
      const next=validateLeagueResults({version:1,results:[...data.results,r]});atomic(path,next);data=next;return 'recorded';
    },
    standings(now=Date.now()) {
      const current=periods(now);const all=data.results.filter(r=>r.finishedAt<=now);
      return {rules:{win:3,draw:1,loss:0,timeZone:'Asia/Taipei',dailyPilotCap:3,dailyPairCap:1},
        periods:Object.fromEntries(['month','quarter','year'].map(kind=>{
          const groups=new Map();for(const r of all){const key=periods(r.finishedAt)[kind];if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
          const rows=groups.get(current[kind])||[];
          const closed=[...groups.entries()].filter(([key])=>key<current[kind]).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,12).map(([key,matches])=>({period:key,matches:matches.length,personal:table(matches,'personal').filter(t=>t.rank===1),teams:table(matches,'team').filter(t=>t.rank===1)}));
          return [kind,{current:current[kind],matches:rows.length,personal:table(rows,'personal'),teams:table(rows,'team'),champions:closed}];
        }))};
    }
  };
}
