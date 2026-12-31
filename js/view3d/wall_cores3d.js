/* The solid middle of a corner of three or more walls (js/wall_cores.js), built
   into the group of the wall that owns it. It is hidden, cut and capped with
   that wall, and wears the wall's main material. `segments` are the heights
   of a wall whose lower and upper parts are built differently. */
import { S } from "../state.js";
import { THREE } from "../three_lazy.js";
import { ownedCoreSolids } from "../wall_cores.js";
import { wallMainLayer } from "../wall_types.js";

export function addWallCores(group, wall, top, context, segments = []) {
  const solids = ownedCoreSolids(wall, top, context, segments.map(segment => segment.top));
  if (!solids.length) return;
  const layers = group.children.filter(m => m.isMesh && m.userData.wallLayer && !m.userData.wallLayer.capOnly);
  if (!layers.length) return;
  function mainAt(height) {
    const segment = segments.find(s => s.solid && height > s.bottom && height < s.top);
    const typed = segment?.wallTypeId && segment.wallTypeId !== wall.wallTypeId
      ? { ...wall, wallTypeId: segment.wallTypeId, layers: undefined } : wall;
    const own = layers.filter(m => !segment || m.userData.wallLayer.role === segment.role);
    const id = wallMainLayer(typed, S)?.id;
    // a framed cavity has no mesh of its own: the first board stands in
    return own.find(m => m.userData.wallLayer.layerId === id) || own[0] || layers[0];
  }
  group.updateMatrix();
  const toLocal = new THREE.Matrix4().copy(group.matrix).invert();
  for (const { points, bottom, top: height } of solids) {
    const main = mainAt((bottom + height) / 2);
    // as low as the walls, which reach just under the floor
    const base = bottom > 0 ? bottom : -2.5;
    const shape = new THREE.Shape(points.map(p => new THREE.Vector2(p.x, -p.z)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height - base, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, base, 0);
    geometry.applyMatrix4(toLocal);
    const mesh = new THREE.Mesh(geometry, main.material);
    mesh.castShadow = main.castShadow;
    mesh.receiveShadow = main.receiveShadow;
    mesh.userData.wallLayer = { ...main.userData.wallLayer, core: true };
    if (main.userData.physicsProps) mesh.userData.physicsProps = main.userData.physicsProps;
    group.add(mesh);
  }
}
