import * as T from 'three';
import { goalRingPose } from './goal-motion.js';

const tau = Math.PI * 2;
const vec = (x, y, z) => new T.Vector3(x, y, z);
const mat = (color, extra = {}) => new T.MeshStandardMaterial({ color, ...extra });
const team = { red: { rim: 0xf13959, light: 0xff9dab, court: 0x8f263d },
  blue: { rim: 0x3679f2, light: 0x98d5ff, court: 0x244f9c } };

function placed(parent, name, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function ringGeometry(inner, outer, depth) {
  const shape = new T.Shape();
  shape.absarc(0, 0, outer, 0, tau);
  const hole = new T.Path();
  hole.absarc(0, 0, inner, 0, tau, true);
  shape.holes.push(hole);
  return new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 40 })
    .translate(0, 0, -depth / 2).rotateY(Math.PI / 2);
}

function strap(parent, surface, start, attachment) {
  const mesh = placed(parent, 'Suspension strap', new T.CylinderGeometry(.009, .009, 1, 8), surface);
  return { mesh, start, attachment };
}

// The end-line guides are fixed and leave an unobstructed sight line through the aperture.
export function createGoalDisplay(target, field) {
  const { direction: side, x, y, z, inner, outer, halfDepth } = target;
  const palette = side < 0 ? team.red : team.blue;
  const root = new T.Group();
  root.name = 'Suspended and marked goal';
  root.position.set(x, y, z);
  const suspended = new T.Group();
  root.add(suspended);
  const body = mat(0x192232, { roughness: .68 });
  const band = mat(palette.rim, { roughness: .51, emissive: palette.rim, emissiveIntensity: .2 });
  const glow = mat(palette.light, { emissive: palette.light, emissiveIntensity: .45 });
  const cord = mat(0xdee8ef, { roughness: .85 });
  const paint = mat(palette.court, { roughness: .85 });
  placed(suspended, 'Padded rim', ringGeometry(inner, outer, halfDepth * 2), body);
  for (const face of [-1, 1]) {
    placed(suspended, 'Team face', ringGeometry(inner + .023, outer - .018, .002), band, face * halfDepth);
    placed(suspended, 'High-contrast aperture stripe', ringGeometry(inner, inner + .015, .003), glow, face * halfDepth);
  }
  const strapHeight = field.height - .11 - y;
  const straps = [-1, 1].map(sign =>
    strap(root, cord, vec(0, strapHeight, sign * .52), vec(0, outer * .87, sign * outer * .47)));
  const top = new T.Group();
  root.add(top);
  const back = Math.max(halfDepth + .14, field.length / 2 - Math.abs(x) - .065);
  const floorY = .013 - y;
  for (const sign of [-1, 1]) {
    const laneZ = sign * (outer + .11);
    const length = Math.max(.06, back - halfDepth - .12);
    placed(top, 'Floor perspective guide', new T.BoxGeometry(length, .004, .035), paint,
      side * (back - length / 2), floorY, laneZ);
    placed(top, 'End reference marker', new T.BoxGeometry(.018, .31, .035), glow,
      side * back, floorY + .28, laneZ);
    const wing = placed(top, 'Contrast marker beyond the goal', new T.BoxGeometry(.018, .045, .105), band,
      side * back, -.07, sign * (outer + .19));
    wing.rotation.x = -sign * Math.PI / 8;
    placed(top, 'End reference base', new T.BoxGeometry(.08, .009, .155), paint, side * back, floorY, laneZ);
  }
  const up = vec(0, 1, 0), line = vec(), end = vec();
  return {
    id: target.id, direction: side, mesh: root,
    draw(motion, t) {
      const pose = goalRingPose(motion, t);
      suspended.position.x = pose.x;
      suspended.rotation.z = pose.tilt;
      suspended.rotation.y = pose.twist;
      for (const { mesh, start, attachment } of straps) {
        end.copy(attachment).applyEuler(suspended.rotation).add(suspended.position);
        line.subVectors(start, end);
        mesh.position.copy(start).lerp(end, .5);
        mesh.scale.y = line.length();
        mesh.quaternion.setFromUnitVectors(up, line.normalize());
      }
    },
  };
}
