import { THREE, TSL } from "../three_lazy.js";
import { diffuseReflectance } from "../room_bounce.js";
import { itemTransformHeld } from "../picture_idle.js";

// First diffuse bounce of local luminaires. Trace a fixed distribution from
// the emitter, then integrate the illuminated patches at the receiver. Both
// the hits and their weights depend on the scene, including off-screen faces.
const PATCH_LIMIT = 64, CELL = 50;
const settled = new WeakMap();
let lightingRevision = 0;
export function invalidateSurfaceBounce() { lightingRevision++; }
export function surfaceBounceReady(scene) { return settled.get(scene)?.() ?? false; }

function meshTree(entries) {
  if (!entries.length) return null;
  const box = new THREE.Box3();
  for (const entry of entries) box.union(entry.box);
  if (entries.length <= 6) return { box, entries };
  const size = box.getSize(new THREE.Vector3());
  const axis = size.x >= size.z && size.x >= size.y ? "x" : size.y >= size.z ? "y" : "z";
  entries.sort((a, b) => a.center[axis] - b.center[axis]);
  const mid = entries.length >> 1;
  return { box, left: meshTree(entries.slice(0, mid)), right: meshTree(entries.slice(mid)) };
}

function boxDistance(box, ray, point) {
  if (box.containsPoint(ray.origin)) return 0;
  return ray.intersectBox(box, point) ? point.distanceTo(ray.origin) : Infinity;
}

function firstSurface(tree, ray, hits, point) {
  if (!tree.entries) {
    const a = boxDistance(tree.left.box, ray.ray, point), b = boxDistance(tree.right.box, ray.ray, point);
    const near = a <= b ? tree.left : tree.right, far = a <= b ? tree.right : tree.left;
    const first = Math.min(a, b) < ray.far ? firstSurface(near, ray, hits, point) : null;
    return Math.max(a, b) < ray.far ? firstSurface(far, ray, hits, point) || first : first;
  }
  let nearest = null;
  for (const entry of tree.entries) {
    if (boxDistance(entry.box, ray.ray, point) >= ray.far) continue;
    hits.length = 0;
    entry.mesh.raycast(ray, hits);
    for (const hit of hits) {
      const mat = Array.isArray(entry.mesh.material) ? entry.mesh.material[hit.face?.materialIndex] : entry.mesh.material;
      if (!hit.face || !mat?.visible || mat.opacity < .25 || mat.transmission > .8 || hit.distance >= ray.far) continue;
      ray.far = hit.distance;
      nearest = hit;
    }
  }
  return nearest;
}

function* traceLamp(light, count, tree, patches, roomBounce, reflectances) {
  const origin = light.getWorldPosition(new THREE.Vector3()), direction = new THREE.Vector3();
  const axis = light.isSpotLight ? light.target.getWorldPosition(new THREE.Vector3()).sub(origin).normalize() : new THREE.Vector3(0, 1, 0);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  const outer = light.isSpotLight ? Math.cos(light.angle) : -1;
  const inner = light.isSpotLight ? Math.cos(light.angle * (1 - light.penumbra)) : 1;
  const omega = 2 * Math.PI * (1 - outer) / count, ray = new THREE.Raycaster(), hits = [];
  const instanceMatrix = new THREE.Matrix4(), normalMatrix = new THREE.Matrix3(), point = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    yield;
    const cos = 1 - (1 - outer) * (i + .5) / count, sin = Math.sqrt(1 - cos * cos), phi = i * 2.399963229728653;
    direction.set(sin * Math.cos(phi), cos, sin * Math.sin(phi)).applyQuaternion(rotation);
    ray.set(origin, direction);
    ray.near = .15;
    ray.far = light.distance || 1500;
    const hit = firstSurface(tree, ray, hits, point);
    if (!hit) continue;
    const mesh = hit.object, mat = Array.isArray(mesh.material) ? mesh.material[hit.face.materialIndex] : mesh.material;
    if (mat.userData.lampLuminance || !(mat.isMeshStandardMaterial || mat.isMeshPhongMaterial || mat.isMeshLambertMaterial)) continue;
    let world = mesh.matrixWorld;
    if (hit.instanceId != null && mesh.isInstancedMesh) {
      mesh.getMatrixAt(hit.instanceId, instanceMatrix);
      world = instanceMatrix.premultiply(mesh.matrixWorld);
    }
    const n = hit.face.normal.clone().applyNormalMatrix(normalMatrix.getNormalMatrix(world));
    if (n.dot(direction) > 0) n.negate();
    const p = hit.point, face = [n.x, n.y, n.z].map(v => Math.round(v * 2)).join(",");
    const room = roomBounce.surfaceRoom(p, n, mesh.userData.lightPlace);
    if (room < 0) continue;
    const key = [room, face, Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL)].join("|");
    let patch = patches.get(key);
    if (!patch) {
      patch = { p: new THREE.Vector3(), n: new THREE.Vector3(), rgb: new THREE.Color(0), area: 0, weight: 0, room };
      patches.set(key, patch);
    }
    if (!reflectances.has(mat)) reflectances.set(mat, diffuseReflectance(mat));
    const [r, g, b] = reflectances.get(mat);
    const cone = light.isSpotLight && inner > outer ? THREE.MathUtils.smoothstep(cos, outer, inner) : 1;
    const falloff = light.distance ? Math.max(0, 1 - (hit.distance / light.distance) ** 4) ** 2 : 1;
    const flux = light.intensity * omega * cone * falloff, c = light.color;
    const energy = flux * Math.max(r * c.r, g * c.g, b * c.b);
    patch.rgb.r += flux * r * c.r;
    patch.rgb.g += flux * g * c.g;
    patch.rgb.b += flux * b * c.b;
    patch.p.addScaledVector(p, energy);
    patch.n.addScaledVector(n, energy);
    patch.weight += energy;
    patch.area += Math.min(CELL * CELL, hit.distance ** 2 * omega / Math.max(.1, -n.dot(direction)));
  }
}

function* collectPatches(scene, roomBounce) {
  const meshes = [], lamps = [];
  scene.updateMatrixWorld(true);
  scene.traverseVisible(o => {
    if ((o.isSpotLight || o.isPointLight) && o.intensity > 0) lamps.push(o);
    if (!o.isMesh || !o.geometry || !(o.castShadow || o.receiveShadow) || !o.layers.isEnabled(0)) return;
    const bounds = o.isInstancedMesh ? o : o.geometry;
    if (!bounds.boundingBox) bounds.computeBoundingBox();
    const box = bounds.boundingBox.clone().applyMatrix4(o.matrixWorld);
    if (!box.isEmpty()) meshes.push({ mesh: o, box, center: box.getCenter(new THREE.Vector3()) });
  });
  const patches = new Map(), reflectances = new Map(), tree = meshTree(meshes);
  const rays = Math.max(64, Math.min(512, Math.floor(3072 / Math.max(1, lamps.length))));
  if (tree) for (const lamp of lamps) yield* traceLamp(lamp, rays, tree, patches, roomBounce, reflectances);
  return [...patches.values()].filter(p => p.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, PATCH_LIMIT);
}

export function surfaceBounceNode(scene, roomBounce, shadowRevision, position, normal, room, active, repaint) {
  let shadow = -1, lighting = -1, timer = null, job = null;
  const current = () => shadow === shadowRevision() && lighting === lightingRevision;
  settled.set(scene, current);
  const data = Array.from({ length: 3 * PATCH_LIMIT }, () => new THREE.Vector4());
  const records = TSL.uniformArray(data, "vec4").setGroup(TSL.renderGroup);
  const count = TSL.uniform(0, "int").setGroup(TSL.renderGroup);
  function publish(patches) {
    count.value = patches.length;
    patches.forEach((s, i) => {
      s.p.divideScalar(s.weight);
      s.n.normalize();
      data[3 * i].set(s.p.x, s.p.y, s.p.z, Math.max(64, Math.min(CELL * CELL, s.area) / Math.PI));
      data[3 * i + 1].set(s.n.x, s.n.y, s.n.z, s.room);
      data[3 * i + 2].set(s.rgb.r, s.rgb.g, s.rgb.b, 0);
    });
  }
  // Publish complete revisions between draws. Keep direct lighting live and
  // reuse the last complete diffuse solution throughout a transform gesture.
  // A pointer release may have no more scene draws, so the queued task also
  // resumes itself and requests a settling frame when the new solution is ready.
  function advance() {
    timer = null;
    if (!active()) { job = null; return; }
    if (itemTransformHeld()) {
      job = null;
      timer = setTimeout(advance, 50);
      return;
    }
    const revision = shadowRevision();
    if (!job || job.shadow !== revision || job.lighting !== lightingRevision) {
      job = { shadow: revision, lighting: lightingRevision, work: collectPatches(scene, roomBounce) };
    }
    const deadline = performance.now() + 3;
    do {
      const part = job.work.next();
      if (part.done) {
        publish(part.value);
        shadow = job.shadow;
        lighting = job.lighting;
        job = null;
        repaint();
        return;
      }
    } while (performance.now() < deadline);
    timer = setTimeout(advance, 0);
  }
  count.onRenderUpdate(() => {
    if (timer === null && !current()) timer = setTimeout(advance, 0);
    return count.value;
  });
  return TSL.Fn(() => {
    const total = TSL.vec3(0).toVar();
    TSL.Loop(count, ({ i }) => {
      const k = i.mul(3), p = records.element(k), n = records.element(k.add(1));
      const d = p.xyz.sub(position).toVar(), d2 = d.dot(d).max(.01).toVar();
      const cosines = normal.dot(d).max(0).mul(n.xyz.dot(d.negate()).max(0)).div(d2);
      const local = TSL.float(1).sub(d2.div(220 * 220)).clamp();
      const weight = cosines.mul(local.mul(local)).div(d2.add(p.w).mul(Math.PI ** 2));
      total.addAssign(records.element(k.add(2)).rgb.mul(TSL.select(room.equal(n.w), weight, 0)));
    });
    return total;
  })();
}
