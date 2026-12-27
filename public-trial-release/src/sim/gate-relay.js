import {tickObstacleCourse} from './obstacle-course.js';
export const RELAY_SECONDS = 60;
export const RELAY_RADIUS = .49;
export const RELAY_GATES = [
  {x: 1.05, y: .83, z: -.6, direction: 1},
  {x: -1.05, y: 1.22, z: .6, direction: -1},
  {x: 1.05, y: 1.45, z: .6, direction: 1},
  {x: -1.05, y: .89, z: -.6, direction: -1},
];
export const newRelay = () => ({started:false, remaining:RELAY_SECONDS, score:0, finished:false});
export function crossedRelayGate(a,b,g,droneRadius=.1) {
  const before=(a.x-g.x)*g.direction, after=(b.x-g.x)*g.direction;
  if (!(before < 0 && after >= 0)) return false;
  const f=before/(before-after);
  return Math.hypot(a.y+(b.y-a.y)*f-g.y,a.z+(b.z-a.z)*f-g.z) <= RELAY_RADIUS-droneRadius;
}
export function tickRelay(r,a,b,armed,dt){
  if (r.finished || !r.started && !armed) return;
  r.started=true;
  r.remaining=Math.max(0,r.remaining-dt);
  if (r.remaining <= 1e-9) {r.remaining=0;r.finished=true;return;}
  if (armed && crossedRelayGate(a,b,RELAY_GATES[r.score%RELAY_GATES.length])) r.score++;
}
export const RELAY_OBSTACLES=[
  {x:0,y:.8,z:-.45,r:.30}, {x:0,y:1.3,z:.45,r:.30},
];
// Time is simulation time: both views agree and pausing freezes the course.
export function movingRelayObstacles(elapsed) {
 if (!(elapsed>0)) return RELAY_OBSTACLES;
 return RELAY_OBSTACLES.map((o,i)=>{
  const a=elapsed*Math.PI/4, side=i?-1:1;
  return {...o,x:o.x+side*.57*Math.sin(a),y:o.y+side*.23*Math.sin(a*.55),
   z:o.z+side*.28*Math.sin(a*.72)};
 });
}
export const relayGate = (score,i=0,obstacles=false) => {
  const g=RELAY_GATES[score%RELAY_GATES.length];
  return {...g,x:g.x*(i?-1:1),z:g.z*(i?-1:1),direction:g.direction*(i?-1:1),
    y:obstacles ? g.y+.1 : g.y};
};
export function relayHit(a,b,p,r=.10) {
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy+(p.z-a.z)*dz)/(dx*dx+dy*dy+dz*dz||1)));
  return Math.hypot(a.x+t*dx-p.x,a.y+t*dy-p.y,a.z+t*dz-p.z)<=p.r+r;
}
// Sweep the combined radii so a fast drone cannot tunnel through the obstacle.
export function resolveRelayObstacle(a, pilot, obstacle) {
  const b=pilot.p, dx=b.x-a.x, dy=b.y-a.y, dz=b.z-a.z;
  const ax=a.x-obstacle.x, ay=a.y-obstacle.y, az=a.z-obstacle.z;
  const radius=obstacle.r+.10;
  const d=dx*dx+dy*dy+dz*dz, dot=ax*dx+ay*dy+az*dz;
  const c=ax*ax+ay*ay+az*az-radius*radius;
  const discr=dot*dot-d*c;
  if(c>0 && (!d || discr<0)) return false;
  if(c>=-1e-9 && dot>=0) return false;
  const t=c<=0?0:(-dot-Math.sqrt(discr))/d;
  if(t<0 || t>1) return false;
  let nx=ax+t*dx, ny=ay+t*dy, nz=az+t*dz;
  let length=Math.hypot(nx,ny,nz);
  if(length<1e-9){nx=-1;ny=nz=0;length=1;}
  nx/=length;ny/=length;nz/=length;
  const separation=radius+.001;
  Object.assign(b,{x:obstacle.x+nx*separation,y:obstacle.y+ny*separation,z:obstacle.z+nz*separation});
  const v=pilot.v;
  if(v){
    const inward=nx*v.x+ny*v.y+nz*v.z;
    if(inward<0){v.x-=1.32*inward*nx;v.y-=1.32*inward*ny;v.z-=1.32*inward*nz;}
  }
  return true;
}
export function relayResult(round) {
  if(round.trainingCourse){
    const a=relayNet(round,0),b=relayNet(round,1);
    if(round.solo)return {title:'挑戰完成',score:'本局 '+a+' 分'};
    const ta=round.finishTime[0]??Infinity,tb=round.finishTime[1]??Infinity;
    return {title:a>b||a===b&&ta<tb?'玩家 1 獲勝':b>a||a===b&&tb<ta?'玩家 2 獲勝':'平手',score:a+' : '+b};
  }
  if(round.survival) {
    const [a,b]=round.survival.seats.map(s=>s.damage);
    const opponent=round.solo?'電腦':'玩家 2';
    return {title:a===b?'平手':a<b?'玩家 1 獲勝':opponent+' 獲勝',score:'損傷 '+a+'% : '+b+'%'};
  }
  const a=relayNet(round,0);
  if(round.solo) return {title:'挑戰完成',score:'本局 '+a+' 分'};
  const b=relayNet(round,1);
  return {title:a===b?'平手':a>b?'玩家 1 獲勝':'玩家 2 獲勝',score:a+' : '+b};
}
export function tickDuel(round, before, pilots, dt) {
  if(round.trainingCourse)return tickObstacleCourse(round,before,pilots,dt);
  if (round.finished||!round.started&&!pilots.every(p=>p.armed)) return;
  round.started=true;round.remaining=Math.max(0,round.remaining-dt);
  if (round.remaining<=1e-9) {round.remaining=0;round.finished=true;return;}
  for(const [i,p] of pilots.entries()) {
    const obstacles=round.activeObstacles ?? RELAY_OBSTACLES;
    const old=before[i],hit=round.obstacles&&obstacles.some((o,j)=>{
      const previous=round.previousObstacles?.[j] ?? o;
      const relativeStart={x:old.x+o.x-previous.x,y:old.y+o.y-previous.y,z:old.z+o.z-previous.z};
      return resolveRelayObstacle(relativeStart,p,o);
    });
    if(hit&&!round.contact[i]) round.penalties[i]++;
    round.contact[i]=Boolean(hit || round.contact[i] && obstacles.some(o=>
      Math.hypot(p.p.x-o.x,p.p.y-o.y,p.p.z-o.z)<o.r+.15));
    if(p.armed&&crossedRelayGate(old,p.p,relayGate(round.points[i],i,round.obstacles))) round.points[i]++;
  }
}
export const relayNet=(r,i)=>Math.max(0,r.points[i]-r.penalties[i]);

export const SURVIVAL_CAPACITY=100;
export const survivalItems={
 shield:{label:'防護罩',count:1,cooldown:.25},
 burst:{label:'飛彈',count:1,cooldown:.75,damage:60,duration:.64,travel:5.6,width:.16},
 pulse:{label:'子彈',count:Infinity,cooldown:.36,damage:3,duration:.31,travel:5.6,width:.10},
};
export function newSurvival(){
 return {seats:Array.from({length:2},()=>({damage:0,guard:0,shield:1,burst:1,
   pulse:Infinity,cooldown:0,flash:0})),shots:[null,null], impacts:[null,null],
   message:'',nextBot:3,crashing:false};
}
const copy3=({x,y,z})=>({x,y,z});
const sideName=(round,index)=>round.solo&&index?'電腦':'玩家 '+(index+1);
const bound=(x,lo=-1,hi=1)=>Math.max(lo,Math.min(hi,x));

// Fictional game tokens travel straight on the game court. Their direction is
// captured from the player's in-game heading when launched, never from a target.
export function useSurvivalItem(round,pilots,index,id){
 const state=round.survival, own=state?.seats[index], pilot=pilots[index];
 if(!Object.hasOwn(survivalItems,id)||!round.started||round.finished||
   !pilot?.armed||!own||own[id]===0||own.cooldown>0)return false;
 const item=survivalItems[id], name=sideName(round,index);
 if(Number.isFinite(own[id]))own[id]--;
 own.cooldown=item.cooldown;
 if(id==='shield'){
  own.guard=10;state.message=name+'開啟防護罩';
 }else{
  const heading=pilot.yaw||0, dx=Math.cos(heading), dz=Math.sin(heading);
  const p={x:pilot.p.x+dx*.14,y:pilot.p.y,z:pilot.p.z+dz*.14};
  state.shots[index]={kind:id,p,dx,dz,progress:0};
  state.message=name+'發射'+item.label;
 }
 return true;
}

function contact(a,b,otherBefore,otherAfter,width){
 const x=a.x-otherBefore.x,y=a.y-otherBefore.y,z=a.z-otherBefore.z;
 const dx=b.x-otherAfter.x-x,dy=b.y-otherAfter.y-y,dz=b.z-otherAfter.z-z;
 const length=dx*dx+dy*dy+dz*dz;
 const u=length>0?bound(-(x*dx+y*dy+z*dz)/length,0,1):0;
 return (x+dx*u)**2+(y+dy*u)**2+(z+dz*u)**2<=width*width;
}

export function tickSurvival(round,pilots,dt,before=pilots.map(p=>copy3(p.p)),field){
 const state=round.survival;
 if(round.finished||!round.started&&!pilots.every(p=>p.armed))return;
 round.started=true;
 round.remaining=Math.max(0,round.remaining-dt);
 for(const seat of state.seats){
  seat.guard=Math.max(0,seat.guard-dt);seat.cooldown=Math.max(0,seat.cooldown-dt);seat.flash=Math.max(0,seat.flash-dt);
 }
 for(const [i,shot] of state.shots.entries()){
  if(!shot)continue;
  const item=survivalItems[shot.kind], delta=Math.min(1-shot.progress,dt/item.duration);
  const a=shot.p,b={x:a.x+shot.dx*item.travel*delta,y:a.y,z:a.z+shot.dz*item.travel*delta};
  shot.progress+=delta;
  const j=1-i, target=pilots[j], other=state.seats[j];
  if(target&&other.damage<100&&contact(a,b,before[j],target.p,item.width+.10)){
   const blocked=other.guard>0;
   other.flash=blocked?.24:.42;
   state.impacts[i]={kind:shot.kind,p:copy3(target.p),blocked};
   state.shots[i]=null;
   if(blocked)state.message=sideName(round,j)+'的防護罩擋下攻擊';
   else{
    other.damage=Math.min(100,other.damage+item.damage);
    state.message=sideName(round,j)+'損傷 '+other.damage+'%';
   }
  }else{
   shot.p=b;
   if(shot.progress>=1-1e-9||field&&(Math.abs(b.x)>field.length/2||Math.abs(b.z)>field.width/2)){
    state.shots[i]=null;
   }
  }
 }
 for(const [i,seat] of state.seats.entries()){
  if(seat.damage>=100){
   round.finished=true;state.crashing=true;pilots[i].armed=false;
  }
 }
 if(round.finished||round.remaining<=1e-9){
  round.remaining=round.finished?round.remaining:0;round.finished=true;state.shots.fill(null);return;
 }
 if(round.solo&&round.duration-round.remaining>=state.nextBot){
  const bot=state.seats[1];
  useSurvivalItem(round,pilots,1,bot.damage>=45&&bot.shield?'shield':bot.burst&&bot.damage>=12?'burst':'pulse');
  state.nextBot+=2.6;
 }
}

// Deterministic game handicap: high damage weakens response and introduces drift.
export function survivalControl(input,damage,elapsed,seat=0){
 if(!damage)return input;
 const d=bound(damage/100,0,1), phase=elapsed*3.4+seat*2, drift=d*d;
 return {
  throttle:bound(input.throttle*(1-.27*d)-.13*drift+.08*Math.sin(phase)*drift),
  pitch:bound(input.pitch*(1-.52*d)),
  roll:bound(input.roll*(1-.52*d)+.35*Math.sin(phase*.89)*drift),
  yaw:bound(input.yaw*(1-.45*d)+.20*Math.cos(phase*.73)*drift),
 };
}

export function tickSurvivalCrash(round,pilots,dt){
 let falling=false;
 for(const [i,pilot] of pilots.entries()){
  if(round.survival.seats[i].damage<100||pilot.p.y<=.10)continue;
  pilot.v.y=Math.min(0,pilot.v.y)-6*dt;
  pilot.p.y=Math.max(.10,pilot.p.y+pilot.v.y*dt);
  pilot.roll+=dt*2.1;
  if(pilot.p.y<=.10){pilot.v.y=0;pilot.flipped=true;pilot.roll=Math.PI;}
  else falling=true;
 }
 round.survival.crashing=falling;
}

export function survivalBotInput(pilot,elapsed,opponent){
 const goalY=bound((opponent?.p.y??1)+.17*Math.sin(elapsed*.85),.17,2.6);
 const goalZ=(opponent?.p.z??0)+.21*Math.sin(elapsed*1.4);
 const throttle=bound((goalY-pilot.p.y)*.63-pilot.v.y*.37,-.6,.6);
 const roll=bound((pilot.p.z-goalZ)*.42+pilot.v.z*.15,-.34,.34);
 return {throttle,roll,pitch:0,yaw:0};
}
