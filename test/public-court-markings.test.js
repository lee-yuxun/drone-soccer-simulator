import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { createArena } from '../public-trial-release/src/models.js';
import { setSportsTakeoffMarkings, showsTakeoffLine, usesSharedCourt, dressSharedCourt } from '../public-trial-release/src/sim/sports-visuals.js';

for (const mode of ['free','match','lan','brush','relay','training']) {
  test('takeoff marking visibility in '+mode, () => {
    const floor=createArena(new Scene()).getObjectByName('Court and markings');
    setSportsTakeoffMarkings(floor,mode);
    const lines=floor.children.filter(m=>m.name==='Takeoff line');
    assert.equal(lines.length,2);
    assert.equal(showsTakeoffLine(mode),['free','match','lan'].includes(mode));
    assert.ok(lines.every(m=>m.visible===showsTakeoffLine(mode)));
    assert.ok(lines.every(m=>m.material.isMeshBasicMaterial && m.scale.x>=2 && m.position.y>.006));
    const goalLines=floor.children.filter(m=>m.name==='Goal zone line');
    assert.equal(goalLines.length,2);
    assert.ok(goalLines.every(m=>m.visible===showsTakeoffLine(mode)));
    assert.ok(floor.children.filter(m=>m.name==='Takeoff area edge').every(m=>!m.visible));
    assert.ok(floor.children.filter(m=>m.name==='Touch line').every(m=>m.visible));
  });
}

test('free, match and alternating gates share the same original ground surface', () => {
  const signatures = ['free','match','lan','relay','brush'].map(mode => {
    assert.equal(usesSharedCourt(mode, {length:6,width:3}), true);
    const arena=createArena(new Scene());
    dressSharedCourt(arena,mode);
    const floor=arena.getObjectByName('Court and markings');
    return floor.children.filter(m=>m.name==='Turf'||m.name==='Turf strip')
      .map(m=>[m.name,m.material.color.getHex(),m.material.roughness,m.material.map]);
  });
  for (const signature of signatures.slice(1)) assert.deepEqual(signature,signatures[0]);
  assert.equal(usesSharedCourt('relay',{obstacleCourse:true}),false);
  assert.equal(usesSharedCourt('training',{}),false);
});
