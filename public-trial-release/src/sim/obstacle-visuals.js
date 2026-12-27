// Original, procedural visuals for the virtual sports training course.
// This module only renders; obstacle-course.js remains the source of course, collision and scoring geometry.
import * as T from 'three';

const palette = Object.freeze({ neutral:0x79c7ef, next:0xffd23f, complete:0x49d7a6, contact:0xff9458 });
const css = color => '#'+color.toString(16).padStart(6,'0');
const v = (x,y,z) => new T.Vector3(x,y,z);
const matte = color => new T.MeshStandardMaterial({color,roughness:.76,metalness:.16});
const luminous = color => new T.MeshBasicMaterial({color,toneMapped:false});
function texturedMaterial(texture, options={}, basic=true){
  const M=basic?T.MeshBasicMaterial:T.MeshStandardMaterial;
  const surface=new M({map:texture,...options});
  surface.userData.courseOwnedTexture=true;
  return surface;
}
function image(width,height){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  return {canvas,ctx:canvas.getContext('2d')};
}
function canvasTexture(canvas){
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=4;return texture;
}
function box(group,size,position,material){
  const cube=new T.Mesh(new T.BoxGeometry(...size),material);cube.position.set(...position);group.add(cube);return cube;
}
function floorTexture(length,width){
  const W=1536,H=Math.round(W*width/length),{canvas,ctx}=image(W,H);
  const gradient=ctx.createLinearGradient(0,0,W,H);
  gradient.addColorStop(0,'#28434d');gradient.addColorStop(.53,'#192c36');gradient.addColorStop(1,'#263b46');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,W,H);
  const unit=W/length;
  for(let x=0;x<length;x++)for(let z=0;z<width;z++){
    if((x+z)%2===0){ctx.fillStyle='rgba(146,199,225,.023)';ctx.fillRect(x*unit,z*unit,unit,unit);}
  }
  ctx.lineWidth=1;ctx.strokeStyle='rgba(143,191,215,.13)';ctx.beginPath();
  for(let x=1;x<length;x++){ctx.moveTo(x*unit,0);ctx.lineTo(x*unit,H);}
  for(let z=1;z<width;z++){ctx.moveTo(0,z*unit);ctx.lineTo(W,z*unit);}
  ctx.stroke();ctx.lineWidth=5;ctx.strokeStyle='#a3c3ca';ctx.strokeRect(7,7,W-14,H-14);
  ctx.lineWidth=2;ctx.strokeStyle='#527078';ctx.strokeRect(22,22,W-44,H-44);
  ctx.strokeStyle='#7ed0d6';ctx.lineWidth=3;
  for(const x of [12,W-12])for(const y of [12,H-12]){
    ctx.beginPath();ctx.moveTo(x,y+Math.sign(H/2-y)*58);ctx.lineTo(x,y);ctx.lineTo(x+Math.sign(W/2-x)*58,y);ctx.stroke();
  }
  return canvasTexture(canvas);
}

// Arena architecture is low-profile and outside the playable field. No extra barriers are placed on a route.
export function createCourseHall(field){
  const {length:L,width:W}=field, group=new T.Group();group.name='Obstacle racing hall · visual only';
  const platform=new T.Mesh(new T.PlaneGeometry(L+4.8,W+4.8),texturedMaterial(floorTexture(L+4.8,W+4.8),{roughness:.94,metalness:.06},false));
  platform.rotation.x=-Math.PI/2;platform.position.y=-.045;group.add(platform);
  const floor=new T.Mesh(new T.PlaneGeometry(L,W),texturedMaterial(floorTexture(L,W),{roughness:.89,metalness:.08},false));
  floor.rotation.x=-Math.PI/2;floor.position.y=.011;floor.receiveShadow=true;group.add(floor);
  const shell=matte(0x263846),rail=matte(0x36515c),steel=matte(0x4c6b76),light=luminous(0x79d9ef),warm=luminous(0xe8e2b0);
  // Side pit lanes and low modular seating. All decoration sits well beyond the actual field.
  for(const side of [-1,1])for(const x of [-L*.30,0,L*.30]){
    box(group,[L*.245,.11,.58],[x,.055,side*(W/2+1.42)],shell);
    box(group,[L*.24,.075,.10],[x,.165,side*(W/2+1.66)],rail);
    box(group,[L*.195,.018,.065],[x,.125,side*(W/2+1.19)],light);
  }
  for(const side of [-1,1]){
    // Low outer kerbs and segmented illuminated sections are visual boundaries only.
    box(group,[L+.72,.14,.37],[0,.065,side*(W/2+.25)],shell);
    box(group,[L+.68,.04,.08],[0,.14,side*(W/2+.15)],rail);
    box(group,[.37,.14,W+.72],[side*(L/2+.25),.065,0],shell);
    box(group,[.08,.04,W+.68],[side*(L/2+.15),.14,0],rail);
    for(const x of [-L*.33,0,L*.33]){
      box(group,[L*.22,.023,.045],[x,.166,side*(W/2+.15)],light);
    }
    for(const z of [-W*.32,0,W*.32]){
      box(group,[.045,.023,W*.20],[side*(L/2+.15),.166,z],warm);
    }
  }
  // Four restrained corner beacons establish the scale of the hall, without hiding the rings or floor.
  for(const sx of [-1,1])for(const sz of [-1,1]){
    const x=sx*(L/2+.55),z=sz*(W/2+.55);
    box(group,[.3,.17,.30],[x,.08,z],shell);
    box(group,[.075,1.30,.075],[x,.82,z],steel);
    box(group,[.13,.26,.13],[x,1.48,z],light);
  }
  return group;
}

function drawRoute(gates,field){
  const W=1536,H=Math.round(W*field.width/field.length),{canvas,ctx}=image(W,H),unit=W/field.length;
  const map=(x,z)=>[(x+field.length/2)*unit,(z+field.width/2)*unit];
  const first=gates[0],last=gates.at(-1),p=[map(first.x-first.nx*1.15,first.z-first.nz*1.15),...gates.map(g=>map(g.x,g.z)),map(last.x+last.nx*.7,last.z+last.nz*.7)];
  const route=()=>{ctx.beginPath();ctx.moveTo(...p[0]);p.slice(1).forEach(point=>ctx.lineTo(...point));};
  ctx.lineJoin='round';ctx.lineCap='round';
  route();ctx.strokeStyle='rgba(6,15,22,.76)';ctx.lineWidth=unit*.43;ctx.stroke();
  route();ctx.strokeStyle='rgba(95,177,202,.32)';ctx.lineWidth=unit*.36;ctx.stroke();
  route();ctx.strokeStyle='rgba(166,225,232,.84)';ctx.lineWidth=unit*.023;ctx.setLineDash([unit*.22,unit*.16]);ctx.stroke();ctx.setLineDash([]);
  for(let i=1;i<p.length;i++){
    const [a,b]=[p[i-1],p[i]],dx=b[0]-a[0],dy=b[1]-a[1];
    const len=Math.hypot(dx,dy);if(len<unit*.55)continue;
    ctx.save();ctx.translate(a[0]+dx*.5,a[1]+dy*.5);ctx.rotate(Math.atan2(dy,dx));
    ctx.fillStyle='#d3f3f6';ctx.beginPath();ctx.moveTo(unit*.15,0);ctx.lineTo(-unit*.08,-unit*.11);ctx.lineTo(-unit*.035,0);ctx.lineTo(-unit*.08,unit*.11);ctx.closePath();ctx.fill();ctx.restore();
  }
  // Projection rings and ordered numbers on the floor complement floating labels for an overhead camera.
  for(const g of gates){const [x,z]=map(g.x,g.z);ctx.beginPath();ctx.arc(x,z,unit*.27,0,Math.PI*2);
    ctx.fillStyle='rgba(7,21,29,.90)';ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#9ad9e6';ctx.stroke();
    ctx.fillStyle='#f7fcff';ctx.font=`bold ${Math.round(unit*.28)}px system-ui`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(g.number),x,z+1);
  }
  // Distinct start and finish motifs; no supplementary obstacles.
  for(const [g,start] of [[first,true],[last,false]]){
    const [x,z]=map(g.x+(start?-1.07:.73)*g.nx,g.z+(start?-1.07:.73)*g.nz);
    ctx.save();ctx.translate(x,z);ctx.rotate(Math.atan2(g.nz,g.nx));
    const c=unit*.10,span=unit*.76;
    for(let row=0;row<2;row++)for(let col=0;col<8;col++){
      ctx.fillStyle=start?(row===col%2?'#72e1c7':'#21424b'):(row===col%2?'#e9f6f7':'#20313a');
      ctx.fillRect(-c+row*c,-span/2+col*span/8,c,span/8);
    }ctx.restore();
  }
  const material=texturedMaterial(canvasTexture(canvas),{transparent:true,depthWrite:false,toneMapped:false});
  const mesh=new T.Mesh(new T.PlaneGeometry(field.length,field.width),material);mesh.rotation.x=-Math.PI/2;mesh.position.y=.017;mesh.renderOrder=1;return mesh;
}
function bandColorGeometry(radius,tube){
  // Keep the ring's visible major radius and tube exactly the collision envelope.
  const geometry=new T.TorusGeometry(radius,tube,12,64),position=geometry.attributes.position,colors=[];
  for(let i=0;i<position.count;i++){
    const a=(Math.atan2(position.getY(i),position.getX(i))+Math.PI*2)%(Math.PI*2);
    const phase=a/(Math.PI*2)*8;
    const band=(phase%1)<.14;const factor=band?.26:1;
    colors.push(factor,factor,factor);
  }geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));return geometry;
}
function shapePath(ctx,x,y,w,h,r){
  ctx.beginPath();ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
}
function drawLabel({ctx,canvas,label,texture},g,i,count,status,color){
  const {width:W,height:H}=canvas;
  ctx.clearRect(0,0,W,H);shapePath(ctx,5,7,W-10,H-14,20);ctx.fillStyle='#10222ef7';ctx.fill();
  ctx.strokeStyle=css(color);ctx.lineWidth=status==='next'?8:5;ctx.stroke();
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#ffffff';ctx.font='900 61px system-ui,sans-serif';
  ctx.fillText(String(g.number).padStart(2,'0'),W*.35,H*.53);
  ctx.fillStyle=css(color);ctx.font='900 33px system-ui,sans-serif';
  ctx.fillText(status==='next'?'➜':status==='complete'?'✓':i===0?'▸':i===count-1?'⚑':'·',W*.78,H*.44);
  ctx.fillStyle='#d2e4ea';ctx.font='bold 15px system-ui,sans-serif';ctx.fillText(status==='next'?'NEXT':status==='complete'?'PASS':i===0?'START':i===count-1?'FINISH':'',W*.78,H*.74);
  texture.needsUpdate=true;label.scale.set(status==='next'?1.05:.76,status==='next'?.45:.32,1);
}
function makeLabel(){
  const {canvas,ctx}=image(256,112),texture=canvasTexture(canvas);
  const material=new T.SpriteMaterial({map:texture,transparent:true,depthWrite:false,toneMapped:false});material.userData.courseOwnedTexture=true;
  const label=new T.Sprite(material);return {ctx,canvas,texture,label};
}
function activeArrow(){
  const shape=new T.Shape();shape.moveTo(-.62,-.055);shape.lineTo(.27,-.055);shape.lineTo(.27,-.15);shape.lineTo(.63,0);shape.lineTo(.27,.15);shape.lineTo(.27,.055);shape.lineTo(-.62,.055);shape.closePath();
  const material=new T.MeshBasicMaterial({color:palette.next,side:T.DoubleSide,toneMapped:false,depthWrite:false});
  const arrow=new T.Mesh(new T.ShapeGeometry(shape),material);arrow.rotation.x=-Math.PI/2;
  const group=new T.Group();group.add(arrow);return {group,material};
}
export function buildCourseVisuals(gates,field){
  const group=new T.Group();group.name='Virtual sports course guides';
  group.add(drawRoute(gates,field));
  const entries=gates.map((g,i)=>{
    const surface=new T.MeshStandardMaterial({color:palette.neutral,emissive:palette.neutral,emissiveIntensity:.13,roughness:.39,metalness:.22,vertexColors:true});
    const ring=new T.Mesh(bandColorGeometry(g.radius,g.tube),surface);
    ring.position.set(g.x,g.y,g.z);ring.rotation.y=Math.atan2(g.nx,g.nz);group.add(ring);
    const label=makeLabel();label.label.position.set(g.x,g.y+g.radius+.28,g.z);group.add(label.label);
    return {g,surface,label};
  });
  const halo=new T.Mesh(new T.RingGeometry(.34,.43,48),new T.MeshBasicMaterial({color:palette.next,side:T.DoubleSide,toneMapped:false,transparent:true,opacity:.76,depthWrite:false}));halo.rotation.x=-Math.PI/2;halo.renderOrder=2;group.add(halo);
  const heightLine=new T.Line(new T.BufferGeometry().setFromPoints([v(0,0,0),v(0,1,0)]),new T.LineDashedMaterial({color:palette.next,dashSize:.10,gapSize:.075,transparent:true,opacity:.67,depthWrite:false}));group.add(heightLine);
  const arrow=activeArrow();group.add(arrow.group);
  return {group,entries,halo,heightLine,arrow,points:null,contact:null};
}
export function updateCourseVisuals(scene,points,contact){
  if(points===scene.points&&Boolean(contact)===scene.contact)return;
  scene.points=points;scene.contact=Boolean(contact);
  for(const [i,{g,surface,label}] of scene.entries.entries()){
    const status=i===points?'next':i<points?'complete':'waiting';
    const color=status==='next'?(contact?palette.contact:palette.next):status==='complete'?palette.complete:palette.neutral;
    surface.color.setHex(color);surface.emissive.setHex(color);
    surface.emissiveIntensity=status==='next'?.76:status==='complete'?.18:.12;
    drawLabel(label,g,i,scene.entries.length,status,color);
  }
  const g=scene.entries[points]?.g,active=Boolean(g);scene.halo.visible=scene.heightLine.visible=scene.arrow.group.visible=active;
  if(!g)return;
  const color=contact?palette.contact:palette.next;
  scene.halo.position.set(g.x,.025,g.z);scene.halo.material.color.setHex(color);
  const bottom=Math.max(.04,g.y-g.radius-g.tube);
  scene.heightLine.visible=bottom>.12;scene.heightLine.material.color.setHex(color);
  const lines=scene.heightLine.geometry.attributes.position;lines.setXYZ(0,g.x,.031,g.z);lines.setXYZ(1,g.x,bottom,g.z);lines.needsUpdate=true;scene.heightLine.computeLineDistances();scene.heightLine.geometry.computeBoundingSphere();
  scene.arrow.group.position.set(g.x-g.nx*.3,Math.max(.09,bottom-.055),g.z-g.nz*.3);scene.arrow.group.rotation.y=-Math.atan2(g.nz,g.nx);scene.arrow.material.color.setHex(color);
}
