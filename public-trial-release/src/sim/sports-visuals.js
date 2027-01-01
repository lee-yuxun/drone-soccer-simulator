import * as T from 'three';

// Render-only sports dressings. All geometry remains outside the original
// flight boundary; regulation lines/goal geometry stay owned by their models.
const sportsMaterial = (color, roughness=0.8) => new T.MeshStandardMaterial({color,roughness});
function batch(parent, boxes, material) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(1,1,1),material,boxes.length);
  const dummy = new T.Object3D();
  boxes.forEach(([x,y,z,w,h,d],i)=>{
    dummy.position.set(x,y,z); dummy.scale.set(w,h,d); dummy.updateMatrix();
    mesh.setMatrixAt(i,dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate=true; parent.add(mesh);
}
export function createSportsVenue() {
  const group = new T.Group();
  group.name='Sports venue shell';
  const body=[], rails=[], lamps=[], accents=[[],[]], seating=[[],[]];
  for (const side of [-1,1]) {
    for(let step=0;step<7;step++) {
      let z=side*(5.65+step*.46), y=.22+step*.32;
      body.push([0,y,z,24,.32,.47]);
      for(let x=-10;x<=10;x+=.58){
        if(Math.abs(x)<1.05 || Math.abs(Math.abs(x)-5.3)<.45) continue;
        seating[((Math.round(x*100)+step)%3===0)?0:1].push([x,y+.22,z,.48,.13,.32]);
      }
    }
    for(let x=-10;x<=10;x+=4) {
      body.push([x,3.8,side*9.15,.20,6.2,.20]);
      rails.push([x,5.9,side*6.2,.14,.18,6.4]);
      lamps.push([x,5.72,side*5.0,1.95,.07,.36]);
    }
    body.push([0,3.85,side*9.15,24,6.9,.25]);
    rails.push([0,1.14,side*5.30,24,.07,.16],[0,6.2,side*6.2,24,.18,.22]);
    accents[0].push([-6,.41,side*5.18,11.8,.15,.045]);
    accents[1].push([6,.41,side*5.18,11.8,.15,.045]);
  }
  for(const side of [-1,1]){
    body.push([side*12,3.45,0,.23,6.9,18]);
    rails.push([side*11.85,5.65,0,.07,.15,18]);
    accents[side>0?1:0].push([side*11.84,2.8,0,.045,.23,17.5]);
  }
  batch(group,body,sportsMaterial(0x24394e));
  batch(group,rails,sportsMaterial(0x54697d,.48));
  batch(group,seating[0],sportsMaterial(0x426277));
  batch(group,seating[1],sportsMaterial(0x2f485f));
  batch(group,lamps,new T.MeshBasicMaterial({color:0xe2f4ff}));
  batch(group,accents[0],new T.MeshBasicMaterial({color:0xff725e}));
  batch(group,accents[1],new T.MeshBasicMaterial({color:0x619dff}));
  return group;
}
function turfTexture() {
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,256,256);
  let seed=84317;
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  for(let i=0;i<11000;i++) {
    ctx.globalAlpha=.13+random()*.25;
    const tone=Math.round(145+random()*110);
    ctx.fillStyle='rgb('+tone+','+tone+','+tone+')';
    ctx.fillRect(random()*256,random()*256,.5+random()*1.5,1+random()*2);
  }
  for(let x=0;x<256;x+=16) {ctx.globalAlpha=.13;ctx.fillStyle='#666666';ctx.fillRect(x,0,1,256);}
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  map.wrapS=map.wrapT=T.RepeatWrapping;map.repeat.set(2,5);map.anisotropy=2;
  return map;
}
// Only the ordinary flight and match arenas need the takeoff line. Fun
// scoring and alternating-gate courses stay free of goal-area guides.
export const showsTakeoffLine = mode => ['free','match','lan'].includes(mode);
// The standard court uses the same original turf surface as alternating gates.
// Stadium scenery is independent of this ground treatment.
export const usesSharedCourt = (mode, field) =>
  !field.obstacleCourse && ['free','match','lan','relay','brush'].includes(mode);
export function dressSharedCourt(arena, mode) {
  setSportsTakeoffMarkings(arena.getObjectByName('Court and markings'), mode);
}
export function setSportsTakeoffMarkings(floor, mode) {
  for (const mesh of floor.children) {
    if (mesh.name==='Goal zone line') mesh.visible=showsTakeoffLine(mode);
    if (mesh.name==='Takeoff area edge') mesh.visible=false;
    if (mesh.name==='Takeoff line') {
      mesh.visible=showsTakeoffLine(mode);
      // A single high-contrast bar per end, not the two side guides behind
      // the goal. Raise it just above the turf to remain legible at low angles.
      mesh.scale.set(2.6,1,1.15);
      mesh.position.y=.012;
      if (!mesh.material.isMeshBasicMaterial) mesh.material=new T.MeshBasicMaterial({
        color:0xf5ffe9, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-2
      });
    }
  }
}
export function dressSportsCourt(arena, field, mode) {
  const floor=arena.getObjectByName('Court and markings');
  const turf=turfTexture();
  let ownsTexture=false;
  setSportsTakeoffMarkings(floor, mode);
  for(const mesh of floor.children) {
    if(mesh.name==='Turf'||mesh.name==='Turf strip'){
      const mat=mesh.material;
      mat.color.setHex(mesh.name==='Turf'?0x296c5b:mat.color.getHex()===0x3f8a4b?0x367864:0x306f5e);
      mat.map=turf;mat.roughness=.87;
      if(!ownsTexture){mat.userData.courseOwnedTexture=true;ownsTexture=true;}
      mat.needsUpdate=true;
    }
    if(['Halfway line','Touch line','End line','Centre circle'].includes(mesh.name))
      mesh.material.color.setHex(0xe9f8e8);
  }
  // No coloured floor overlays: only neutral regulation markings remain.

}
