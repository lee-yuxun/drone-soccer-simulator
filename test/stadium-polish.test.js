import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createStadiumDetail, createTurfSurface, turfPixels } from '../src/sim/stadium-detail.js';
import { createRenderBudget } from '../src/sim/render-budget.js';
import { droneAt, neutral, stepDrone } from '../src/sim/flight.js';
import { controlDefaults } from '../src/sim/config.js';

test('court texture is deterministic, opaque and follows lengthwise mowing stripes',()=>{
  const a=turfPixels(120,60,6), b=turfPixels(120,60,6);
  assert.deepEqual(a,b);
  assert.equal(a.length,120*60*4);
  assert.ok(a.every((v,i)=>i%4!==3 || v===255));
  assert.notEqual(a[1],a[10*4+1]);
  const surface=createTurfSurface(T,{length:6,width:3});
  assert.equal(surface.material.map.colorSpace,T.SRGBColorSpace);
  assert.equal(surface.geometry.parameters.width,6);
  surface.material.map.dispose();surface.material.dispose();surface.geometry.dispose();
});
test('stadium details use instancing and stay outside the court',()=>{
  const group=createStadiumDetail(T);
  assert.ok(group.children.some(x=>x.isInstancedMesh && x.count>=500));
  for(const mesh of group.children.filter(x=>x.isInstancedMesh)) {
    const matrix=new T.Matrix4(),pos=new T.Vector3();
    for(let i=0;i<mesh.count;i++){
      mesh.getMatrixAt(i,matrix);pos.setFromMatrixPosition(matrix);
      assert.ok(Math.abs(pos.z)>1.5);
    }
  }
});
test('adaptive render budget changes resolution slowly and ignores suspended frames',()=>{
  const b=createRenderBudget();
  for(let i=0;i<220;i++)b.sample(1/30);
  assert.equal(b.scale,.75);
  const before=b.scale;b.sample(2);assert.equal(b.scale,before);
  for(let i=0;i<1800;i++)b.sample(1/60);
  assert.equal(b.scale,1);
});
test('assisted neutral brakes faster than manual without altering hover height',()=>{
  const fly=manual=>{
    const d=droneAt({y:1.5});d.armed=true;d.v.x=1;
    for(let i=0;i<120;i++)stepDrone(d,neutral(),1/120,controlDefaults,manual);
    return d;
  };
  const assist=fly(false),manual=fly(true);
  assert.ok(assist.v.x<manual.v.x);
  assert.ok(Math.abs(assist.p.y-1.5)<1e-6);
});
test('flight response remains finite at different step sizes',()=>{
  for (const rate of [60,120,240]){
    const d=droneAt({y:1});d.armed=true;
    for(let i=0;i<rate;i++)stepDrone(d,{...neutral(),pitch:.5},1/rate,controlDefaults,false);
    assert.ok(Object.values(d.p).every(Number.isFinite));
    assert.ok(Object.values(d.v).every(Number.isFinite));
  }
});
