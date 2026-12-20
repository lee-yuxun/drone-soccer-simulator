import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { PILOT_FOV, pilotSidelinePose } from '../src/sim/view.js';

test('eye-level third-person camera keeps both sides and all corners in view across pane sizes', () => {
  for (const field of [{ length: 6, width: 3, height: 3 }, { length: 10, width: 5, height: 4 }]) {
    for (const aspect of [.44, 1, 1.78, 2.5]) {
      const { eye, target } = pilotSidelinePose(field, aspect);
      assert.equal(eye.y, 1.65);
      assert.equal(eye.y, target.y);
      assert.ok(eye.z > field.width / 2);
      const camera = new PerspectiveCamera(PILOT_FOV, aspect, .01, 150);
      camera.position.copy(eye);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      for (const x of [-field.length / 2, field.length / 2]) {
        for (const y of [0, field.height]) {
          for (const z of [-field.width / 2, field.width / 2]) {
            const p = new Vector3(x, y, z).project(camera);
            assert.ok(Math.abs(p.x) < .94 && Math.abs(p.y) < .94, JSON.stringify({ field, aspect, p }));
          }
        }
      }
    }
  }
});
