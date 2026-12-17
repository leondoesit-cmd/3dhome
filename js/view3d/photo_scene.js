// Extract the planner scene for the CPU path tracer.
import { photoSurface } from "../pbr_material.js";
import { photoLampPower } from "../primitives.js";
import { THREE } from "../three_lazy.js";
import { applyEnv } from "./gizmo_env.js";
import {
  camera, dyn, ensureBuilt, envPT, ready3D, renderer, scene, sun,
} from "../view3d.js";

function visitPhotoObjects(object, visit) {
  if (!object.visible || object.userData?.exportSkip) return;
  visit(object);
  for (const child of object.children) visitPhotoObjects(child, visit);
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

export function extractPTScene() {
  if (!ready3D) return null;
  ensureBuilt();
  if (!envPT) applyEnv();
  scene.updateMatrixWorld(true);
  var fwd = camera.getWorldDirection(new THREE.Vector3());
  var right = new THREE.Vector3()
    .crossVectors(fwd, new THREE.Vector3(0, 1, 0))
    .normalize();
  var up = new THREE.Vector3().crossVectors(right, fwd);
  var sd = new THREE.Vector3()
    .subVectors(sun.target.position, sun.position)
    .normalize();
  const photoExposure = renderer.toneMappingExposure;
  var materials = [],
    matKey = {},
    textures = [],
    texKey = {},
    pixels = new Map(),
    prims = [],
    lights = [];
  function regTex(map, repeat) {
    const rx = repeat?.[0] ?? map.repeat.x, ry = repeat?.[1] ?? map.repeat.y;
    const key = [map.uuid, rx, ry].join("|");
    if (texKey[key] != null) return texKey[key];
    if (!pixels.has(map.image)) pixels.set(map.image, readPhotoPixels(map.image));
    const d = pixels.get(map.image);
    if (!d) return -1;
    texKey[key] = textures.length;
    textures.push({
      w: d.width, h: d.height, rx, ry,
      data: d.data,
    });
    return texKey[key];
  }
  function regMat(m) {
    const surface = photoSurface(m);
    const color = surface?.tint || m.color;
    const map = surface?.map || m.map;
    var em =
      m.emissive && (m.emissive.r || m.emissive.g || m.emissive.b)
        ? [m.emissive.r, m.emissive.g, m.emissive.b]
        : [0, 0, 0];
    var rec = {
      color: [color.r, color.g, color.b],
      rough: surface?.rough ?? m.roughness ?? 0.8,
      metal: surface?.metal ?? m.metalness ?? 0,
      opacity: m.transmission ? 1 - m.transmission : m.transparent ? m.opacity : 1,
      emissive: em,
      emissiveI: (m.emissiveIntensity || 0) * photoExposure / 3,
      tex: map ? regTex(map, surface?.repeat) : -1,
    };
    var key =
      rec.color.join(",") +
      "|" +
      rec.rough +
      "|" +
      rec.metal +
      "|" +
      rec.opacity +
      "|" +
      rec.emissive.join(",") +
      "|" +
      rec.emissiveI +
      "|" +
      rec.tex;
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
  function triPrim(mi, A, B, C, uv) {
    return {
      t: "t",
      m: mi,
      p: [A.x, A.y, A.z, B.x, B.y, B.z, C.x, C.y, C.z],
      uv: uv,
      aabb: [
        Math.min(A.x, B.x, C.x) - 0.5,
        Math.min(A.y, B.y, C.y) - 0.5,
        Math.min(A.z, B.z, C.z) - 0.5,
        Math.max(A.x, B.x, C.x) + 0.5,
        Math.max(A.y, B.y, C.y) + 0.5,
        Math.max(A.z, B.z, C.z) + 0.5,
      ],
    };
  }
  visitPhotoObjects(dyn, function (o) {
    if (o.isPointLight || o.isSpotLight) {
      if (!o.userData.win) {
        var lp = o.getWorldPosition(new THREE.Vector3());
        lights.push({
          p: [lp.x, lp.y, lp.z],
          r: o.userData.sourceRadius || 7,
          color: [o.color.r, o.color.g, o.color.b],
          power: photoLampPower(o, photoExposure),
        });
      }
      return;
    }
    if (!o.isMesh) return;
    var m = o.material;
    if (!m || (m.transparent && m.opacity === 0)) return; // invisible ceiling
    var g = o.geometry,
      mi = regMat(m),
      p = g.parameters;
    if (g.type === "BoxGeometry" || g.type === "RoundedBoxGeometry") {
      // Always use bounding box: RoundedBoxGeometry extends BoxGeometry and
      // inherits type="BoxGeometry", but passes (1,1,1) to super so
      // g.parameters are wrong.  computeBoundingBox works for both.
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
    } else if (g.type === "CylinderGeometry") {
      prims.push({
        t: "c",
        m: mi,
        inv: inverseWorld(o),
        r: Math.max(p.radiusTop, p.radiusBottom),
        hh: p.height / 2,
        aabb: aabbOf(o),
      });
    } else if (g.type === "SphereGeometry") {
      prims.push({
        t: "s",
        m: mi,
        inv: inverseWorld(o),
        r: p.radius,
        aabb: aabbOf(o),
      });
    } else if (g.type === "PlaneGeometry") {
      var hw = p.width / 2,
        hh = p.height / 2,
        MW = o.matrixWorld;
      var A = new THREE.Vector3(-hw, -hh, 0).applyMatrix4(MW),
        B = new THREE.Vector3(hw, -hh, 0).applyMatrix4(MW),
        C = new THREE.Vector3(hw, hh, 0).applyMatrix4(MW),
        D = new THREE.Vector3(-hw, hh, 0).applyMatrix4(MW);
      prims.push(triPrim(mi, A, B, C, [0, 0, 1, 0, 1, 1]));
      prims.push(triPrim(mi, A, C, D, [0, 0, 1, 1, 0, 1]));
    } else if (g.isBufferGeometry && g.attributes && g.attributes.position) {
      // Real triangles with their uvs: polyMesh floors/ceilings (indexed) and
      // the walls, which are ExtrudeGeometry and therefore NON-indexed — they
      // used to be dropped entirely, so photo mode rendered a house with no walls.
      var pa = g.attributes.position,
        ua = g.attributes.uv,
        ix = g.index ? g.index.array : null,
        cnt = ix ? ix.length : pa.count,
        MW2 = o.matrixWorld,
        k;
      for (k = 0; k + 2 < cnt; k += 3) {
        var i0 = ix ? ix[k] : k,
          i1 = ix ? ix[k + 1] : k + 1,
          i2 = ix ? ix[k + 2] : k + 2;
        var a = new THREE.Vector3()
          .fromBufferAttribute(pa, i0)
          .applyMatrix4(MW2);
        var b2 = new THREE.Vector3()
          .fromBufferAttribute(pa, i1)
          .applyMatrix4(MW2);
        var c2 = new THREE.Vector3()
          .fromBufferAttribute(pa, i2)
          .applyMatrix4(MW2);
        var uv = ua
          ? [
              ua.getX(i0),
              ua.getY(i0),
              ua.getX(i1),
              ua.getY(i1),
              ua.getX(i2),
              ua.getY(i2),
            ]
          : [0, 0, 0, 0, 0, 0];
        prims.push(triPrim(mi, a, b2, c2, uv));
      }
    }
  });
  return {
    camera: {
      pos: [camera.position.x, camera.position.y, camera.position.z],
      fwd: [fwd.x, fwd.y, fwd.z],
      up: [up.x, up.y, up.z],
      fov: camera.fov,
      // Photo mode uses the live projection ratio by default. Previously its
      // fixed 16:9 canvas changed the framing and made other viewports look
      // stretched or cropped when entering photo mode.
      aspect: camera.aspect,
    },
    sun: {
      dir: [sd.x, sd.y, sd.z],
      color: [sun.color.r, sun.color.g, sun.color.b],
      // Worker multiplies irradiance by SUN_SCALE=3 before diffuse reflection.
      intensity: sun.intensity * photoExposure / (3 * Math.PI),
      angRad: 0.032,
    },
    sky: { ...envPT, zenith: envPT.zenith.map(v => v * photoExposure),
      horizon: envPT.horizon.map(v => v * photoExposure), ground: envPT.ground.map(v => v * photoExposure) },
    exposure: 1, // meter before the worker's firefly clamp
    materials: materials,
    textures: textures,
    prims: prims,
    lights: lights,
  };
}
