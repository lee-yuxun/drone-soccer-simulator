// Virtual drone-soccer sports course. No external model or service is needed.
export const obstacleField=Object.freeze({length:12,width:8,height:4});
export const obstacleLayouts=Object.freeze({highlow:'高低交錯',slalom:'S 型繞行',mixed:'綜合穿越'});
export const obstacleCounts=Object.freeze([8,10,12]);
export const COURSE_RING=.54, COURSE_TUBE=.045;
const PLAYER_RADIUS=.10;
export function buildObstacleCourse(layout='highlow',count=8,seat=0){
 if(!Object.hasOwn(obstacleLayouts,layout))layout='highlow';
 count=obstacleCounts.includes(Number(count))?Number(count):8;
 const half=count/2,points=[];
 for(let i=0;i<count;i++){
  const lane=i<half?0:1,j=i%half,dir=lane?-1:1;
  const x=dir*(-4.25+8.5*j/(half-1));
  const sign=lane?1:-1;
  const alternation=j%2?1:-1;
  const z=layout==='highlow'?sign*1.7:sign*(1.72+alternation*(layout==='slalom'?.82:.59));
  const y=layout==='highlow'?(i%2?2.45:.84):layout==='slalom'?1.45:[.82,1.65,2.7,1.06][i%4];
  points.push({x,y,z,dir});
 }
 const mirror=seat?-1:1;
 return points.map((p,i)=>{
  // Each lane is entered in the intended direction; the end-turn has room
  // beyond the gates. In winding layouts, aim the ring along its lane tangent.
  const start=i%half===0,end=i%half===half-1;
  const previous=start?p:points[i-1], next=end?p:points[i+1];
  const dx=next.x-previous.x,dz=next.z-previous.z,length=Math.hypot(dx,dz)||1;
  const nx=layout==='highlow'?p.dir:dx/length,nz=layout==='highlow'?0:dz/length;
  return {x:p.x*mirror,y:p.y,z:p.z*mirror,nx:nx*mirror,nz:nz*mirror,number:i+1,radius:COURSE_RING,tube:COURSE_TUBE};
 });
}
export function courseSpawn(gates){
 const g=gates[0];return{x:g.x-1.15*g.nx,y:PLAYER_RADIUS,z:g.z-1.15*g.nz,yaw:Math.atan2(g.nz,g.nx)};
}
const coords=(p,g)=>{const x=p.x-g.x,z=p.z-g.z;return {depth:x*g.nx+z*g.nz,radial:Math.hypot(p.y-g.y,-x*g.nz+z*g.nx)};};
const lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
export function crossedCourseGate(a,b,g){
 if(!g)return false;const before=coords(a,g).depth,after=coords(b,g).depth;
 return before<0&&after>=0&&coords(lerp(a,b,before/(before-after)),g).radial <= g.radius-g.tube-PLAYER_RADIUS+1e-8;
}
const frameDistance=(p,g)=>{const q=coords(p,g);return Math.hypot(q.depth,q.radial-g.radius)-g.tube-PLAYER_RADIUS;};
// Check the sphere swept along the short game step, including ring rim contact.
export function hitCourseFrame(a,b,g){
 const q=coords(a,g),r=coords(b,g),margin=g.tube+PLAYER_RADIUS;
 if((q.depth>margin&&r.depth>margin)||(q.depth < -margin&&r.depth < -margin))return null;
 const length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z),n=Math.min(150,Math.max(1,Math.ceil(length/.035)));
 const initial=frameDistance(a,g);
 if(initial<=0 && frameDistance(b,g)>initial+1e-6)return null;
 for(let i=1;i<=n;i++)if(frameDistance(lerp(a,b,i/n),g)<=0)return lerp(a,b,(i-1)/n);
 return null;
}
export function tickObstacleCourse(round,before,pilots,dt){
 if(round.finished||!round.started&&!pilots.every(p=>p.armed))return;
 round.started=true;round.remaining=Math.max(0,round.remaining-dt);
 if(round.remaining<=1e-9){round.remaining=0;round.finished=true;return;}
 for(const [i,pilot] of pilots.entries()){
  if(round.finishTime[i]!=null)continue;
  const gates=round.trainingCourse[i],a=before[i];if(!gates||!a||!pilot.armed)continue;
  let contact=false;
  for(const g of gates){const safe=hitCourseFrame(a,pilot.p,g);if(safe){Object.assign(pilot.p,safe);if(pilot.v)for(const axis of ['x','y','z'])pilot.v[axis]*=-.28;contact=true;break;}}
  if(contact&&!round.contact[i])round.penalties[i]++;
  round.contact[i]=contact||round.contact[i]&&gates.some(g=>frameDistance(pilot.p,g)<.065);
  if(!contact&&crossedCourseGate(a,pilot.p,gates[round.points[i]])){
   round.points[i]++;
   if(round.points[i]===gates.length)round.finishTime[i]=round.duration-round.remaining;
  }
 }
 if(round.finishTime.slice(0,round.solo?1:2).every(t=>t!=null))round.finished=true;
}
