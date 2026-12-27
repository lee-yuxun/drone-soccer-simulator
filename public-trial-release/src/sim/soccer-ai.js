// Virtual drone-soccer tactics only. Aim for sporting positions relative to the
// ring and use the existing simulator physics; never change a drone's position.
import {radius} from './config.js';
import {clamp,point,distance} from './flight.js';
import {aiLevel,aiLevelFromDifficulty} from './ai-intensity.js';

const home=team=>team===0?-1:1;
export function soccerLevel(tuning,difficulty){
  return aiLevel(tuning?.level,aiLevelFromDifficulty(difficulty));
}
export function homeGoalFor(game,team){
  const direction=home(team);
  return game.goals.filter(g=>g.direction===direction).sort((a,b)=>(b.x-a.x)*direction)[0]??null;
}
export function opposingScorer(game,team,goal){
  return game.drones.filter(d=>d.team!==team&&d.role==='striker'&&d.active&&!d.flipped)
    .sort((a,b)=>distance(a.p,goal)-distance(b.p,goal))[0]??null;
}
function keepInField(p,field){
  return point(clamp(p.x,-field.length/2+radius,field.length/2-radius),
    clamp(p.y,radius+.03,field.height-radius-.03),
    clamp(p.z,-field.width/2+radius,field.width/2-radius));
}
function opportunity(rival,goal,game){
  if(!rival||!rival.armed||rival.p.y<radius+.10||game.blocked?.[rival.team])return null;
  const approach=(goal.x-rival.p.x)*goal.direction;
  if(approach<-.10||approach>game.field.length*.58)return null;
  return {approach,toward:rival.v.x*goal.direction};
}
export function goalkeeperTarget(game,drone,tuning){
  const sign=home(drone.team),goal=homeGoalFor(game,drone.team);
  if(!goal)return point(1.45*sign,1.75,0);
  const level=soccerLevel(tuning,game.difficulty),skill=(level-1)/9;
  const rival=opposingScorer(game,drone.team,goal),threat=opportunity(rival,goal,game);
  // A keeper guards the field-facing side, never floats in the opening.
  // Novices leave more space; strong keepers hold the aperture rather than
  // following an unrelated high or wide approach out of the goal lane.
  const standOff=.45+.18*skill;
  const centerWeight=.25+.75*skill;
  const wandering=(1-skill)*.22;
  let y=goal.y+(1-skill)*.12*Math.sin(game.time*.9+drone.team);
  let z=goal.z+wandering*Math.sin(game.time*1.15+drone.team);
  let x=goal.x-sign*standOff;
  if(threat){
    const coverage=clamp(1-threat.approach/(game.field.length*.56),.18,1);
    const lead=(.04+.22*skill)*coverage;
    const lateral=rival.p.z-goal.z+rival.v.z*lead;
    const vertical=rival.p.y-goal.y+rival.v.y*lead;
    const reach=.25+.16*(1-skill);
    // At the last approach, settle into the small scoring corridor, not beside
    // the goal. During a wide approach, adjust only within the guard zone.
    const near=threat.approach<1.1&&threat.toward>-.10;
    const band=near?Math.max(.055,.20-.12*skill):reach;
    const track=(.45+.55*skill)*coverage;
    z=goal.z+clamp(lateral,-band,band)*track+wandering*.5*Math.sin(game.time*.9);
    y=goal.y+clamp(vertical,-band,band)*track+(1-skill)*.08*Math.sin(game.time);
    if(near)x=goal.x-sign*Math.max(.34,standOff-.11*centerWeight);
  }
  return keepInField(point(x,y,z),game.field);
}
export function coverTarget(game,drone,index,tuning){
  const sign=home(drone.team),goal=homeGoalFor(game,drone.team);
  const level=soccerLevel(tuning,game.difficulty),skill=(level-1)/9;
  const rival=goal?opposingScorer(game,drone.team,goal):null;
  const threat=goal?opportunity(rival,goal,game):null;
  const same=game.drones.find(d=>d.team===drone.team&&d.role==='striker'&&d.active);
  const flank=drone.role==='left'?-1:drone.role==='right'?1:(index%2?-1:1);
  // The second defender covers a different lane and height, rather than
  // parking every teammate in the same place as the goalkeeper.
  if(goal&&threat&&threat.approach<game.field.length*.48){
    const line=drone.role==='sweeper'||drone.role==='support';
    const lane=clamp(rival.p.z-goal.z,-.65,.65);
    const width=line ? .42 : .68;
    const x=goal.x-sign*(line?1.15:1.60);
    let z=goal.z+(line?lane*(.25+.45*skill):flank*width+lane*.20);
    let y=goal.y+(line ? .32 : -.23);
    if(line&&skill>.55&&rival.p.y<goal.y-.25)y=goal.y-.40;
    return keepInField(point(x,y,z),game.field);
  }
  if(same&&same.armed&&same.p.x*sign<0){
    return keepInField(point(same.p.x+sign*.82,clamp(same.p.y-.28,.65,game.field.height-.35),
      flank*.72+same.p.z*.18),game.field);
  }
  return keepInField(point((goal?Math.abs(goal.x)*.58:.85+index%4*.23)*sign,
    goal?goal.y-.40+(drone.role==='sweeper' ? .25 : 0):1.20+index%3*.23,flank*.80),game.field);
}
export function soccerAttackTarget(game,drone,goal,tuning){
  const sign=home(drone.team),level=soccerLevel(tuning,game.difficulty);
  const before=(goal.x-drone.p.x)*goal.direction;
  const rivals=game.drones.filter(d=>d.team!==drone.team&&d.active&&d.role!=='striker');
  const blocked=rivals.some(d=>drone.contacts.has(d.id)||distance(d.p,drone.p)<.24);
  // A blocked high-level AI retries by moving to a different approach lane
  // before returning to the ring. The final scoring path still goes through
  // the normal ring collision / scoring rules.
  if(level>=6&&blocked&&before>-.10&&before<1.25&&!drone.aiRetry&&game.time>=(drone.aiRetryAfter??0)){
    const opponent=rivals.sort((a,b)=>distance(a.p,drone.p)-distance(b.p,drone.p))[0];
    const side=Math.abs(opponent.p.z-goal.z)>.12?-Math.sign(opponent.p.z-goal.z):(drone.aiLastSide===1?-1:1);
    drone.aiLastSide=side;
    drone.aiRetry={side,since:game.time,stage:'flank'};
    drone.aiRetryAfter=game.time+2.3;
    drone.aiApproach=false;
  }
  if(drone.aiRetry){
    const retry=drone.aiRetry;
    const flank=keepInField(point(goal.x+sign*.36,goal.y+.10,goal.z+retry.side*.50),game.field);
    if(retry.stage==='flank'){
      if(distance(drone.p,flank)>.19&&game.time-retry.since<1.65)return flank;
      retry.stage='align';retry.since=game.time;
    }
    const aligned=point(goal.x+sign*.27,goal.y,goal.z);
    if((Math.abs(drone.p.y-goal.y)>.070||Math.abs(drone.p.z-goal.z)>.060)&&game.time-retry.since<1.25)return aligned;
    drone.aiRetry=null;
    if(Math.abs(drone.p.y-goal.y)<.09&&Math.abs(drone.p.z-goal.z)<.08)drone.aiApproach=true;
  }
  if(drone.p.x*-sign<(goal.x*-sign-.25)&&Math.abs(drone.p.y-goal.y)<.055&&Math.abs(drone.p.z-goal.z)<.047)drone.aiApproach=true;
  if(drone.p.x*-sign>goal.x*-sign+.42)drone.aiApproach=false;
  return point(goal.x+(drone.aiApproach?-.66:.66)*sign,goal.y,goal.z);
}
