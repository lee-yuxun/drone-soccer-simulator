import { RELAY_RADIUS } from './gate-relay.js';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { arenaDimensions, createArena, createDrone } from '../models.js';
import { angleDelta } from './flight.js';
import { createGoalDisplay } from './goal-display.js';
import { createSportsVenue, dressSportsCourt, dressSharedCourt, usesSharedCourt, showsTakeoffLine } from './sports-visuals.js';
import { createTurfSurface } from './stadium-detail.js';
import { createCourseHall, buildCourseVisuals, updateCourseVisuals } from './obstacle-visuals.js';

const vector = (x, y, z) => new T.Vector3(x, y, z);
const teamColors = [0xff4e59, 0x3d91ff];
const toVec = p => vector(p.x, p.y, p.z);
const colorMesh = (color, extra = {}) => new T.MeshStandardMaterial({ color, ...extra });
const guide = new T.SphereGeometry(1, 18, 12);

function disposeObject(object) {
  const geometries = new Set();
  const surfaces = new Set();
  object.traverse(mesh => {
    if (!mesh.isMesh && !mesh.isLine && !mesh.isSprite) return;
    if (!mesh.isSprite && mesh.geometry) geometries.add(mesh.geometry);
    if (Array.isArray(mesh.material)) mesh.material.forEach(mat => surfaces.add(mat));
    else surfaces.add(mesh.material);
  });
  geometries.forEach(geometry => { if (geometry !== guide) geometry.dispose(); });
  surfaces.forEach(surface => {
    if (surface.userData.courseOwnedTexture || surface.userData.courtOwnedTexture) surface.map?.dispose();
    surface.dispose();
  });
}

function addFilteredNet(arena, dimensions) {
  const net = arena.getObjectByName('Safety net and zip doors');
  const { length, width, height, tubeDiameter } = dimensions;
  const tubeRadius = tubeDiameter / 2;
  const span = length + tubeDiameter;
  const depth = width + tubeDiameter;

  function face(w, h, position, yaw = 0, pitch = 0) {
    const material = new T.MeshBasicMaterial({
      color: 0x223243, transparent: true, depthWrite: false, side: T.DoubleSide,
    });
    material.onBeforeCompile = shader => {
      shader.uniforms.netCells = { value: new T.Vector2(w / .11, h / .11) };
      shader.vertexShader = 'varying vec2 netUv;\n' + shader.vertexShader.replace(
        '#include <uv_vertex>', '#include <uv_vertex>\nnetUv = uv;');
      shader.fragmentShader = 'uniform vec2 netCells;\nvarying vec2 netUv;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>', `#include <color_fragment>
        vec2 cell = netUv * netCells;
        vec2 footprint = max(fwidth(cell), vec2(0.0001));
        vec2 distanceToThread = abs(fract(cell + 0.5) - 0.5);
        vec2 coverage = 1.0 - smoothstep(vec2(0.012), vec2(0.012) + footprint, distanceToThread);
        coverage *= min(vec2(1.0), vec2(0.048) / footprint);
        coverage *= 1.0 - smoothstep(vec2(0.25), vec2(0.72), footprint);
        diffuseColor.a *= 0.78 * max(coverage.x, coverage.y);`);
    };
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), material);
    mesh.position.set(...position);
    mesh.rotation.set(pitch, yaw, 0);
    net.add(mesh);
    return mesh;
  }

  for (const side of [-1, 1]) {
    face(span, height, [0, height / 2 + tubeRadius, side * depth / 2]);
    face(depth, height, [side * span / 2, height / 2 + tubeRadius, 0], Math.PI / 2).name='End net '+side;
  }
  face(span, depth, [0, height + tubeRadius, 0], 0, -Math.PI / 2);
}

export function chasePose(position, yaw, field) {
  const forward = vector(Math.cos(yaw), 0, Math.sin(yaw));
  const rear = forward.clone().negate();
  // Shorten along the same heading when the camera would pass through the net.
  const clearance = (coordinate, direction, halfSize) => Math.abs(direction) < .0001 ?
    Infinity : (Math.sign(direction) * (halfSize - .08) - coordinate) / direction;
  const distance = T.MathUtils.clamp(Math.min(
    clearance(position.x, rear.x, field.length / 2),
    clearance(position.z, rear.z, field.width / 2),
  ), .45, 1.55);
  const eye = position.clone().addScaledVector(rear, distance);
  eye.y += .34 + .22 * distance;
  eye.y = Math.min(eye.y, field.height - .055);
  const target = position.clone().addScaledVector(forward, .38 * distance);
  target.y += .085;
  return { eye, target };
}

export const PILOT_FOV = 48;
export function pilotSidelinePose(field, aspect = 1) {
  // Stable pilot position outside the long side of the cage. No drone yaw or
  // shake enters this camera, so turning the aircraft never rotates the court.
  const eyeHeight = Math.min(1.65, field.height * .65);
  const halfV = Math.tan(T.MathUtils.degToRad(PILOT_FOV / 2));
  const halfH = halfV * Math.max(.3, aspect);
  const halfLength = field.length / 2;
  const halfWidth = field.width / 2;
  const rise = Math.max(eyeHeight, field.height - eyeHeight);
  const clearance = Math.max(halfLength / halfH, rise / halfV) * 1.13 + .22;
  return { eye: vector(0, eyeHeight, halfWidth + clearance), target: vector(0, eyeHeight, 0) };
}

export const HOME_GOAL_FOV = 92;
export const homeGoalFov = aspect => T.MathUtils.lerp(116, HOME_GOAL_FOV,
  T.MathUtils.smoothstep(aspect, .24, .69));
const homeRimHeight = field => Math.min(field.height - .1, arenaDimensions.goalCenterHeight);
const homeRimRadius = arenaDimensions.goalOuterDiameter / 2;
const homeRearEye = (field, clearance) => Math.max(.10, homeRimHeight(field) - clearance);

// Place the virtual pilot on the centreline just outside the end net,
// with a wide lens so takeoff space is visible below the enlarged home rim.
export function homeGoalPose(field, team = 0, aspect = 1) {
  const side = team === 1 ? 1 : -1;
  const netX = field.length / 2 + (field.tubeDiameter ?? arenaDimensions.tubeDiameter) / 2;
  return homeGoalTrackingPose({ eye: vector(side * (netX + .045), 0, 0), aspect }, field, null);
}

export function homeGoalTrackingPose({ eye: anchor, aspect = 1 }, field, dronePosition) {
  const side = Math.sign(anchor.x) || -1;
  const baseline = field.length / 2;
  const inset = Math.min(arenaDimensions.goalInset, baseline * .67);
  const rimY = homeRimHeight(field);
  const activeY = T.MathUtils.clamp(dronePosition?.y ?? .10, .10, Math.max(.11, field.height - .10));
  const lift = T.MathUtils.smoothstep(activeY, .10, Math.max(.65, Math.min(field.height - .1, 2.30)));
  const eye = vector(anchor.x, homeRearEye(field, T.MathUtils.lerp(.46, .32, lift)), 0);
  const tiltTo = (x, y) => Math.atan2(y - eye.y, Math.max(.24, Math.abs(x - eye.x)));
  const nearX = side * (baseline - inset);
  const floor = tiltTo(nearX, .08);
  const top = tiltTo(nearX + side * .05, rimY + homeRimRadius);
  const aperture = T.MathUtils.degToRad(homeGoalFov(aspect) / 2) * .94;
  const basePitch = (top + floor) / 2 - .03;
  const desire = dronePosition ? tiltTo(dronePosition.x, dronePosition.y) : basePitch;
  const pitch = T.MathUtils.clamp(basePitch + T.MathUtils.clamp((desire - basePitch) * .23, -.08, .10),
    Math.min(basePitch, top - aperture), Math.max(basePitch, floor + aperture));
  return { eye, aspect, target: vector(0, eye.y + Math.tan(pitch) * Math.abs(eye.x), 0) };
}

export function splitViewports(width, height) {
  if (width >= 620) {
    const left = Math.floor(width / 2);
    return [[0, 0, left, height], [left, 0, width - left, height]];
  }
  const bottom = Math.floor(height / 2);
  return [[0, bottom, width, height - bottom], [0, 0, width, bottom]];
}

export function createView(container) {
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.55));
  renderer.domElement.setAttribute('aria-label', '足球無人機模擬器 3D 場地');
  container.append(renderer.domElement);

  const world = new T.Scene();
  world.background = new T.Color(0x111d2b);
  world.fog = new T.FogExp2(0x111d2b, .039);
  const itemFx=Array.from({length:2},()=>{
    const group=new T.Group();
    const candy=new T.Mesh(new T.SphereGeometry(.075,12,8),new T.MeshBasicMaterial({ color:0xffef9c }));
    candy.scale.set(1,1,1.5);
    const rocket=new T.Group();
    const body=new T.Mesh(new T.CapsuleGeometry(.062,.11,4,10),new T.MeshBasicMaterial({color:0xf45eff}));
    body.rotation.x=Math.PI/2;
    rocket.add(body);
    const tip=new T.Mesh(new T.ConeGeometry(.061,.085,10),new T.MeshBasicMaterial({color:0xffd6ff}));
    tip.rotation.x=Math.PI/2;tip.position.z=.133;rocket.add(tip);
    for(const direction of [-1,1]){
      const fin=new T.Mesh(new T.BoxGeometry(.11,.021,.085),new T.MeshBasicMaterial({color:0x8b7cff}));
      fin.position.set(direction*.075,0,-.07);rocket.add(fin);
    }
    const trail=new T.Mesh(new T.SphereGeometry(.06,8,6),new T.MeshBasicMaterial({
      color:0xffffff,transparent:true,opacity:.56,depthWrite:false,
    }));
    trail.position.z=-.12;trail.scale.z=2.7;
    group.add(candy,rocket,trail);group.visible=false;world.add(group);
    const sparkle=new T.Mesh(new T.RingGeometry(.78,1,24),new T.MeshBasicMaterial({
      color:0xffffff,transparent:true,side:T.DoubleSide,depthWrite:false,
    }));
    sparkle.visible=false;world.add(sparkle);
    return {group,candy,rocket,trail,sparkle,event:null,age:0,end:new T.Vector3()};
  });
  function updateItemFx(survival,dt){
    for(const [seat,fx] of itemFx.entries()){
      const shot=survival?.shots?.[seat], impact=survival?.impacts?.[seat];
      if(impact!==fx.event){fx.event=impact;fx.age=0;}
      fx.group.visible=Boolean(shot);
      if(shot){
        const large=shot.kind==='burst';
        fx.rocket.visible=large;fx.candy.visible=!large;
        fx.trail.material.color.setHex(large?0xf980ff:0xffcf70);
        fx.group.position.set(shot.p.x,shot.p.y,shot.p.z);
        fx.end.set(shot.p.x+shot.dx,shot.p.y,shot.p.z+shot.dz);
        fx.group.lookAt(fx.end);
      }
      const pop=fx.age/.32;
      fx.sparkle.visible=Boolean(impact&&pop<1);
      if(fx.sparkle.visible){
        fx.sparkle.position.set(impact.p.x,impact.p.y,impact.p.z);
        fx.sparkle.scale.setScalar(.08+.34*pop);
        fx.sparkle.material.color.setHex(impact.blocked?0x69e7ff:impact.kind==='burst'?0xfb8eff:0xffdf7c);
        fx.sparkle.material.opacity=.85*(1-pop);
      }
      fx.age+=dt;
    }
  }
  const environment = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  world.environment = pmrem.fromScene(environment, .06).texture;
  world.environmentIntensity = .56;
  pmrem.dispose();
  environment.dispose();

  const light = new T.DirectionalLight(0xf1faff, 2.05);
  light.position.set(-2, 7, 4);
  light.castShadow = true;
  Object.assign(light.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, far: 25 });
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.normalBias = .027;
  world.add(light, new T.HemisphereLight(0xc5e8ff, 0x607760, 1.17));

  const ground = new T.Mesh(new T.PlaneGeometry(180, 180), colorMesh(0x151f29));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -.07;
  ground.receiveShadow = true;
  world.add(ground);

  const stadium = new T.Group();
  const shaded = colorMesh(0x233244, { roughness: .78 });
  const structure = new T.BoxGeometry(23, .29, .36);
  const fixture = new T.BoxGeometry(1.35, .037, .14);
  const lamp = new T.MeshBasicMaterial({ color: 0x9ebbc8 });
  for (const side of [-1, 1]) {
    for (let step = 0; step < 6; step++) {
      const row = new T.Mesh(structure, shaded);
      row.position.set(0, step * .28, side * (5.55 + step * .39));
      stadium.add(row);
    }
    for (const x of [-8, -4, 0, 4, 8]) {
      const strip = new T.Mesh(fixture, lamp);
      strip.position.set(x, 4.45, 5 * side);
      stadium.add(strip);
    }
  }
  world.add(stadium);
  const sportsVenue=createSportsVenue();
  sportsVenue.visible=false;
  world.add(sportsVenue);

  const camera = new T.PerspectiveCamera(44, 1, .045, 86);
  const secondCamera = new T.PerspectiveCamera(44, 1, .045, 86);
  const secondTarget = vector(0, 0, 0);
  const orbit = new OrbitControls(camera, renderer.domElement);
  renderer.domElement.style.touchAction = '';
  orbit.enablePan = false;
  orbit.minDistance = 1;
  orbit.maxDistance = 24;
  orbit.maxPolarAngle = Math.PI * .51;
  let view = 'follow';
  let cameraDirty = true;
  const goalCameraFraming = [undefined, undefined];
  let quality = 'medium';
  let width = 0;
  let height = 0;

  const dronesGroup = new T.Group();
  const routes = new T.Group();
  const markers = new T.Group();
  const relayLayers=[new T.Group(),new T.Group()];
  const relayKeys=[];
  const courseVisuals=[];
  world.add(dronesGroup, routes, markers, ...relayLayers);
  const droneMeshes = new Map();
  const prototypes = teamColors.map((color, team) => {
    const group = new T.Group();
    const drone = createDrone(group);
    if (team === 1) {
      const materials = new Map();
      drone.getObjectByName('Red safety cage').traverse(mesh => {
        if (!mesh.isMesh) return;
        if (!materials.has(mesh.material)) {
          const surface = mesh.material.clone();
          surface.color.setHex(0x2877e8);
          materials.set(mesh.material, surface);
        }
        mesh.material = materials.get(mesh.material);
      });
    }
    return drone;
  });

  let arena;
  let fieldId;
  // Retain a small bounded set of render-only arenas to avoid recompiling
  // materials every time the player returns to a recently used mode.
  const arenaCache = new Map();
  const maxCachedArenas = 3;
  let visibleGoals = [];
  let routeId;
  let physicalField;
  let replay = false;
  let collisionShift = 0;
  let shakeEnabled = true;

  function changeField(state, practice) {
    const sports=['free','training','match','lan','brush'].includes(state.mode) && !state.field.obstacleCourse;
    const sharedCourt=usesSharedCourt(state.mode,state.field);
    const id = JSON.stringify([state.field, state.goals, practice?.cones ?? [], sports, sharedCourt, showsTakeoffLine(state.mode)]);
    if (id === fieldId) return;
    fieldId = id;
    physicalField = state.field;
    cameraDirty = true;
    if (arena) world.remove(arena);
    const cached = arenaCache.get(id);
    const racing=Boolean(state.field.obstacleCourse);
    stadium.visible=!racing&&!sports;
    sportsVenue.visible=sports;
    world.background.setHex(racing?0x102331:0x111d2b);
    world.fog.color.copy(world.background);
    world.fog.density=racing?.027:.039;
    ground.material.color.setHex(racing?0x1a2b36:0x151f29);
    if (cached) {
      arena=cached.arena; visibleGoals=cached.visibleGoals;
      arenaCache.delete(id); arenaCache.set(id,cached);
      world.add(arena); applyQuality(); return;
    }
    const dims = { ...arenaDimensions, ...state.field };
    arena = createArena(world, dims, { meshNet: false });
    addFilteredNet(arena, dims);
    // Dedicated racing hall: eliminate soccer net/posts/bleachers from the
    // course camera. Boundary still marked on the training floor.
    if(sharedCourt) dressSharedCourt(arena,state.mode);
    else if(sports) dressSportsCourt(arena,state.field,state.mode);
    if(!racing) {
      const surface=createTurfSurface(T,state.field);
      surface.name='Detailed turf'; surface.material.userData.courtOwnedTexture=true; arena.add(surface);
    }
    if(racing){
      arena.getObjectByName('Inflatable frame').visible=false;
      arena.getObjectByName('Safety net and zip doors').visible=false;
      arena.add(createCourseHall(state.field));
    }
    const red = arena.getObjectByName('Red goal');
    const blue = arena.getObjectByName('Blue goal');
    visibleGoals = [];
    for (const target of state.goals) {
      const goal = createGoalDisplay(target, state.field);
      arena.add(goal.mesh);
      visibleGoals.push(goal);
    }
    // Keep source meshes owned by the arena for disposal.
    red.visible = false;
    blue.visible = false;
    for (const mesh of arena.getObjectByName('Court and markings').children) {
      mesh.receiveShadow=true;
      if(state.field.obstacleCourse){
        if(mesh.name==='Turf')mesh.material.color.setHex(0x263943);
        else mesh.visible=false;
      }
    }
    for (const cone of practice?.cones ?? []) {
      const marker = new T.Mesh(new T.ConeGeometry(.15, .42, 14), colorMesh(0xff932e));
      marker.position.set(cone.x, .21, cone.z);
      arena.add(marker);
    }
    arenaCache.set(id,{arena,visibleGoals});
    while(arenaCache.size>maxCachedArenas){
      const [key, entry]=arenaCache.entries().next().value;
      arenaCache.delete(key); disposeObject(entry.arena);
    }
    applyQuality();
  }

  function applyQuality() {
    renderer.shadowMap.enabled = quality === 'high';
    if (arena) arena.getObjectByName('Safety net and zip doors').visible = quality !== 'low' && !physicalField?.obstacleCourse;
  }

  function addDrone(drone) {
    const wrapper = new T.Group();
    const body = prototypes[drone.team].clone();
    wrapper.add(body);
    // Visual-only striker ribbon. It hangs beneath the cage; no change to scoring or collision radius.
    const strikerRibbon = new T.Group();
    strikerRibbon.position.y = -.082;
    for (let side = 0; side < 2; side++) {
      const strip = new T.Mesh(new T.PlaneGeometry(.027, .052), new T.MeshBasicMaterial({ color: 0xffdc3c, side: T.DoubleSide }));
      strip.position.y = -.026;
      strip.rotation.y = side * Math.PI / 2;
      strikerRibbon.add(strip);
    }
    wrapper.add(strikerRibbon);
    const marker = new T.Mesh(new T.RingGeometry(.142, .169, drone.role === 'striker' ? 36 : 6),
      new T.MeshBasicMaterial({ color: teamColors[drone.team], transparent: true, opacity: .90, side: T.DoubleSide }));
    marker.rotation.x = -Math.PI / 2;
    const arrow = new T.Mesh(new T.ConeGeometry(.042, .105, 3), new T.MeshBasicMaterial({ color: teamColors[drone.team] }));
    arrow.position.set(.155, .008, 0);
    arrow.rotation.z = -Math.PI / 2;
    wrapper.add(arrow);
    // The high-contrast chevron stays horizontal and follows yaw, not tilt.
    const heading = new T.Group();
    const headingLine = new T.Mesh(new T.BoxGeometry(.13,.014,.027),
      new T.MeshBasicMaterial({color:0xffee86,depthTest:false}));
    const headingTip = new T.Mesh(new T.ConeGeometry(.064,.12,3),
      new T.MeshBasicMaterial({color:0xffee86,depthTest:false}));
    headingLine.position.set(.195,.09,0);
    headingTip.position.set(.315,.09,0);
    headingTip.rotation.set(Math.PI/2,0,-Math.PI/2);
    for (const part of [headingTip,headingLine]) { part.renderOrder=12;heading.add(part); }
    heading.visible=false;
    wrapper.add(heading);
    const shield=new T.Mesh(new T.SphereGeometry(.22,24,14),new T.MeshBasicMaterial({
      color:0x5edfff,transparent:true,opacity:.28,depthWrite:false}));
    shield.visible=false;
    wrapper.add(shield);
    dronesGroup.add(wrapper, marker);
    const rotors = body.children.filter(node => node.name.startsWith('Rotor '));
    const model = { wrapper, body, marker, rotors, heading, shield, strikerRibbon };
    droneMeshes.set(drone.id, model);
    return model;
  }

  function updateDrones(drones, time, dt, online, own) {
    const ids = new Set(drones.map(drone => drone.id));
    for (const [id, entry] of droneMeshes) {
      if (ids.has(id)) continue;
      entry.wrapper.traverse(node => {
        if (node.isMesh && node.geometry.type === 'ConeGeometry') { node.geometry.dispose(); node.material.dispose(); }
      });
      entry.heading.children.filter(node=>node.geometry.type!=='ConeGeometry').forEach(node=>{node.geometry.dispose();node.material.dispose();});
      for (const strip of entry.strikerRibbon.children) { strip.geometry.dispose(); strip.material.dispose(); }
      entry.shield.geometry.dispose();entry.shield.material.dispose();
      entry.marker.geometry.dispose(); entry.marker.material.dispose();
      dronesGroup.remove(entry.wrapper, entry.marker);
      droneMeshes.delete(id);
    }
    for (const drone of drones) {
      const existing = droneMeshes.get(drone.id);
      const model = existing ?? addDrone(drone);
      const target = toVec(drone.p);
      const snap = !existing || replay || model.wrapper.position.distanceToSquared(target) > 1.45 ** 2;
      if (snap || online && drone.id !== own) model.wrapper.position.copy(target);
      else model.wrapper.position.lerp(target, Math.min(1, dt * 23));
      model.marker.position.set(model.wrapper.position.x, .006, model.wrapper.position.z);
      if (online && drone.id === own && !snap) {
        const turn = 1 - Math.exp(-dt * 28);
        model.wrapper.rotation.y += turn * angleDelta(model.wrapper.rotation.y, -drone.yaw);
        model.body.rotation.z += turn * angleDelta(model.body.rotation.z, -drone.pitch);
        model.body.rotation.x += turn * angleDelta(model.body.rotation.x, drone.roll);
      } else {
        model.wrapper.rotation.y = -drone.yaw;
        model.body.rotation.z = -drone.pitch;
        model.body.rotation.x = drone.roll;
      }
      model.rotors.forEach((rotor, index) => {
        if (drone.armed) rotor.rotation.y = (index % 2 ? -1 : 1) * 45 * time + index * Math.PI / 4;
      });
    }
  }

  function setVisibility(drones, own, lens, isolated) {
    for (const drone of drones) {
      const model = droneMeshes.get(drone.id);
      const visible = drone.active && (!isolated || own === drone.id) && !(lens === 'fpv' && own === drone.id && !replay);
      model.wrapper.visible = visible;
      model.strikerRibbon.visible = visible && drone.role === 'striker';
      model.strikerRibbon.scale.y = Math.max(.08, Math.min(1, (model.wrapper.position.y - .083) / .052));
      model.heading.visible = visible && lens === 'goal' && drone.id === own;
      model.marker.visible = visible && (drone.role === 'striker' || drone.id === own);
    }
  }

  function clear(layer) {
    for (const child of [...layer.children]) { layer.remove(child); if(child.userData.courseLabel){child.material.map?.dispose();child.material.dispose();}else disposeObject(child); }
  }

  function setCourseMarkers(index,gates,points,contact){
    const layer=relayLayers[index],key='course|'+gates.map(g=>[g.x,g.y,g.z,g.nx,g.nz,g.radius,g.tube].join(',')).join(';');
    if(relayKeys[index]!==key||!courseVisuals[index]){
      clear(layer);relayKeys[index]=key;
      courseVisuals[index]=buildCourseVisuals(gates,physicalField);
      layer.add(courseVisuals[index].group);
    }
    updateCourseVisuals(courseVisuals[index],points,contact);
  }
  function setRelayMarker(index,gate,obstacles,contact) {
    const layer=relayLayers[index];
    const key=gate ? [gate.x,gate.y,gate.z,gate.direction,obstacles.length].join(':') : '';
    if(relayKeys[index]===key){
      for(const item of layer.children) {
        const p=obstacles[item.userData.obstacleIndex];
        if(!p)continue;
        item.position.set(p.x,p.y,p.z);
        item.material.color.setHex(contact?0xffca54:0xff5267);
      }
      return;
    }
    relayKeys[index]=key;
    clear(layer);
    courseVisuals[index]=undefined;
    if (gate) {
      const center=vector(gate.x,gate.y,gate.z);
      const ring=new T.Mesh(new T.TorusGeometry(RELAY_RADIUS,.023,12,48), new T.MeshBasicMaterial({color:0xd7fb79}));
      ring.position.copy(center);
      ring.rotation.y=Math.PI/2;
      layer.add(ring);
      const arrow = new T.ArrowHelper(vector(gate.direction,0,0), vector(gate.x-.7*gate.direction,gate.y-.55,gate.z),1.23,0xd7fb79,.22,.15);
      layer.add(arrow);
      for(const [obstacleIndex,p] of obstacles.entries()){
        const obstacle=new T.Mesh(new T.IcosahedronGeometry(p.r,1),new T.MeshStandardMaterial({color:contact?0xffca54:0xff5267,roughness:.48,emissive:0x570616,emissiveIntensity:.55}));
        obstacle.userData.obstacleIndex=obstacleIndex;
        obstacle.position.set(p.x,p.y,p.z);
        layer.add(obstacle);
      }
      return;
    }
  }
  function setMarkers(training, hints) {
    const key = training ? [training.level.title, training.stage, training.started, hints, Boolean(training.result)].join('|') : '';
    if (key === routeId) return;
    routeId = key;
    clear(markers);
    if (!training || !hints || training.result) return;
    const stages = !training.started && training.takeoffTarget ?
      [{ p: training.takeoffTarget, radius: .19 }] :
      training.level.stages.slice(training.stage, training.stage + (training.level.previewStages ?? 5));
    for (const [index, stage] of stages.entries()) {
      if (!stage.p || stage.type === 'check') continue;
      const bright = index === 0;
      const target = new T.Mesh(guide, new T.MeshBasicMaterial({ color: bright ? 0xd7fb79 : 0xb2e7f5,
        transparent: true, opacity: bright ? .38 : .16, depthWrite: false }));
      target.position.copy(toVec(stage.p));
      target.scale.setScalar(stage.type === 'goal' ? .085 : Math.min(stage.radius ?? .28, .32));
      markers.add(target);
      if (bright) {
        const drop = new T.Line(new T.BufferGeometry().setFromPoints([toVec(stage.p), vector(stage.p.x, 0, stage.p.z)]),
          new T.LineBasicMaterial({ color: 0xc9ee79, transparent: true, opacity: .46 }));
        markers.add(drop);
      }
    }
  }

  function cameraStep(state, own, dt, lens, paneCamera, target, isPrimary) {
    const size = Math.max(state.field.length / 6, state.field.width / 3.8, state.field.height / 3.9, 1);
    const ownDrone = state.drones.find(drone => drone.id === own);
    const player = (ownDrone?.active ? ownDrone : null) ??
      state.drones.find(drone => drone.active && drone.role === 'striker') ??
      state.drones.find(drone => drone.active);
    const look = vector(0, state.field.obstacleCourse ? .82 : state.field.height * .40, 0);
    const overviewFit = Math.max(.86, 1.17 / Math.sqrt(paneCamera.aspect));
    let position = state.field.obstacleCourse ? vector(7.1,9.5,9.3).multiplyScalar(Math.max(1,1.1/Math.sqrt(paneCamera.aspect))) : vector(4.2, 3.8, 7.7).multiplyScalar(size * overviewFit);
    if (isPrimary) orbit.enabled = lens === 'orbit';
    if (lens === 'orbit' && !cameraDirty) { orbit.update(); return; }
    if (lens === 'sideline') {
      const pose = pilotSidelinePose(state.field, paneCamera.aspect);
      position = pose.eye;
      look.copy(pose.target);
    } else if (lens === 'top') {
      position = vector(0, 7.7 * size * Math.max(1, 1 / paneCamera.aspect), .001);
      look.y = 0;
    } else if (lens === 'goal') {
      const team = ownDrone?.team === 1 ? 1 : 0;
      const pane = isPrimary ? 0 : 1;
      const key = [state.field.length, state.field.width, state.field.height, team, paneCamera.aspect].join(':');
      let framing = goalCameraFraming[pane];
      if (framing?.key !== key) {
        framing = { key, pose: homeGoalPose(state.field, team, paneCamera.aspect) };
        goalCameraFraming[pane] = framing;
      }
      const pose = homeGoalTrackingPose(framing.pose, state.field, ownDrone?.active ? ownDrone.p : null);
      position = pose.eye;
      look.copy(pose.target);
    } else if (player && ['follow', 'fpv'].includes(lens)) {
      const model = droneMeshes.get(player.id);
      const yaw = model ? -model.wrapper.rotation.y : player.yaw;
      const pitch = model ? -model.body.rotation.z : player.pitch;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const point = model?.wrapper.position ?? toVec(player.p);
      if (lens === 'fpv') {
        position = point.clone().add(vector(c * .10, .055, s * .10));
        look.copy(point).add(vector(c * 2, -pitch * .7, s * 2));
      } else {
        // The sports obstacle course has no enclosing net: its following camera can
        // stay just outside the marked field, keeping the entire cage in the portrait.
        const pose = state.field.obstacleCourse ? {
          eye:point.clone().add(vector(-c*1.52,.65,-s*1.52)),
          target:point.clone().add(vector(c*.58,.08,s*.58))
        } : chasePose(point, yaw, state.field);
        position = pose.eye;
        look.copy(pose.target);
        // This camera-only adjustment keeps both the virtual player and the next gate
        // visible on takeoff; neither the game's position nor control inputs are modified.
        if(state.field.obstacleCourse){
          const visuals=courseVisuals[isPrimary?0:1],next=visuals?.entries[visuals.points]?.g;
          if(next){
            const dx=next.x-position.x,dz=next.z-position.z;
            const ahead=dx*c+dz*s,lateral=Math.abs(-dx*s+dz*c);
            if(ahead>.45 && lateral<ahead*.66+next.radius){
              const distance=Math.max(.25,Math.hypot(point.x-position.x,point.z-position.z));
              const droneAngle=Math.atan2(point.y-.14-position.y,distance);
              const upper=Math.atan2(next.y+next.radius+.48-position.y,ahead);
              const pitch=T.MathUtils.clamp((droneAngle+upper)*.5,-.54,.47);
              look.y=position.y+Math.tan(pitch)*Math.max(.55,Math.hypot(look.x-position.x,look.z-position.z));
            }
          }
        }
        const brushGoal = state.brushSeconds && state.goals.find(goal => goal.direction === (player.team ? -1 : 1));
        if (brushGoal) {
          const distance = Math.hypot(point.x - position.x, point.z - position.z);
          const goalAhead = (brushGoal.x - position.x) * c + (brushGoal.z - position.z) * s;
          const droneAngle = Math.atan2(point.y - position.y, distance);
          const lookAngle = goalAhead > .4 ? (droneAngle + Math.atan2(brushGoal.y - position.y, goalAhead)) / 2 : droneAngle * .65;
          look.set(point.x + c * .85, position.y + Math.tan(lookAngle) * (distance + .85), point.z + s * .85);
        }
      }
    } else if (state.field.length > 8) {
      position.z *= 1.11;
    }
    if (shakeEnabled && !state.duelBrush && !replay && collisionShift > 0 && lens !== 'top' && lens !== 'sideline' && lens !== 'goal') {
      const offset = Math.sin(state.time * 95) * collisionShift * .02;
      if (lens === 'follow') position.y += offset;
      else position.x += offset;
    }
    const ease = cameraDirty || (lens === 'follow' && player) ? 1 : lens === 'goal' ?
      1 - Math.exp(-5.5 * dt) : Math.min(1, dt * (lens === 'fpv' ? 14 : 9));
    paneCamera.position.lerp(position, ease);
    target.lerp(look, ease);
    if (lens === 'goal') {
      // Smooth only lift and pitch. No lateral drift even on viewport changes.
      paneCamera.position.x = position.x;
      paneCamera.position.z = 0;
      target.x = 0;
      target.z = 0;
    }
    paneCamera.lookAt(target);
    if (isPrimary && cameraDirty && orbit.enabled) orbit.update();
  }

  const resize = () => {
    width = container.clientWidth;
    height = container.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    cameraDirty = true;
  };
  new ResizeObserver(resize).observe(container);
  resize();

  return {
    mode(name) { view = name; cameraDirty = true; },
    quality(value) {
      quality = value;
      renderer.setPixelRatio(value === 'low' ? 1 : Math.min(devicePixelRatio, value === 'high' ? 2 : 1.55));
      applyQuality();
      resize();
    },
    shake(value) { shakeEnabled = value; },
    bump() { collisionShift = 1; },
    draw(state, own, dt, { training, hints = true, playingReplay = false, partner, partnerLens = 'follow', online = false, relayGates = null, relayObstacles = [], relayContacts, relayCourses = null, relayCoursePoints = [], survival } = {}) {
      if (!width || !height) return false;
      replay = playingReplay;
      changeField(state, training?.level);
      for (const goal of visibleGoals) goal.draw(state.goalMotion?.[goal.id], state.time);
      setMarkers(relayGates||relayCourses ? null : training,hints);
      relayLayers.forEach((_,i)=>relayCourses?.[i]?setCourseMarkers(i,relayCourses[i],relayCoursePoints[i]??0,relayContacts?.[i]):setRelayMarker(i,relayGates?.[i],relayObstacles,relayContacts?.[i]));
      updateDrones(state.drones, state.time, dt, online, own);
      updateItemFx(survival,dt);
      state.drones.forEach((d,i)=>{
        const shield=droneMeshes.get(d.id).shield, seat=survival?.seats[i];
        shield.visible=Boolean(seat && (seat.guard>0||seat.flash>0));
        if(shield.visible) {
          shield.material.color.setHex(seat.guard>0?0x62e6ff:0xffb24b);
          shield.material.opacity=seat.flash>0?.53:.28;
        }
      });
      const panes = partner ? splitViewports(width, height) : [[0, 0, width, height]];
      const layout = partner ? (panes[1][0] ? 'horizontal' : 'vertical') : '';
      if ((container.dataset.split ?? '') !== layout) {
        if (layout) container.dataset.split = layout;
        else delete container.dataset.split;
        cameraDirty = true;
      }
      renderer.setScissorTest(Boolean(partner));
      const foregroundPillar = arena.getObjectByName('Near sideline centre pillar');
      const endNets=[arena.getObjectByName('End net -1'),arena.getObjectByName('End net 1')];
      for (const [index, bounds] of panes.entries()) {
        relayLayers.forEach((layer,i)=>{layer.visible=Boolean(relayGates||relayCourses) && i===index;});
        const paneCamera = index ? secondCamera : camera;
        const actor = index ? partner : own;
        const lens = index ? partnerLens : partner && view === 'orbit' ? 'follow' : view;
        const aspect = bounds[2] / bounds[3];
        const fov = lens === 'sideline' ? PILOT_FOV : lens === 'goal' ? homeGoalFov(aspect) : state.field.obstacleCourse && lens === 'follow' ? 78 : (state.brushSeconds || relayGates || relayCourses) && lens === 'follow' ? 74 : 44;
        if (paneCamera.aspect !== aspect || paneCamera.fov !== fov) {
          paneCamera.aspect = aspect;
          paneCamera.fov = fov;
          paneCamera.updateProjectionMatrix();
        }
        renderer.setViewport(...bounds);
        if (partner) renderer.setScissor(...bounds);
        const isolated = (state.duelBrush || Boolean(relayGates||relayCourses)) && Boolean(partner);
        setVisibility(state.drones, actor, lens, isolated);
        for (const { direction, mesh } of visibleGoals) mesh.visible = !isolated || direction === (index ? -1 : 1);
        // The virtual pilot stands behind this thick support; do not let it hide play.
        foregroundPillar.visible = lens !== 'sideline';
        cameraStep(state, actor, dt, lens, paneCamera, index ? secondTarget : orbit.target, index === 0);
        const actorDrone = state.drones.find(drone=>drone.id===actor);
        const actorTeam = actorDrone?.team ?? 0;
        const foregroundGoal = lens === 'goal' && actorDrone?.active ?
          visibleGoals.find(goal => goal.direction === (actorTeam === 1 ? 1 : -1)) : null;
        const dronePosition = foregroundGoal && droneMeshes.get(actor)?.wrapper.position;
        for (const goal of visibleGoals) {
          if (goal === foregroundGoal) goal.visibilityFrom(paneCamera.position, dronePosition);
          else goal.visibilityFrom();
        }
        endNets.forEach((net,team)=>{net.material.opacity=lens==='goal' && team===actorTeam ? .28:1;});
        for (const fx of itemFx) if (fx.sparkle.visible) fx.sparkle.quaternion.copy(paneCamera.quaternion);
        renderer.render(world, paneCamera);
      }
      foregroundPillar.visible = true;
      for (const goal of visibleGoals) goal.visibilityFrom();
      endNets.forEach(net=>{net.material.opacity=1;});
      renderer.setScissorTest(false);
      cameraDirty = false;
      if (shakeEnabled && !replay) collisionShift = Math.max(0, collisionShift - dt * 4);
      return true;
    },
    paths(paths) {
      clear(routes);
      for (const { frames, color, paint, marks } of paths) {
        if (frames.length < 2) continue;
        const values = frames.map(frame => vector(...frame.p));
        const geometry = new T.BufferGeometry().setFromPoints(values);
        const material = new T.LineBasicMaterial({ color, transparent: true, opacity: .9 });
        if (paint !== 'team') {
          const buffer = frames.flatMap(frame => {
            const t = paint === 'velocity' ? Math.hypot(...frame.v) / 4 : frame.p[1] / (physicalField?.height ?? 3);
            return new T.Color().setHSL((1 - T.MathUtils.clamp(t, 0, 1)) * .58, .92, .60).toArray();
          });
          geometry.setAttribute('color', new T.Float32BufferAttribute(buffer, 3));
          material.vertexColors = true;
          material.color.setHex(0xffffff);
        }
        routes.add(new T.Line(geometry, material));
        if (marks) {
          for (const [frame, markColor] of marks) {
            if (!frame) continue;
            const marker = new T.Mesh(guide, new T.MeshBasicMaterial({ color: markColor }));
            marker.position.set(...frame.p);
            marker.scale.setScalar(.046);
            routes.add(marker);
          }
        }
      }
    },
    image() { return renderer.domElement.toDataURL('image/png'); },
  };
}
