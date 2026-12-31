// Extract the planner scene for the CPU path tracer.
import { photoSurface } from "../pbr_material.js";
import { photoLampPower } from "../primitives.js";
import { S } from "../state.js";
import { THREE } from "../three_lazy.js";
import { backdropMode } from "./backdrop.js";
import { applyEnv } from "./gizmo_env.js";
import { daylightOverviewActive } from "./site_cutaway.js";
import {
  camera, dyn, ensureBuilt, envPT, ready3D, renderer, scene, shadowRoot, stubRoot, sun, svBox,
} from "../view3d.js";

function visitPhotoObjects(object, visit, included = []) {
  if (!object.visible || (object.userData?.exportSkip && !included.includes(object))) return;
  visit(object);
  for (const child of object.children) visitPhotoObjects(child, visit, included);
}
/* Everything the 3D view shows of the building. An export leaves out the
   stubs of cut walls and the other storeys; a photo of the view must not. */
function visitPhotoScene(visit, ...included) {
  visitPhotoObjects(dyn, visit, [stubRoot, ...included]);
  const stack = scene.getObjectByName("floorStack");
  if (stack) visitPhotoObjects(stack, visit, [stack]);
}

function readPhotoPixels(img) {
  if (!img?.width || !img.height || img.complete === false) return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    // A failed decode or a cross-origin image can also reject canvas readback.
    return null;
  }
}

/* The live view lights a room with each window's calibrated daylight, about
   ten times what its dim backdrop sky would send through the same glass.
   Give the tracer that ratio per channel, or a midday photo of a room comes
   out lit by its lamps alone. */
function windowGain(sky, windowRGB) {
  if (!windowRGB) return null;
  // irradiance of the tracer's sky on a vertical pane: upper half, lower half,
  // each its own gradient (skyRad in pt-worker.js) integrated over the angle
  const half = 0.5 * Math.PI * 1.35;
  return windowRGB.map((e, i) => {
    const mean = 0.3636 * sky.horizon[i] + 0.6364 * sky.zenith[i], low = 0.2102 * sky.horizon[i] + 0.7898 * sky.ground[i];
    return Math.max(1, e / Math.max(1e-6, half * (mean + low)));
  });
}

/* The live camera as plain data. `straight` levels it and shifts the lens
   instead, as architectural photographers do, so walls and door frames stay
   vertical in the picture. */
export function photoCamera(straight) {
  var fwd = camera.getWorldDirection(new THREE.Vector3());
  // past ~35 degrees a level lens would stretch the room out of recognition
  var shiftY = straight && Math.abs(fwd.y) < 0.57 ? fwd.y / Math.hypot(fwd.x, fwd.z) : 0;
  if (shiftY) fwd.setY(0).normalize();
  var right = new THREE.Vector3()
    .crossVectors(fwd, new THREE.Vector3(0, 1, 0))
    .normalize();
  var up = new THREE.Vector3().crossVectors(right, fwd);
  return {
    pos: [camera.position.x, camera.position.y, camera.position.z],
    fwd: [fwd.x, fwd.y, fwd.z],
    up: [up.x, up.y, up.z],
    fov: camera.fov,
    shiftY,
    // Photo mode uses the live projection ratio by default. Previously its
    // fixed 16:9 canvas changed the framing and made other viewports look
    // stretched or cropped when entering photo mode.
    aspect: camera.aspect,
  };
}

/* World position of the surface seen at (sx, sy) of a picture taken with
   `shot` (photoCamera), both -1..1 with y up, or null for open sky. Glass is
   looked through, as a photographer would. */
export function photoSurfaceAt(shot, aspect, sx, sy) {
  if (!ready3D) return null;
  const f = new THREE.Vector3(...shot.fwd), u = new THREE.Vector3(...shot.up), r = new THREE.Vector3().crossVectors(f, u);
  const tan = Math.tan(shot.fov * Math.PI / 360);
  const dir = f.clone().addScaledVector(r, sx * tan * aspect).addScaledVector(u, sy * tan + shot.shiftY).normalize();
  const ray = new THREE.Raycaster(new THREE.Vector3(...shot.pos), dir), hits = [];
  ray.layers.mask = camera.layers.mask;
  scene.updateMatrixWorld(true);
  visitPhotoScene(o => {
    if (!o.isMesh || !o.material || !ray.layers.test(o.layers)) return;
    // picking may be switched off on a merged mesh; the camera still sees it
    (o.isInstancedMesh ? THREE.InstancedMesh : THREE.Mesh).prototype.raycast.call(o, ray, hits);
  });
  hits.sort((a, b) => a.distance - b.distance);
  const seen = hits.find(hit => {
    const m = Array.isArray(hit.object.material) ? hit.object.material[hit.face?.materialIndex ?? 0] : hit.object.material;
    return m && !m.transmission && !(m.transparent && m.opacity < 0.95);
  });
  return seen ? seen.point.toArray() : null;
}

/* The planner scene as plain data for the tracer. `transparent` leaves out
   what the camera sees past the model: sky, ground and studio backdrop. */
export function extractPTScene({ straight = false, transparent = false } = {}) {
  if (!ready3D) return null;
  ensureBuilt();
  if (!envPT) applyEnv();
  scene.updateMatrixWorld(true);
  var sd = new THREE.Vector3()
    .subVectors(sun.target.position, sun.position)
    .normalize();
  const overview = daylightOverviewActive();
  const photoExposure = sun.userData.lightExposure ?? renderer.toneMappingExposure;
  var materials = [],
    matKey = {},
    textures = [],
    texKey = {},
    pixels = new Map(),
    prims = [],
    lights = [],
    portals = [],
    details = [],
    detKey = {};
  // Every worker holds its own copy of the pixels, so keep no more of them
  // than a photo can show: a 1K tile, and 512 px of relief.
  const shrink = (d, limit) => Math.max(1, Math.ceil(Math.max(d.width, d.height) / limit));
  function pixelsOf(map) {
    if (!pixels.has(map.image)) pixels.set(map.image, readPhotoPixels(map.image));
    return pixels.get(map.image);
  }
  function reduced(d, k, write) {
    const w = Math.max(1, Math.floor(d.width / k)), h = Math.max(1, Math.floor(d.height / k));
    const data = new Uint8ClampedArray(w * h * 4), mean = [0, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      mean[0] = mean[1] = mean[2] = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
        const at = ((y * k + j) * d.width + x * k + i) * 4;
        for (let c = 0; c < 3; c++) mean[c] += d.data[at + c] / (k * k);
      }
      write(data, (y * w + x) * 4, mean);
    }
    return { w, h, data };
  }
  // One image for the relief: tangent-space normal in xy, roughness in z.
  function regDetail(surface, rx, ry) {
    if (!surface?.normalMap || !surface.ormMap) return -1;
    const key = [surface.normalMap.uuid, surface.ormMap.uuid, rx, ry, surface.fixedRoughness].join("|");
    if (detKey[key] != null) return detKey[key];
    const n = pixelsOf(surface.normalMap), r = pixelsOf(surface.ormMap);
    if (!n || !r || n.width !== r.width || n.height !== r.height) return -1;
    const k = shrink(n, 512);
    const map = reduced(n, k, (out, at, m) => { out[at] = m[0]; out[at + 1] = m[1]; });
    reduced(r, k, (out, at, m) => { map.data[at + 2] = surface.fixedRoughness == null ? m[1] : 255 * surface.fixedRoughness; });
    detKey[key] = details.length;
    details.push({ ...map, rx, ry });
    return detKey[key];
  }
  function regTex(map, repeat) {
    const rx = repeat?.[0] ?? map.repeat.x, ry = repeat?.[1] ?? map.repeat.y;
    const key = [map.uuid, rx, ry].join("|");
    if (texKey[key] != null) return texKey[key];
    const d = pixelsOf(map);
    if (!d) return -1;
    const k = shrink(d, 1024);
    texKey[key] = textures.length;
    const flip = !!map.flipY;
    textures.push(k === 1 ? { w: d.width, h: d.height, rx, ry, flip, data: d.data } : {
      ...reduced(d, k, (out, at, m) => { out.set(m, at); }), rx, ry, flip,
    });
    return texKey[key];
  }
  // A lamp's sampled light stands on its bulb or shade, so that mesh must not
  // shade it: the live view marks the same parts as casting no shadow.
  function ownsLight(o) {
    if (o.castShadow) return false;
    for (let at = o.parent; at; at = at.parent) if (at.fixture) return true;
    return false;
  }
  function regMat(m, cameraHidden, clear, glow) {
    const surface = photoSurface(m);
    const color = surface?.tint || m.color;
    const map = surface?.map || m.map;
    const opacity = m.transmission ? 1 - m.transmission : m.transparent ? m.opacity : 1;
    var em =
      m.emissive && (m.emissive.r || m.emissive.g || m.emissive.b)
        ? [m.emissive.r, m.emissive.g, m.emissive.b]
        : [0, 0, 0];
    var rec = {
      color: [color.r, color.g, color.b],
      rough: surface?.rough ?? m.roughness ?? 0.8,
      metal: surface?.metal ?? m.metalness ?? 0,
      opacity: cameraHidden && m.opacity === 0 ? 1 : opacity,
      cameraHidden,
      emissive: em,
      emissiveI: (m.emissiveIntensity || 0) * photoExposure / 3,
      // its light is sampled directly; counting the lit shade again would double it
      lamp: m.userData?.lampLuminance != null,
      clear,
      glow, // {loop, height}: a cove's light fades away from its strip
      coat: m.clearcoat || 0,
      coatRough: m.clearcoatRoughness || 0,
      tex: map ? regTex(map, surface?.repeat) : -1,
      detail: regDetail(surface, surface?.repeat?.[0], surface?.repeat?.[1]),
    };
    const key = JSON.stringify(rec);
    if (matKey[key] == null) {
      matKey[key] = materials.length;
      materials.push(rec);
    }
    return matKey[key];
  }
  // Inverse world transform as 12 row-major affine coefficients.
  function inverseWorld(o) {
    var e = new THREE.Matrix4().copy(o.matrixWorld).invert().elements;
    return [
      e[0],
      e[4],
      e[8],
      e[12],
      e[1],
      e[5],
      e[9],
      e[13],
      e[2],
      e[6],
      e[10],
      e[14],
    ];
  }
  function aabbOf(o) {
    var b = new THREE.Box3().setFromObject(o);
    return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
  }
  /* World-space corners of a mesh (or one material group of it), with its
     corner normals: cushions, lampshades and turned legs shade as curves. */
  const point = new THREE.Vector3(), corner = [];
  function meshPrim(g, matrix, mi, start, count) {
    const pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
    const ix = g.index?.array, tris = Math.floor(count / 3);
    const p = new Float32Array(tris * 9), uv = ua ? new Float32Array(tris * 6) : null;
    let n = na ? new Float32Array(tris * 9) : null, curved = false;
    const toWorld = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let k = 0; k < tris * 3; k++) {
      const i = ix ? ix[start + k] : start + k;
      point.fromBufferAttribute(pa, i).applyMatrix4(matrix).toArray(p, k * 3);
      if (uv) { uv[k * 2] = ua.getX(i); uv[k * 2 + 1] = ua.getY(i); }
      if (!n) continue;
      point.fromBufferAttribute(na, i);
      corner[k % 3] = [point.x, point.y, point.z];
      point.applyMatrix3(toWorld).normalize().toArray(n, k * 3);
      if (!curved && k % 3 === 2) curved = corner.some((c, a) =>
        c[0] * corner[(a + 1) % 3][0] + c[1] * corner[(a + 1) % 3][1] + c[2] * corner[(a + 1) % 3][2] < 0.9999);
    }
    if (!curved) n = null; // flat faces need no corner normals
    if (tris) prims.push({ t: "m", m: mi, p, n, uv });
  }
  // The exact solids below stand centred and square in their own frame. A
  // geometry moved, turned or stretched after it was built goes as triangles.
  function untouched(g, p) {
    const at = g.attributes.position, close = (a, b) => Math.abs(a - b) <= 1e-3 * (1 + Math.abs(b));
    g.computeBoundingBox();
    const { min, max } = g.boundingBox;
    if (!close(min.y, -max.y)) return false;
    if (g.type === "BoxGeometry") {
      for (let i = 0; i < at.count; i++) if (!close(Math.abs(at.getX(i)), max.x) || !close(Math.abs(at.getY(i)), max.y) ||
        !close(Math.abs(at.getZ(i)), max.z)) return false;
      return true;
    }
    const r = p.radius ?? p.radiusTop, start = p.thetaStart || 0;
    if (!close(max.y, p.height / 2 || r) || [max.x, max.z, -min.x, -min.z].some(v => v > r * 1.001 || v < r * 0.8)) return false;
    return g.type === "SphereGeometry" || close(at.getX(0), r * Math.sin(start)) && close(at.getY(0), p.height / 2) && close(at.getZ(0), r * Math.cos(start));
  }
  function extract(o) {
    if (o.isPointLight || o.isSpotLight) {
      const storey = o.userData.storeyAperture; // a window of another storey, in that storey's frame
      const sky = storey || (o.userData.win && o.visible ? o.userData.aperture : null);
      if (sky && sky.transmission > 0) portals.push({
        p: (storey ? o.getWorldPosition(new THREE.Vector3()).toArray() : [sky.x, sky.y, sky.z]), n: [sky.nx, sky.nz], w: sky.w, h: sky.h,
      });
      if (!sky && !o.userData.win && o.intensity > 0) {
        var lp = o.getWorldPosition(new THREE.Vector3());
        const light = {
          p: [lp.x, lp.y, lp.z],
          r: o.userData.sourceRadius || 7,
          color: [o.color.r, o.color.g, o.color.b],
          power: photoLampPower(o, photoExposure),
        };
        if (o.userData.photoCone) Object.assign(light, o.userData.photoCone); // a lit ceiling only shines down
        else if (o.isSpotLight) {
          light.direction = o.target.getWorldPosition(new THREE.Vector3()).sub(lp).normalize().toArray();
          light.cone = [Math.cos(o.angle), Math.cos(o.angle * (1 - o.penumbra))];
        }
        lights.push(light);
      }
      return;
    }
    if (!o.isMesh) return;
    var m = o.material;
    if (!m || m.visible === false) return;
    // The cut is for the camera. Skylight still has to enter through a window.
    const cameraHidden = transparent && o === studio || !o.layers.test(camera.layers) || overview && o.userData.role === "ceilingHidden";
    // The studio floor stays to give its light, though it casts no shadow.
    if (cameraHidden ? !o.castShadow && o !== studio : m.transparent && m.opacity === 0) return;
    const g = o.geometry, p = g.parameters || {}, all = g.index ? g.index.count : g.attributes.position?.count;
    // a batch hides the pieces a cut wall drew out by narrowing the draw range
    const first = g.drawRange.start, last = Math.min(all, first + g.drawRange.count), whole = Math.max(0, last - first);
    if (!whole) return;
    if (Array.isArray(m)) {
      if (o.isInstancedMesh) return; // the planner builds none; one copy in the wrong place helps nobody
      for (const part of g.groups) {
        const from = Math.max(first, part.start), to = Math.min(last, part.start + part.count);
        const face = m[part.materialIndex];
        if (to > from && face?.color && face.visible !== false && !(face.transparent && face.opacity === 0))
          meshPrim(g, o.matrixWorld, regMat(m[part.materialIndex], cameraHidden, ownsLight(o)), from, to - from);
      }
      return;
    }
    const mi = regMat(m, cameraHidden, ownsLight(o), o.userData.photoGlow);
    if (o.isInstancedMesh) {
      const at = new THREE.Matrix4();
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, at);
        meshPrim(g, at.premultiply(o.matrixWorld), mi, first, whole);
      }
      return;
    }
    // Exact solids are cheaper than triangles, but only when the mesh really
    // is one: RoundedBoxGeometry reports type "BoxGeometry" and has bevels to
    // catch the light, a tapered or open cylinder is a leg or a lampshade.
    // Texture and relief need the uvs of the real faces.
    const plain = materials[mi].tex < 0 && materials[mi].detail < 0;
    const plainBox = g.type === "BoxGeometry" && g.attributes.position.count === 24;
    const plainCylinder = g.type === "CylinderGeometry" && p.radiusTop === p.radiusBottom &&
      !p.openEnded && !(p.thetaLength < 6.283);
    const plainSphere = g.type === "SphereGeometry" && !(p.thetaLength < 3.1415) && !(p.phiLength < 6.283);
    const exact = plain && (plainBox || plainCylinder || plainSphere) && whole === all && untouched(g, p);
    if (exact && plainBox) {
      g.computeBoundingBox();
      var hx = (g.boundingBox.max.x - g.boundingBox.min.x) / 2;
      var hy = (g.boundingBox.max.y - g.boundingBox.min.y) / 2;
      var hz = (g.boundingBox.max.z - g.boundingBox.min.z) / 2;
      prims.push({
        t: "b",
        m: mi,
        inv: inverseWorld(o),
        h: [hx, hy, hz],
        aabb: aabbOf(o),
      });
    } else if (exact && plainCylinder) {
      prims.push({
        t: "c",
        m: mi,
        inv: inverseWorld(o),
        r: p.radiusTop,
        hh: p.height / 2,
        aabb: aabbOf(o),
      });
    } else if (exact && plainSphere) {
      prims.push({
        t: "s",
        m: mi,
        inv: inverseWorld(o),
        r: p.radius,
        aabb: aabbOf(o),
      });
    } else if (g.attributes?.position) meshPrim(g, o.matrixWorld, mi, first, whole);
  }
  // the studio's floor stands beside the house, not inside it
  const studio = scene.getObjectByName("studioFloor");
  visitPhotoScene(extract, overview ? shadowRoot : null);
  if (studio?.visible) extract(studio);
  return {
    camera: photoCamera(straight),
    transparent,
    sun: {
      dir: [sd.x, sd.y, sd.z],
      color: [sun.color.r, sun.color.g, sun.color.b],
      // Worker multiplies irradiance by SUN_SCALE=3 before diffuse reflection.
      intensity: sun.intensity * photoExposure / 3,
      angRad: 0.032,
    },
    sky: { ...envPT, backdrop: backdropMode(S.workspace) === "studio" && !svBox?.visible && scene.background?.isColor
      ? scene.background.toArray().map(c => c * photoExposure) : null,
      window: windowGain(envPT, sun.userData.windowSkyRGB), zenith: envPT.zenith.map(v => v * photoExposure),
      horizon: envPT.horizon.map(v => v * photoExposure), ground: envPT.ground.map(v => v * photoExposure) },
    exposure: 1, // meter before the worker's firefly clamp
    materials: materials,
    textures: textures,
    prims: prims,
    lights: lights,
    portals,
    details,
  };
}
