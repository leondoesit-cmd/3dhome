// pt-worker.js — progressive Monte-Carlo path tracer (classic Web Worker: no imports, no THREE).
// Consumes the analytic scene from view3d.extractPTScene(); driven by photomode.js.
// pt-scene.js holds the scene packing and the BVH build.
// Units are centimeters; output is linear HDR radiance (main thread tone-maps).
// Also runs under node for testing: renderRows(scene,W,H,y0,y1,seed,spp) is the pure entry point.

if (globalThis.importScripts) globalThis.importScripts("pt-scene.js");

var SUN_SCALE = 3.0,
  SKY_SCALE = 1.35,
  LAMP_SCALE = 70000,
  EMIS_SCALE = 3.0,
  SUN_DISC = 19,
  CLAMP = 24,
  CLAMP_INDIRECT = 6, // one light-carrying bounce; keeps rare caustic paths from leaving specks
  MAX_BOUNCE = 8, // surface bounces; panes of glass are counted separately
  MAX_GLASS = 12,
  EPS = 0.05;

/* ---------------- RNG: xorshift32 ---------------- */
var RS = 1;
function rnd() {
  RS ^= RS << 13;
  RS ^= RS >>> 17;
  RS ^= RS << 5;
  return (RS >>> 0) / 4294967296;
}

/* ---------------- low-discrepancy sampling ----------------
   Owen-scrambled Sobol pairs (after Burley, "Practical Hash-based Owen
   Scrambling", JCGT 2020). Each pixel owns an independent scramble, and each
   sampled quantity (lens position, sun disc, lamp, bounce) its own shuffled
   pair, so the first passes already cover every domain evenly. */
var PIX_SEED = 1,
  PASS_BITS = 0, // bit-reversed pass index
  QX = 0,
  QY = 0;
function hash32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return x ^ (x >>> 16);
}
function revBits(x) {
  x = ((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1);
  x = ((x >>> 2) & 0x33333333) | ((x & 0x33333333) << 2);
  x = ((x >>> 4) & 0x0f0f0f0f) | ((x & 0x0f0f0f0f) << 4);
  x = ((x >>> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8);
  return (x >>> 16) | (x << 16);
}
// Laine-Karras permutation: a nested uniform scramble of a reversed integer.
function lkScramble(x, seed) {
  x = (x + seed) | 0;
  x ^= Math.imul(x, 0x6c50b47c);
  x ^= Math.imul(x, 0xb82f1e52);
  x ^= Math.imul(x, 0xc7afe638);
  x ^= Math.imul(x, 0x8d22f6e6);
  return x;
}
function sobolPair(dim) {
  var seed = hash32(PIX_SEED + Math.imul(dim + 1, 0x9e3779b1));
  var index = revBits(lkScramble(PASS_BITS, seed)); // shuffled sample index
  // dimension 0 is the bit reversal of the index, dimension 1 a Pascal matrix
  var y = 0;
  for (var i = index, v = 1 << 31; i; i >>>= 1, v ^= v >>> 1) if (i & 1) y ^= v;
  QX = (revBits(lkScramble(index, hash32(seed ^ 0x2c1b3c6d))) >>> 0) / 4294967296;
  QY = (revBits(lkScramble(revBits(y), hash32(seed ^ 0x297a2d39))) >>> 0) / 4294967296;
}
/* stratified for the first two hits, where nearly all the visible noise is */
function pair(depth, use) {
  if (depth < 2) sobolPair(1 + depth * 5 + use);
  else {
    QX = rnd();
    QY = rnd();
  }
}

/* ---------------- scene globals (filled by initScene) ---------------- */
var cpx = 0, cpy = 0, cpz = 0, cfx = 0, cfy = 0, cfz = 1, cux = 0, cuy = 1, cuz = 0, crx = 1, cry = 0,
  crz = 0, tanH = 1;
var sunI = 0, sunCr = 1, sunCg = 1, sunCb = 1, sdx = 0, sdy = 1, sdz = 0, sunCosMax = 1, sb1x = 1, sb1y = 0,
  sb1z = 0, sb2x = 0, sb2y = 0, sb2z = 1;
var skyZ = [0.2, 0.4, 0.8], skyGain = 1, skyW = [1, 1, 1],
  backdrop = null, // what the camera sees past a studio model
  skyH = [0.7, 0.8, 0.9], skyG = [0.3, 0.3, 0.3];
var M_COL = null,
  M_ROUGH = null,
  M_METAL = null,
  M_OP = null,
  M_CAMERA_HIDDEN = null,
  M_EMIS = null,
  M_EMISI = null,
  M_TEX = null,
  M_GLOW = [], // a cove's light fades away from its strip: {loop: [x, z, ...], height}
  M_LAMP = null, // emission already carried by a sampled light
  M_CLEAR = null, // lamp parts, which let their own light out
  M_COAT = null,
  M_COATR = null,
  M_DET = null; // normal + roughness map
var TEXS = [],
  DETS = [];
var NW = 0,
  W_D = null; // sky apertures: centre, horizontal half-axis, half height, normal, area
var shiftY = 0;
var LENS_R = 0, LENS_F = 1; // lens opening radius and focus distance, cm
var TRANSPARENT = false, ESCAPED = false; // camera rays that leave the scene show nothing
// First surface of the current sample, for the denoiser: albedo, normal, hit
var GUIDING = false, GUIDE = new Float64Array(7);
var NL = 0, L_P = null, L_R = null, L_C = null, L_POW = null, L_BEAM = null;
var NP = 0, P_TYPE = null, P_MAT = null, P_OFS = null, P_DATA = null, P_AABB = null, P_NRM = null;
/* A node's children sit side by side: A is the left child (right = A + 1), or
   the first entry of PRIM_ORDER when CNT > 0. */
var BVH_BOX = null, BVH_A = null, BVH_CNT = null, PRIM_ORDER = null;

var SRGB = new Float32Array(256);
for (var _si = 0; _si < 256; _si++) SRGB[_si] = Math.pow(_si / 255, 2.2);

/* scratch (module-level to avoid per-ray allocation) */
var S_L = new Float64Array(3),
  S_D = new Float64Array(3),
  S_H = new Float64Array(3);
var VEC = new Float64Array(3),
  TEXC = new Float64Array(3),
  SKYC = new Float64Array(3),
  OUT = new Float64Array(3);
var STK = new Int32Array(256),
  STKT = new Float64Array(256);
var L_W = new Float64Array(0); // running weights, one a lamp or window

/* ---------------- scene flattening ---------------- */
function initScene(sc, packed) {
  var i, j, l;
  var c = sc.camera;
  cpx = c.pos[0];
  cpy = c.pos[1];
  cpz = c.pos[2];
  cfx = c.fwd[0];
  cfy = c.fwd[1];
  cfz = c.fwd[2];
  l = Math.sqrt(cfx * cfx + cfy * cfy + cfz * cfz) || 1;
  cfx /= l;
  cfy /= l;
  cfz /= l;
  cux = c.up[0];
  cuy = c.up[1];
  cuz = c.up[2];
  l = Math.sqrt(cux * cux + cuy * cuy + cuz * cuz) || 1;
  cux /= l;
  cuy /= l;
  cuz /= l;
  crx = cfy * cuz - cfz * cuy;
  cry = cfz * cux - cfx * cuz;
  crz = cfx * cuy - cfy * cux; // right = cross(fwd, up)
  l = Math.sqrt(crx * crx + cry * cry + crz * crz) || 1;
  crx /= l;
  cry /= l;
  crz /= l;
  tanH = Math.tan(((c.fov || 45) * Math.PI) / 360);
  shiftY = c.shiftY || 0; // lens shift, in units of tan(angle)
  LENS_R = c.lensRadius > 0 && c.focus > 0 ? c.lensRadius : 0;
  LENS_F = c.focus || 1;
  TRANSPARENT = !!sc.transparent;
  var su = sc.sun;
  sunI = su ? su.intensity || 0 : 0;
  if (su) {
    sdx = -su.dir[0];
    sdy = -su.dir[1];
    sdz = -su.dir[2]; // toward the sun
    l = Math.sqrt(sdx * sdx + sdy * sdy + sdz * sdz) || 1;
    sdx /= l;
    sdy /= l;
    sdz /= l;
    sunCr = su.color[0];
    sunCg = su.color[1];
    sunCb = su.color[2];
    sunCosMax = Math.cos(su.angRad || 0.005);
    var axx = Math.abs(sdx) > 0.9 ? 0 : 1,
      axy = Math.abs(sdx) > 0.9 ? 1 : 0; // onb around toward-sun dir
    sb1x = axy * sdz;
    sb1y = -axx * sdz;
    sb1z = axx * sdy - axy * sdx;
    l = Math.sqrt(sb1x * sb1x + sb1y * sb1y + sb1z * sb1z) || 1;
    sb1x /= l;
    sb1y /= l;
    sb1z /= l;
    sb2x = sdy * sb1z - sdz * sb1y;
    sb2y = sdz * sb1x - sdx * sb1z;
    sb2z = sdx * sb1y - sdy * sb1x;
  }
  var dark = [0, 0, 0], sky = sc.sky || {};
  skyZ = sky.zenith || dark;
  skyGain = sky.skyGain ?? 1;
  skyW = sky.window || [1, 1, 1];
  backdrop = sky.backdrop || null;
  skyH = sky.horizon || dark;
  skyG = sky.ground || dark;
  var mats = sc.materials || [],
    nm = mats.length;
  M_COL = new Float32Array(nm * 3);
  M_ROUGH = new Float32Array(nm);
  M_METAL = new Float32Array(nm);
  M_OP = new Float32Array(nm);
  M_CAMERA_HIDDEN = new Uint8Array(nm);
  M_EMIS = new Float32Array(nm * 3);
  M_EMISI = new Float32Array(nm);
  M_TEX = new Int32Array(nm);
  M_LAMP = new Uint8Array(nm);
  M_GLOW = mats.map(function (mm) { return mm.glow || null; });
  M_CLEAR = new Uint8Array(nm);
  M_COAT = new Float32Array(nm);
  M_COATR = new Float32Array(nm);
  M_DET = new Int32Array(nm);
  for (i = 0; i < nm; i++) {
    var mm = mats[i];
    M_COL[i * 3] = mm.color[0];
    M_COL[i * 3 + 1] = mm.color[1];
    M_COL[i * 3 + 2] = mm.color[2];
    M_ROUGH[i] = mm.rough;
    M_METAL[i] = mm.metal;
    M_OP[i] = mm.opacity != null ? mm.opacity : 1;
    M_CAMERA_HIDDEN[i] = mm.cameraHidden ? 1 : 0;
    var em = mm.emissive || [0, 0, 0];
    M_EMIS[i * 3] = em[0];
    M_EMIS[i * 3 + 1] = em[1];
    M_EMIS[i * 3 + 2] = em[2];
    M_EMISI[i] = mm.emissiveI || 0;
    M_TEX[i] = mm.tex != null ? mm.tex : -1;
    M_LAMP[i] = mm.lamp ? 1 : 0;
    M_CLEAR[i] = mm.lamp || mm.clear ? 1 : 0;
    M_COAT[i] = mm.coat || 0;
    M_COATR[i] = mm.coatRough || 0;
    M_DET[i] = mm.detail != null ? mm.detail : -1;
  }
  TEXS = sc.textures || [];
  DETS = sc.details || [];
  var ws = sc.portals || [];
  NW = sunI > 0 || Math.max(skyH[0], skyZ[0]) > 0.02 ? ws.length : 0;
  W_D = new Float64Array(NW * 11);
  for (i = 0; i < NW; i++) {
    var pw = ws[i];
    // (nx, nz) points into the room; the horizontal axis is perpendicular
    W_D.set([pw.p[0], pw.p[1], pw.p[2], -pw.n[1], 0, pw.n[0], pw.w / 2, pw.h / 2,
      pw.n[0], pw.n[1], pw.w * pw.h], i * 11);
  }
  var ls = sc.lights || [];
  NL = ls.length;
  L_P = new Float32Array(NL * 3);
  L_R = new Float32Array(NL);
  L_C = new Float32Array(NL * 3);
  L_POW = new Float32Array(NL);
  L_BEAM = new Float32Array(NL * 6);
  for (i = 0; i < NL; i++) {
    var lt = ls[i];
    L_P[i * 3] = lt.p[0];
    L_P[i * 3 + 1] = lt.p[1];
    L_P[i * 3 + 2] = lt.p[2];
    L_R[i] = lt.r;
    L_C[i * 3] = lt.color[0];
    L_C[i * 3 + 1] = lt.color[1];
    L_C[i * 3 + 2] = lt.color[2];
    L_POW[i] = lt.power;
    if (lt.direction && lt.cone) {
      var outer = lt.cone[0], inner = lt.cone[1];
      L_BEAM.set([...lt.direction, outer, inner, 4 / (2 - outer - inner)], i * 6);
    }
  }
  L_W = new Float64Array(Math.max(NL, NW));
  startLearning();
  if (packed) return loadPacked(packed);
  loadPacked(globalThis.packGeometry(sc.prims || []));
}

/* One worker compiles the scene; the rest receive its typed arrays. */
function packScene() {
  return { NP, P_TYPE, P_MAT, P_OFS, P_DATA, P_NRM, P_AABB, BVH_BOX, BVH_A, BVH_CNT, PRIM_ORDER };
}
function loadPacked(k) {
  NP = k.NP;
  P_TYPE = k.P_TYPE;
  P_MAT = k.P_MAT;
  P_OFS = k.P_OFS;
  P_DATA = k.P_DATA;
  P_NRM = k.P_NRM;
  P_AABB = k.P_AABB;
  BVH_BOX = k.BVH_BOX;
  BVH_A = k.BVH_A;
  BVH_CNT = k.BVH_CNT;
  PRIM_ORDER = k.PRIM_ORDER;
}

/* ---------------- intersectors (update the global hit record if closer) ---------------- */
var hT = 0,
  hNx = 0,
  hNy = 1,
  hNz = 0,
  hU = 0,
  hV = 0,
  hMat = -1,
  hSm = -1, // corner normals of a smooth triangle, and where on it the ray hit
  hB1 = 0,
  hB2 = 0,
  hTri = -1; // P_DATA offset of a triangle hit, for its uv frame
// Geometric normal: decides sides and offsets. (hNx…) is the shading normal.
var gNx = 0, gNy = 1, gNz = 0;

function setHitNormal(wx, wy, wz, dx, dy, dz) {
  const sign = wx * dx + wy * dy + wz * dz > 0 ? -1 : 1;
  const scale = sign / Math.sqrt(wx * wx + wy * wy + wz * wz);
  hNx = wx * scale;
  hNy = wy * scale;
  hNz = wz * scale;
}

function isectBox(ox, oy, oz, dx, dy, dz, pi) {
  var o = P_OFS[pi],
    D = P_DATA;
  S_L[0] = D[o] * ox + D[o + 1] * oy + D[o + 2] * oz + D[o + 3];
  S_L[1] = D[o + 4] * ox + D[o + 5] * oy + D[o + 6] * oz + D[o + 7];
  S_L[2] = D[o + 8] * ox + D[o + 9] * oy + D[o + 10] * oz + D[o + 11];
  S_D[0] = D[o] * dx + D[o + 1] * dy + D[o + 2] * dz;
  S_D[1] = D[o + 4] * dx + D[o + 5] * dy + D[o + 6] * dz;
  S_D[2] = D[o + 8] * dx + D[o + 9] * dy + D[o + 10] * dz;
  S_H[0] = D[o + 12];
  S_H[1] = D[o + 13];
  S_H[2] = D[o + 14];
  var tEn = -1e30, tEx = 1e30, eA = 0, eS = 1, xA = 0, xS = 1, i;
  for (i = 0; i < 3; i++) {
    var lv = S_L[i], dv = S_D[i], hv = S_H[i];
    if (dv < 1e-9 && dv > -1e-9) {
      if (lv < -hv || lv > hv) return;
      continue;
    }
    var inv = 1 / dv, ta = (-hv - lv) * inv, tb = (hv - lv) * inv, s = -1;
    if (ta > tb) {
      var tm = ta;
      ta = tb;
      tb = tm;
      s = 1;
    }
    if (ta > tEn) {
      tEn = ta;
      eA = i;
      eS = s;
    }
    if (tb < tEx) {
      tEx = tb;
      xA = i;
      xS = -s;
    }
    if (tEn > tEx) return;
  }
  var t, ax, sg;
  if (tEn > EPS && tEn < hT) {
    t = tEn;
    ax = eA;
    sg = eS;
  } else if (tEx > EPS && tEx < hT) {
    t = tEx;
    ax = xA;
    sg = xS;
  } else return;
  hT = t;
  hSm = hTri = -1;
  hMat = P_MAT[pi];
  var r = o + ax * 4; // worldN = sg * row ax of the 3x3 (transpose rule)
  var wx = D[r] * sg, wy = D[r + 1] * sg, wz = D[r + 2] * sg;
  setHitNormal(wx, wy, wz, dx, dy, dz);
  var a1 = (ax + 1) % 3,
    a2 = (ax + 2) % 3; // fallback planar uv on the face (rarely textured)
  hU = (S_L[a1] + t * S_D[a1]) / 100;
  hV = (S_L[a2] + t * S_D[a2]) / 100;
}

function isectCyl(ox, oy, oz, dx, dy, dz, pi) {
  var o = P_OFS[pi],
    D = P_DATA;
  var lx = D[o] * ox + D[o + 1] * oy + D[o + 2] * oz + D[o + 3];
  var ly = D[o + 4] * ox + D[o + 5] * oy + D[o + 6] * oz + D[o + 7];
  var lz = D[o + 8] * ox + D[o + 9] * oy + D[o + 10] * oz + D[o + 11];
  var ldx = D[o] * dx + D[o + 1] * dy + D[o + 2] * dz;
  var ldy = D[o + 4] * dx + D[o + 5] * dy + D[o + 6] * dz;
  var ldz = D[o + 8] * dx + D[o + 9] * dy + D[o + 10] * dz;
  var r = D[o + 12],
    hh = D[o + 13];
  var best = hT, nlx = 0, nly = 0, nlz = 0, found = false, yy;
  var a = ldx * ldx + ldz * ldz;
  if (a > 1e-12) {
    var b = 2 * (lx * ldx + lz * ldz),
      cc = lx * lx + lz * lz - r * r,
      disc = b * b - 4 * a * cc;
    if (disc > 0) {
      var sq = Math.sqrt(disc),
        t1 = (-b - sq) / (2 * a),
        t2 = (-b + sq) / (2 * a);
      if (t1 > EPS && t1 < best) {
        yy = ly + t1 * ldy;
        if (yy >= -hh && yy <= hh) {
          best = t1;
          nlx = (lx + t1 * ldx) / r;
          nly = 0;
          nlz = (lz + t1 * ldz) / r;
          found = true;
        }
      }
      if (!found && t2 > EPS && t2 < best) {
        yy = ly + t2 * ldy;
        if (yy >= -hh && yy <= hh) {
          best = t2;
          nlx = (lx + t2 * ldx) / r;
          nly = 0;
          nlz = (lz + t2 * ldz) / r;
          found = true;
        }
      }
    }
  }
  if (ldy > 1e-12 || ldy < -1e-12) {
    for (var k = 0; k < 2; k++) {
      var s = k ? -1 : 1,
        tc = (s * hh - ly) / ldy;
      if (tc > EPS && tc < best) {
        var px2 = lx + tc * ldx,
          pz2 = lz + tc * ldz;
        if (px2 * px2 + pz2 * pz2 <= r * r) {
          best = tc;
          nlx = 0;
          nly = s;
          nlz = 0;
          found = true;
        }
      }
    }
  }
  if (!found) return;
  hT = best;
  hSm = hTri = -1;
  hMat = P_MAT[pi];
  var wx = D[o] * nlx + D[o + 4] * nly + D[o + 8] * nlz;
  var wy = D[o + 1] * nlx + D[o + 5] * nly + D[o + 9] * nlz;
  var wz = D[o + 2] * nlx + D[o + 6] * nly + D[o + 10] * nlz;
  setHitNormal(wx, wy, wz, dx, dy, dz);
  hU = Math.atan2(nlz, nlx) * 0.15915494309 + 0.5;
  hV = (ly + best * ldy + hh) / (2 * hh || 1);
}

function isectSph(ox, oy, oz, dx, dy, dz, pi) {
  var o = P_OFS[pi],
    D = P_DATA;
  var mx = D[o] * ox + D[o + 1] * oy + D[o + 2] * oz + D[o + 3];
  var my = D[o + 4] * ox + D[o + 5] * oy + D[o + 6] * oz + D[o + 7];
  var mz = D[o + 8] * ox + D[o + 9] * oy + D[o + 10] * oz + D[o + 11];
  var vx = D[o] * dx + D[o + 1] * dy + D[o + 2] * dz;
  var vy = D[o + 4] * dx + D[o + 5] * dy + D[o + 6] * dz;
  var vz = D[o + 8] * dx + D[o + 9] * dy + D[o + 10] * dz;
  var r = D[o + 12], a = vx * vx + vy * vy + vz * vz;
  if (!(a > 0 && r > 0)) return;
  var b = mx * vx + my * vy + mz * vz,
    c = mx * mx + my * my + mz * mz - r * r;
  var disc = b * b - a * c;
  if (disc < 0) return;
  var sq = Math.sqrt(disc),
    t = (-b - sq) / a;
  if (t <= EPS) t = (-b + sq) / a;
  if (t <= EPS || t >= hT) return;
  hT = t;
  hSm = hTri = -1;
  hMat = P_MAT[pi];
  var nx = (mx + vx * t) / r, ny = (my + vy * t) / r, nz = (mz + vz * t) / r;
  setHitNormal(D[o] * nx + D[o + 4] * ny + D[o + 8] * nz,
    D[o + 1] * nx + D[o + 5] * ny + D[o + 9] * nz,
    D[o + 2] * nx + D[o + 6] * ny + D[o + 10] * nz, dx, dy, dz);
  hU = Math.atan2(nz, nx) * 0.15915494309 + 0.5;
  hV = ny * 0.5 + 0.5;
}

function isectTri(ox, oy, oz, dx, dy, dz, pi) {
  var o = P_OFS[pi],
    D = P_DATA;
  var e1x = D[o + 3], e1y = D[o + 4], e1z = D[o + 5], e2x = D[o + 6], e2y = D[o + 7], e2z = D[o + 8];
  var pvx = dy * e2z - dz * e2y, pvy = dz * e2x - dx * e2z, pvz = dx * e2y - dy * e2x;
  var det = e1x * pvx + e1y * pvy + e1z * pvz;
  if (det < 1e-12 && det > -1e-12) return; // double-sided: no backface cull
  var inv = 1 / det;
  var tvx = ox - D[o], tvy = oy - D[o + 1], tvz = oz - D[o + 2];
  var u = (tvx * pvx + tvy * pvy + tvz * pvz) * inv;
  if (u < 0 || u > 1) return;
  var qvx = tvy * e1z - tvz * e1y, qvy = tvz * e1x - tvx * e1z, qvz = tvx * e1y - tvy * e1x;
  var v = (dx * qvx + dy * qvy + dz * qvz) * inv;
  if (v < 0 || u + v > 1) return;
  var t = (e2x * qvx + e2y * qvy + e2z * qvz) * inv;
  if (t <= EPS || t >= hT) return;
  hT = t;
  hSm = hTri = -1;
  hMat = P_MAT[pi];
  var nx = D[o + 9], ny = D[o + 10], nz = D[o + 11];
  if (nx * dx + ny * dy + nz * dz > 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  } // face the incoming ray
  hNx = nx;
  hNy = ny;
  hNz = nz;
  hTri = o;
  hSm = D[o + 18];
  hB1 = u;
  hB2 = v;
  var w = 1 - u - v;
  hU = D[o + 12] * w + D[o + 14] * u + D[o + 16] * v;
  hV = D[o + 13] * w + D[o + 15] * u + D[o + 17] * v;
}

/* Bend the hit normal: corner normals first, then the material's normal map.
   Returns the mapped roughness, or -1 when the material has no map. */
function shadeNormal(dx, dy, dz, mapped) {
  gNx = hNx;
  gNy = hNy;
  gNz = hNz;
  var nx = hNx, ny = hNy, nz = hNz, l;
  if (hSm >= 0) {
    var N = P_NRM, a = hSm, w = 1 - hB1 - hB2;
    nx = N[a] * w + N[a + 3] * hB1 + N[a + 6] * hB2;
    ny = N[a + 1] * w + N[a + 4] * hB1 + N[a + 7] * hB2;
    nz = N[a + 2] * w + N[a + 5] * hB1 + N[a + 8] * hB2;
    l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l > 1e-6) {
      if (nx * gNx + ny * gNy + nz * gNz < 0) l = -l;
      nx /= l;
      ny /= l;
      nz /= l;
    } else {
      nx = gNx;
      ny = gNy;
      nz = gNz;
    }
  }
  var rough = -1, det = mapped ? M_DET[hMat] : -1;
  if (det >= 0 && hTri >= 0) {
    var D = P_DATA, o = hTri;
    var u1 = D[o + 14] - D[o + 12], v1 = D[o + 15] - D[o + 13],
      u2 = D[o + 16] - D[o + 12], v2 = D[o + 17] - D[o + 13], flip = u1 * v2 - u2 * v1 < 0 ? -1 : 1;
    detailSample(det, hU, hV);
    rough = TEXC[2];
    var tx = (D[o + 3] * v2 - D[o + 6] * v1) * flip, ty = (D[o + 4] * v2 - D[o + 7] * v1) * flip,
      tz = (D[o + 5] * v2 - D[o + 8] * v1) * flip, d = tx * nx + ty * ny + tz * nz;
    tx -= d * nx;
    ty -= d * ny;
    tz -= d * nz;
    l = Math.sqrt(tx * tx + ty * ty + tz * tz);
    if (l > 1e-9) {
      tx /= l;
      ty /= l;
      tz /= l;
      var bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
      // keep the uv frame's handedness: v grows along the bitangent
      if (bx * (D[o + 6] * u1 - D[o + 3] * u2) + by * (D[o + 7] * u1 - D[o + 4] * u2) +
          bz * (D[o + 8] * u1 - D[o + 5] * u2) < 0 !== flip < 0) {
        bx = -bx;
        by = -by;
        bz = -bz;
      }
      var mx = TEXC[0], my = TEXC[1], mz = Math.sqrt(Math.max(0.05, 1 - mx * mx - my * my));
      nx = nx * mz + tx * mx + bx * my;
      ny = ny * mz + ty * mx + by * my;
      nz = nz * mz + tz * mx + bz * my;
      l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx /= l;
      ny /= l;
      nz /= l;
    }
  }
  // A bent normal must still face the viewer
  var facing = nx * dx + ny * dy + nz * dz;
  if (facing > -0.01) {
    var push = facing + 0.01;
    nx -= push * dx;
    ny -= push * dy;
    nz -= push * dz;
    l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    nx /= l;
    ny /= l;
    nz /= l;
  }
  hNx = nx;
  hNy = ny;
  hNz = nz;
  return rough;
}

/* ---------------- BVH traversal ---------------- */
// Light left after an any-hit walk, a channel each: tinted panes tint it
var LEFT = new Float64Array(3);
/* What one crossing of a pane lets through, from both kinds of ray: the
   Fresnel share is mirrored, the tint and a little dirt take theirs. */
function paneLight(m, reflected, out) {
  var op = M_OP[m], k = (1 - reflected) * (1 - op * 0.25), c = m * 3;
  out[0] *= (1 + (M_COL[c] - 1) * op) * k;
  out[1] *= (1 + (M_COL[c + 1] - 1) * op) * k;
  out[2] *= (1 + (M_COL[c + 2] - 1) * op) * k;
}
function paneFresnel(dx, dy, dz) {
  var cosI = Math.abs(dx * hNx + dy * hNy + dz * hNz);
  return cosI < 1 ? 0.06 + 0.94 * Math.pow(1 - cosI, 5) : 0.06;
}
function trace(ox, oy, oz, dx, dy, dz, tmax, cameraRay, shadow) {
  hT = tmax;
  hMat = -1;
  LEFT[0] = LEFT[1] = LEFT[2] = 1;
  if (!NP) return false;
  var ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  var B = BVH_BOX, sp = 0, n = 0, near = nodeEntry(B, 0, ox, oy, oz, ix, iy, iz, tmax);
  if (near === Infinity) return false;
  for (;;) {
    var cnt = BVH_CNT[n];
    if (cnt > 0) {
      var st = BVH_A[n];
      for (var k = 0; k < cnt; k++) {
        var p = PRIM_ORDER[st + k];
        if (cameraRay && M_CAMERA_HIDDEN[P_MAT[p]]) continue;
        if (shadow && M_CLEAR[P_MAT[p]]) continue;
        if (!shadow) {
          isect(ox, oy, oz, dx, dy, dz, p);
          continue;
        }
        // The first opaque surface settles a shadow ray; panes only dim it.
        // A solid pane is crossed twice, on the way in and on the way out.
        for (var side = 0, at = 0; side < 2; side++) {
          hT = tmax - at;
          hMat = -1;
          isect(ox + dx * at, oy + dy * at, oz + dz * at, dx, dy, dz, p);
          if (hMat < 0) break;
          if (M_OP[hMat] >= 1) LEFT[0] = LEFT[1] = LEFT[2] = 0;
          else paneLight(hMat, paneFresnel(dx, dy, dz), LEFT);
          if (LEFT[0] < 0.05 && LEFT[1] < 0.05 && LEFT[2] < 0.05) {
            LEFT[0] = LEFT[1] = LEFT[2] = 0;
            return true;
          }
          if (P_TYPE[p] === 3) break;
          at += hT + EPS;
        }
        hT = tmax;
      }
    } else {
      var l = BVH_A[n], r = l + 1, tl = nodeEntry(B, l * 6, ox, oy, oz, ix, iy, iz, hT),
        tr = nodeEntry(B, r * 6, ox, oy, oz, ix, iy, iz, hT);
      if (tl > tr) {
        var ti = tl;
        tl = tr;
        tr = ti;
        ti = l;
        l = r;
        r = ti;
      }
      if (tl !== Infinity) {
        if (tr !== Infinity) {
          STK[sp] = r;
          STKT[sp++] = tr;
        }
        n = l;
        continue;
      }
    }
    // the nearest waiting node that still starts before the closest hit
    do {
      if (!sp) return hMat >= 0;
      n = STK[--sp];
    } while (STKT[sp] > hT);
  }
}
function isect(ox, oy, oz, dx, dy, dz, p) {
  var tp = P_TYPE[p];
  if (tp === 3) isectTri(ox, oy, oz, dx, dy, dz, p);
  else if (tp === 0) isectBox(ox, oy, oz, dx, dy, dz, p);
  else if (tp === 1) isectCyl(ox, oy, oz, dx, dy, dz, p);
  else isectSph(ox, oy, oz, dx, dy, dz, p);
}
/* where the ray enters a node's box, or Infinity when it misses */
function nodeEntry(B, b, ox, oy, oz, ix, iy, iz, tmax) {
  var ta = (B[b] - ox) * ix, tb = (B[b + 3] - ox) * ix;
  var t0 = ta < tb ? ta : tb, t1 = ta < tb ? tb : ta;
  ta = (B[b + 1] - oy) * iy;
  tb = (B[b + 4] - oy) * iy;
  if (ta > tb) {
    if (tb > t0) t0 = tb;
    if (ta < t1) t1 = ta;
  } else {
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
  }
  ta = (B[b + 2] - oz) * iz;
  tb = (B[b + 5] - oz) * iz;
  if (ta > tb) {
    if (tb > t0) t0 = tb;
    if (ta < t1) t1 = ta;
  } else {
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
  }
  return t0 <= t1 && t1 >= EPS && t0 <= tmax ? t0 : Infinity;
}

/* shadow ray: 0 behind anything opaque, dimmed by (1 - opacity) per pane */
function shadowTrace(ox, oy, oz, dx, dy, dz, maxDist) {
  trace(ox, oy, oz, dx, dy, dz, maxDist, false, true);
  return Math.max(LEFT[0], LEFT[1], LEFT[2]);
}

/* ---------------- environment ---------------- */
// The falloff of coveFalloff() in room_ceiling.js, at a point of the lit ceiling.
function coveGlow(glow, x, z) {
  var loop = glow.loop, best = Infinity;
  for (var i = 0; i < loop.length; i += 2) {
    var j = (i + 2) % loop.length, dx = loop[j] - loop[i], dz = loop[j + 1] - loop[i + 1];
    var t = Math.max(0, Math.min(1, ((x - loop[i]) * dx + (z - loop[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
    var ex = x - loop[i] - t * dx, ez = z - loop[i + 1] - t * dz;
    best = Math.min(best, ex * ex + ez * ez);
  }
  return 1 / (1 + best / (glow.height * glow.height));
}
function skyRad(dx, dy, dz, withDisc, out, gain = 1) {
  var t, r, g, b;
  if (dy >= 0) {
    t = Math.pow(dy, 0.45);
  } else {
    t = -dy * 3;
    if (t > 1) t = 1;
  }
  var to = dy >= 0 ? skyZ : skyG;
  r = skyH[0] + (to[0] - skyH[0]) * t;
  g = skyH[1] + (to[1] - skyH[1]) * t;
  b = skyH[2] + (to[2] - skyH[2]) * t;
  r *= SKY_SCALE * gain;
  g *= SKY_SCALE * gain;
  b *= SKY_SCALE * gain;
  if (sunI > 0) {
    var ct = dx * sdx + dy * sdy + dz * sdz;
    if (withDisc && ct > sunCosMax) {
      r += sunCr * sunI * SUN_DISC;
      g += sunCg * sunI * SUN_DISC;
      b += sunCb * sunI * SUN_DISC;
    }
    if (ct > 0) {
      var gl = 0.16 * sunI * Math.pow(ct, 320);
      r += sunCr * gl;
      g += sunCg * gl;
      b += sunCb * gl;
    }
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
}

/* ---------------- texture sampling (bilinear, wrap, sRGB decode) ---------------- */
function texSample(ti, u, v, out) {
  var t = TEXS[ti], w = t.w, h = t.h, d = t.data;
  var fu = u * t.rx;
  fu -= Math.floor(fu);
  var fv = (t.flip ? 1 - v : v) * t.ry; // three stores canvas images top row first
  fv -= Math.floor(fv);
  var x = fu * w - 0.5,
    y = fv * h - 0.5;
  var x0 = Math.floor(x),
    y0 = Math.floor(y),
    fx = x - x0,
    fy = y - y0;
  var x1 = x0 + 1,
    y1 = y0 + 1;
  x0 = ((x0 % w) + w) % w;
  x1 = ((x1 % w) + w) % w;
  y0 = ((y0 % h) + h) % h;
  y1 = ((y1 % h) + h) % h;
  var i00 = (y0 * w + x0) * 4,
    i10 = (y0 * w + x1) * 4,
    i01 = (y1 * w + x0) * 4,
    i11 = (y1 * w + x1) * 4;
  var w00 = (1 - fx) * (1 - fy),
    w10 = fx * (1 - fy),
    w01 = (1 - fx) * fy,
    w11 = fx * fy;
  out[0] =
    SRGB[d[i00]] * w00 +
    SRGB[d[i10]] * w10 +
    SRGB[d[i01]] * w01 +
    SRGB[d[i11]] * w11;
  out[1] =
    SRGB[d[i00 + 1]] * w00 +
    SRGB[d[i10 + 1]] * w10 +
    SRGB[d[i01 + 1]] * w01 +
    SRGB[d[i11 + 1]] * w11;
  out[2] =
    SRGB[d[i00 + 2]] * w00 +
    SRGB[d[i10 + 2]] * w10 +
    SRGB[d[i01 + 2]] * w01 +
    SRGB[d[i11 + 2]] * w11;
}

/* packed detail map: tangent-space normal xy, roughness (bilinear, linear data) */
function detailSample(ti, u, v) {
  var t = DETS[ti], w = t.w, h = t.h, d = t.data;
  var fu = u * t.rx, fv = v * t.ry;
  var x = (fu - Math.floor(fu)) * w, y = (fv - Math.floor(fv)) * h;
  var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  var x1 = (x0 + 1) % w, y1 = (y0 + 1) % h;
  x0 %= w;
  y0 %= h;
  var a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, e = (y1 * w + x1) * 4;
  for (var k = 0; k < 3; k++)
    TEXC[k] = ((d[a + k] * (1 - fx) + d[b + k] * fx) * (1 - fy) + (d[c + k] * (1 - fx) + d[e + k] * fx) * fy) / 255;
  TEXC[0] = TEXC[0] * 2 - 1;
  TEXC[1] = TEXC[1] * 2 - 1;
}

/* ---------------- sky apertures ----------------
   A room gets its daylight through a few small openings, which a bounce finds
   only by luck. Every hit therefore sends one ray at a window, picked by how
   large it looks from there, and a diffuse bounce that slips out through a
   window counts nothing more. */
function sampleWindows(px, py, pz, nx, ny, nz, tr, tg, tb, wr, wg, wb, depth) {
  var D = W_D, sum = 0, i, k, n = NW;
  for (k = 0, i = 0; k < n; k++, i += 11) {
    var x = D[i] - px, y = D[i + 1] - py, z = D[i + 2] - pz, d2 = x * x + y * y + z * z;
    // from inside, and with some part of the pane above the surface's horizon
    var behind = -(x * D[i + 8] + z * D[i + 9]), up = nx * x + ny * y + nz * z + D[i + 6] + D[i + 7];
    if (behind > 0 && up > 0) sum += (D[i + 10] * (behind + 20) * learned(NL + k)) / (Math.sqrt(d2) * (d2 + D[i + 10]));
    L_W[k] = sum;
  }
  if (!(sum > 0)) return;
  var u = rnd() * sum;
  k = 0;
  while (k < n - 1 && L_W[k] <= u) k++;
  var pdf = (L_W[k] - (k ? L_W[k - 1] : 0)) / sum;
  if (!(pdf > 0)) return;
  i = k * 11;
  pair(depth, 4);
  var a = (2 * QX - 1) * D[i + 6], b = (2 * QY - 1) * D[i + 7];
  x = D[i] + D[i + 3] * a - px;
  y = D[i + 1] + b - py;
  z = D[i + 2] + D[i + 5] * a - pz;
  var d = Math.sqrt(x * x + y * y + z * z) || 1;
  x /= d;
  y /= d;
  z /= d;
  var ndl = nx * x + ny * y + nz * z, facing = -(x * D[i + 8] + z * D[i + 9]);
  if (ndl <= 0 || facing <= 0 || gNx * x + gNy * y + gNz * z <= 0) return;
  var sh = shadowTrace(px, py, pz, x, y, z, 1e30);
  learn(NL + k, sh);
  if (!(sh > 0)) return;
  skyRad(x, y, z, false, SKYC, 1);
  var E = (ndl * facing * D[i + 10]) / (Math.max(d * d, 100) * pdf), sp = highlight(nx, ny, nz, x, y, z, ndl);
  addLight(tr * (wr + sp * BF[0]) * E * LEFT[0] * SKYC[0] * skyW[0], tg * (wg + sp * BF[1]) * E * LEFT[1] * SKYC[1] * skyW[1],
    tb * (wb + sp * BF[2]) * E * LEFT[2] * SKYC[2] * skyW[2], depth === 0);
}

/* What the shadow rays have found so far: how often each light reached each
   60 cm cell. Lamps behind a wall fade from the draw but never leave it, so
   the estimate itself stays correct while its noise drops. CLAMP_INDIRECT cuts
   samples after they are weighted, though: where it bites, what was learned
   shifts the mean a little too. */
var SEEN = null, seenCell = 0;
function startLearning() {
  SEEN = new Float32Array(2048 * (NL + NW)).fill(1);
}
function learnAt(px, py, pz) {
  seenCell = ((Math.imul(Math.floor(px / 60), 73856093) ^ Math.imul(Math.floor(py / 60), 19349663) ^
    Math.imul(Math.floor(pz / 60), 83492791)) & 2047) * (NL + NW);
}
function learned(light) {
  return 0.04 + SEEN[seenCell + light];
}
function learn(light, open) {
  SEEN[seenCell + light] += ((open > 0 ? 1 : 0) - SEEN[seenCell + light]) * 0.06;
}

/* Does an escaping ray cross one of the apertures from the inside out?
   0: no. 1: yes. 2: yes, and sampleWindows() at (px, py, pz) could have picked
   that very direction. A sill or reveal beyond the plane never samples its
   window, so its bounces must bring the light instead. */
function leavesRoom(px, py, pz, dx, dy, dz) {
  var found = 0;
  for (var i = 0, D = W_D; i < NW * 11; i += 11) {
    var facing = dx * D[i + 8] + dz * D[i + 9];
    if (facing > -1e-4) continue;
    var rx = D[i] - px, ry = D[i + 1] - py, rz = D[i + 2] - pz;
    var t = (rx * D[i + 8] + rz * D[i + 9]) / facing;
    // the plane sits just inside the room, so a ray from the pane starts behind it
    if (t < -40) continue;
    var overY = Math.abs(dy * t - ry) - D[i + 7], overX = Math.abs((dx * t - rx) * D[i + 3] + (dz * t - rz) * D[i + 5]) - D[i + 6];
    if (overY > 8 || overX > 8) continue;
    if (t > 0 && overY <= 0 && overX <= 0) return 2;
    found = 1;
  }
  return found;
}

/* ---------------- samplers ---------------- */
function randUnitVec(out) {
  var z = 2 * QX - 1, ph = QY * 6.283185307179586, s = Math.sqrt(1 - z * z > 0 ? 1 - z * z : 0);
  out[0] = Math.cos(ph) * s;
  out[1] = Math.sin(ph) * s;
  out[2] = z;
}
function sampleSunCone(out) {
  var ca = 1 - QX * (1 - sunCosMax),
    sa = Math.sqrt(1 - ca * ca > 0 ? 1 - ca * ca : 0);
  var ph = QY * 6.283185307179586, cp = Math.cos(ph) * sa, sp = Math.sin(ph) * sa;
  out[0] = sdx * ca + sb1x * cp + sb2x * sp;
  out[1] = sdy * ca + sb1y * cp + sb2y * sp;
  out[2] = sdz * ca + sb1z * cp + sb2z * sp;
}
function cosineHemi(nx, ny, nz, out) {
  var ax = Math.abs(nx) > 0.9 ? 0 : 1,
    ay = Math.abs(nx) > 0.9 ? 1 : 0;
  var t1x = ay * nz, t1y = -ax * nz, t1z = ax * ny - ay * nx;
  var l = Math.sqrt(t1x * t1x + t1y * t1y + t1z * t1z) || 1;
  t1x /= l;
  t1y /= l;
  t1z /= l;
  var t2x = ny * t1z - nz * t1y, t2y = nz * t1x - nx * t1z, t2z = nx * t1y - ny * t1x;
  var ph = QX * 6.283185307179586, r2 = QY, sr = Math.sqrt(r2), cz = Math.sqrt(1 - r2 > 0 ? 1 - r2 : 0);
  var xx = Math.cos(ph) * sr,
    yy = Math.sin(ph) * sr;
  out[0] = t1x * xx + t2x * yy + nx * cz;
  out[1] = t1y * xx + t2y * yy + ny * cz;
  out[2] = t1z * xx + t2z * yy + nz * cz;
}

/* ---------------- path integrator (one sample; writes clamped radiance to out) ---------------- */
var PR = 0,
  PG = 0,
  PB = 0; // the running sample
/* Add light to the sample. Past the first surface the contribution is capped
   as a whole, so a capped colour keeps its hue. */
function addLight(r, g, b, direct) {
  if (!direct) {
    var m = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (m > CLAMP_INDIRECT) {
      m = CLAMP_INDIRECT / m;
      r *= m;
      g *= m;
      b *= m;
    }
  }
  PR += r;
  PG += g;
  PB += b;
}

/* Surface being lit: view vector, GGX roughness and Fresnel reflectance. A glossy
   bounce finds a 3 cm bulb only by luck, and then with thousands of times the
   average radiance, so from roughness 0.25 up the highlight of a sampled
   light is evaluated here and the bounce leaves the lamp out. */
var BV = new Float64Array(3),
  BA = -1, // alpha squared, or -1 when the surface is too smooth for this
  BF = new Float64Array(3);
function highlight(nx, ny, nz, lx, ly, lz, ndl) {
  if (BA < 0) return 0;
  var hx = lx + BV[0], hy = ly + BV[1], hz = lz + BV[2];
  var hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
  if (hl < 1e-6) return 0;
  var ndh = (nx * hx + ny * hy + nz * hz) / hl, ndv = nx * BV[0] + ny * BV[1] + nz * BV[2];
  if (ndh <= 0 || ndv <= 0) return 0;
  var q = ndh * ndh * (BA - 1) + 1;
  var vis = 0.5 / (ndl * Math.sqrt(ndv * ndv * (1 - BA) + BA) + ndv * Math.sqrt(ndl * ndl * (1 - BA) + BA));
  return (BA / (Math.PI * q * q)) * vis;
}

/* Mirror a ray (d) in a microfacet drawn from the GGX normals its origin can
   see (Heitz, "Sampling the GGX Distribution of Visible Normals", JCGT 2018):
   the same lobe highlight() evaluates. Writes the new direction to `out` and
   returns the weight left beside the Fresnel term, 0 for one sent under. */
function glossyBounce(nx, ny, nz, dx, dy, dz, alpha, out) {
  var s = nz >= 0 ? 1 : -1, a = -1 / (s + nz), b = nx * ny * a;
  var tx = 1 + s * nx * nx * a, ty = s * b, tz = -s * nx, bx = b, by = s + ny * ny * a, bz = -ny;
  var vx = -(dx * tx + dy * ty + dz * tz), vy = -(dx * bx + dy * by + dz * bz), vz = Math.max(1e-4, -(dx * nx + dy * ny + dz * nz));
  var hx = alpha * vx, hy = alpha * vy, hl = Math.sqrt(hx * hx + hy * hy + vz * vz), hz = vz / hl;
  hx /= hl;
  hy /= hl;
  var flat = Math.sqrt(hx * hx + hy * hy), ux = flat > 1e-9 ? -hy / flat : 1, uy = flat > 1e-9 ? hx / flat : 0;
  var r = Math.sqrt(QX), turn = 2 * Math.PI * QY, p = r * Math.cos(turn), q = r * Math.sin(turn), half = 0.5 * (1 + hz);
  q = (1 - half) * Math.sqrt(Math.max(0, 1 - p * p)) + half * q;
  var up = Math.sqrt(Math.max(0, 1 - p * p - q * q));
  // second axis: h x u, u having no height of its own
  var mx = alpha * (p * ux - q * hz * uy + up * hx), my = alpha * (p * uy + q * hz * ux + up * hy),
    mz = Math.max(0, q * (hx * uy - hy * ux) + up * hz);
  var ml = Math.sqrt(mx * mx + my * my + mz * mz) || 1, vm = 2 * (vx * mx + vy * my + vz * mz) / (ml * ml);
  var lx = vm * mx - vx, ly = vm * my - vy, lz = vm * mz - vz;
  if (!(lz > 0)) return 0;
  out[0] = lx * tx + ly * bx + lz * nx;
  out[1] = lx * ty + ly * by + lz * ny;
  out[2] = lx * tz + ly * bz + lz * nz;
  var a2 = alpha * alpha, sv = Math.sqrt(a2 + (1 - a2) * vz * vz) / vz, sl = Math.sqrt(a2 + (1 - a2) * lz * lz) / lz;
  return (1 + sv) / (sv + sl); // height-correlated Smith shadowing, given the view
}

/* Next-event estimation for the lamps: pick by what each could contribute
   here (power, distance, facing, beam), so lamps in other rooms and lamps
   behind the surface stop taking shadow rays. */
function sampleLamps(px, py, pz, nx, ny, nz, tr, tg, tb, wr, wg, wb, depth) {
  var i, sum = 0, n = NL;
  for (i = 0; i < n; i++) {
    var x = L_P[i * 3] - px, y = L_P[i * 3 + 1] - py, z = L_P[i * 3 + 2] - pz;
    var d2 = x * x + y * y + z * z, d = Math.sqrt(d2) || 1;
    // the sphere's upper edge may show when its centre does not
    var face = (nx * x + ny * y + nz * z + L_R[i]) / d;
    var w = face <= 0 ? 0 : (L_POW[i] * (face < 1 ? face : 1) *
      (lampBeamWeight(i, -x / d, -y / d, -z / d) + 0.05)) / (d2 < 225 ? 225 : d2);
    if (w > 0) sum += w * learned(i);
    L_W[i] = sum;
  }
  if (!(sum > 0)) return;
  var picks = depth === 0 ? 2 : 1;
  for (var k = 0; k < picks; k++) {
    var u = rnd() * sum;
    i = 0;
    while (i < n - 1 && L_W[i] <= u) i++;
    var pdf = ((L_W[i] - (i ? L_W[i - 1] : 0)) / sum) * picks;
    if (!(pdf > 0)) continue;
    pair(depth, 1 + k);
    randUnitVec(VEC);
    var lx = L_P[i * 3] + L_R[i] * VEC[0] - px, ly = L_P[i * 3 + 1] + L_R[i] * VEC[1] - py,
      lz = L_P[i * 3 + 2] + L_R[i] * VEC[2] - pz;
    var dist = Math.sqrt(lx * lx + ly * ly + lz * lz);
    if (!(dist > 1e-6)) continue;
    lx /= dist;
    ly /= dist;
    lz /= dist;
    var ndl = nx * lx + ny * ly + nz * lz;
    if (ndl <= 0 || gNx * lx + gNy * ly + gNz * lz <= 0) continue;
    var emission = lampBeamWeight(i, -lx, -ly, -lz);
    if (!(emission > 0)) continue;
    var sh = shadowTrace(px, py, pz, lx, ly, lz, dist - EPS);
    learn(i, sh);
    if (!(sh > 0)) continue;
    var dc = dist < 15 ? 15 : dist;
    var E = (LAMP_SCALE * L_POW[i] * emission * ndl) / (dc * dc * pdf);
    var sp = highlight(nx, ny, nz, lx, ly, lz, ndl);
    addLight(tr * (wr + sp * BF[0]) * E * LEFT[0] * L_C[i * 3], tg * (wg + sp * BF[1]) * E * LEFT[1] * L_C[i * 3 + 1],
      tb * (wb + sp * BF[2]) * E * LEFT[2] * L_C[i * 3 + 2], depth === 0);
  }
}

function pathTrace(ox, oy, oz, dx, dy, dz, out) {
  var tr = 1,
    tg = 1,
    tb = 1,
    cameraRay = true,
    sampled = false, // the last hit already took its light from the lamps
    depth = 0,
    panes = 0,
    lx = ox, // where this straight line began: panes do not break it
    ly = oy,
    lz = oz;
  PR = PG = PB = 0;
  ESCAPED = false;
  if (GUIDING) GUIDE.fill(0);
  while (depth < MAX_BOUNCE && panes < MAX_GLASS) {
    if (!trace(ox, oy, oz, dx, dy, dz, 1e30, cameraRay)) {
      var through = NW > 0 ? leavesRoom(lx, ly, lz, dx, dy, dz) : 0;
      if (through === 2 && sampled) break;
      if (cameraRay) {
        ESCAPED = true;
        if (GUIDING && !TRANSPARENT) GUIDE[0] = GUIDE[1] = GUIDE[2] = 1;
        if (TRANSPARENT) break;
      }
      if (cameraRay && backdrop && !through) {
        addLight(tr * backdrop[0], tg * backdrop[1], tb * backdrop[2], true);
        break;
      }
      skyRad(dx, dy, dz, !sampled, SKYC, cameraRay || through ? 1 : skyGain);
      if (through) for (var c = 0; c < 3; c++)
        // seen directly, a window is bright but keeps a trace of its view
        SKYC[c] *= cameraRay ? Math.sqrt(skyW[c]) : skyW[c];
      addLight(tr * SKYC[0], tg * SKYC[1], tb * SKYC[2], depth === 0);
      break;
    }
    var m = hMat, mi = m * 3, u = hU, v = hV;
    var px = ox + dx * hT, py = oy + dy * hT, pz = oz + dz * hT;
    var ei = M_EMISI[m];
    if (ei > 0 && !(sampled && M_LAMP[m]) && (M_EMIS[mi] > 0 || M_EMIS[mi + 1] > 0 || M_EMIS[mi + 2] > 0)) {
      var ee = ei * EMIS_SCALE * (M_GLOW[m] ? coveGlow(M_GLOW[m], px, pz) : 1);
      addLight(tr * M_EMIS[mi] * ee, tg * M_EMIS[mi + 1] * ee, tb * M_EMIS[mi + 2] * ee, depth === 0);
    }
    var op = M_OP[m];
    if (op < 1) {
      // thin glass: reflect or pass straight through; no NEE at glass hits
      panes++;
      var Fg = paneFresnel(dx, dy, dz);
      if (rnd() < Fg) {
        if (GUIDING && cameraRay) guideAt(1, 1, 1);
        cameraRay = false;
        sampled = false; // no light was sampled round this corner
        var dn = 2 * (dx * hNx + dy * hNy + dz * hNz);
        dx -= dn * hNx;
        dy -= dn * hNy;
        dz -= dn * hNz;
        lx = ox = px + hNx * EPS;
        ly = oy = py + hNy * EPS;
        lz = oz = pz + hNz * EPS;
      } else {
        PANE[0] = PANE[1] = PANE[2] = 1;
        paneLight(m, 0, PANE); // the draw above already took the mirrored share
        tr *= PANE[0];
        tg *= PANE[1];
        tb *= PANE[2];
        ox = px + dx * EPS;
        oy = py + dy * EPS;
        oz = pz + dz * EPS;
      }
      continue;
    }
    var ar = M_COL[mi], ag = M_COL[mi + 1], ab = M_COL[mi + 2];
    var ti = M_TEX[m];
    if (ti >= 0) {
      texSample(ti, u, v, TEXC);
      ar *= TEXC[0];
      ag *= TEXC[1];
      ab *= TEXC[2];
    }
    if (GUIDING && cameraRay) {
      var fx = hNx, fy = hNy, fz = hNz; // the relief below starts from the face again
      shadeNormal(dx, dy, dz, false);
      guideAt(ar, ag, ab);
      hNx = fx;
      hNy = fy;
      hNz = fz;
    }
    cameraRay = false;
    var rough = M_ROUGH[m], metal = M_METAL[m], mappedRough = shadeNormal(dx, dy, dz, depth < 2);
    if (mappedRough >= 0) rough = mappedRough;
    // This sample meets either the clear coat or the base: sampled lights and
    // the bounce must answer to the same one, or a coat counts lights twice.
    if (M_COAT[m] > 0 && rnd() < M_COAT[m]) rough = M_COATR[m];
    var nx = hNx, ny = hNy, nz = hNz;
    lx = ox = px + gNx * EPS;
    ly = oy = py + gNy * EPS;
    lz = oz = pz + gNz * EPS;
    /* NEE: sun */
    BV[0] = -dx;
    BV[1] = -dy;
    BV[2] = -dz;
    BA = rough < 0.25 ? -1 : rough * rough * rough * rough;
    BF[0] = 0.04 + (ar - 0.04) * metal;
    BF[1] = 0.04 + (ag - 0.04) * metal;
    BF[2] = 0.04 + (ab - 0.04) * metal;
    /* Fresnel: what the surface mirrors is not there to scatter. Sampled lights
       and the diffuse bounce below share this, or lit surfaces gain energy. */
    var cosT = -(dx * nx + dy * ny + dz * nz);
    if (cosT < 0) cosT = 0;
    // a rough surface never reaches a full mirror at grazing angles
    var fw = Math.pow(1 - cosT, 5) * (1 - 0.7 * rough);
    var F0r = BF[0],
      F0g = BF[1],
      F0b = BF[2];
    var Fr = F0r + (1 - F0r) * fw,
      Fg2 = F0g + (1 - F0g) * fw,
      Fb2 = F0b + (1 - F0b) * fw;
    var maxF = Fr > Fg2 ? (Fr > Fb2 ? Fr : Fb2) : Fg2 > Fb2 ? Fg2 : Fb2;
    BF[0] = Fr;
    BF[1] = Fg2;
    BF[2] = Fb2;
    var kd = (1 - metal) * (1 - maxF) * 0.3183098861837907; // over pi
    if (sunI > 0) {
      pair(depth, 0);
      sampleSunCone(VEC);
      var sx = VEC[0], sy = VEC[1], sz = VEC[2];
      var ndl = nx * sx + ny * sy + nz * sz;
      if (ndl > 0 && gNx * sx + gNy * sy + gNz * sz > 0) {
        var sh = shadowTrace(ox, oy, oz, sx, sy, sz, 1e30);
        if (sh > 0) {
          var wS = ndl * sunI * SUN_SCALE, sp = highlight(nx, ny, nz, sx, sy, sz, ndl);
          addLight(tr * (ar * kd + sp * BF[0]) * wS * LEFT[0] * sunCr, tg * (ag * kd + sp * BF[1]) * wS * LEFT[1] * sunCg,
            tb * (ab * kd + sp * BF[2]) * wS * LEFT[2] * sunCb, depth === 0);
        }
      }
    }
    learnAt(ox, oy, oz);
    if (NW > 0) sampleWindows(ox, oy, oz, nx, ny, nz, tr, tg, tb, ar * kd, ag * kd, ab * kd, depth);
    if (NL > 0) sampleLamps(ox, oy, oz, nx, ny, nz, tr, tg, tb, ar * kd, ag * kd, ab * kd, depth);
    /* BRDF bounce */
    var pSpec = maxF < 0.05 ? 0.05 : maxF > 0.9 ? 0.9 : maxF;
    if (metal >= 1) pSpec = 1;
    if (rnd() < pSpec) {
      pair(depth, 3);
      var gw = glossyBounce(nx, ny, nz, dx, dy, dz, Math.max(1e-3, rough * rough), VEC) / pSpec;
      if (!(gw > 0)) break;
      dx = VEC[0];
      dy = VEC[1];
      dz = VEC[2];
      tr *= Fr * gw;
      tg *= Fg2 * gw;
      tb *= Fb2 * gw;
      sampled = rough >= 0.25;
    } else {
      pair(depth, 3);
      var wD = ((1 - metal) * (1 - maxF)) / (1 - pSpec);
      cosineHemi(nx, ny, nz, VEC);
      dx = VEC[0];
      dy = VEC[1];
      dz = VEC[2];
      tr *= ar * wD;
      tg *= ag * wD;
      tb *= ab * wD;
      sampled = true;
    }
    // A bent normal can send the ray under the real surface: mirror it back out
    var under = dx * gNx + dy * gNy + dz * gNz;
    if (under <= 0) {
      dx -= 2 * under * gNx;
      dy -= 2 * under * gNy;
      dz -= 2 * under * gNz;
    }
    /* Russian roulette from bounce 3 */
    if (++depth >= 3) {
      var pm = tr > tg ? (tr > tb ? tr : tb) : tg > tb ? tg : tb;
      var pq = pm < 0.05 ? 0.05 : pm > 0.95 ? 0.95 : pm;
      if (rnd() > pq) break;
      tr /= pq;
      tg /= pq;
      tb /= pq;
    }
  }
  /* firefly clamp + NaN guard on the whole sample */
  out[0] = PR >= 0 ? (PR > CLAMP ? CLAMP : PR) : 0;
  out[1] = PG >= 0 ? (PG > CLAMP ? CLAMP : PG) : 0;
  out[2] = PB >= 0 ? (PB > CLAMP ? CLAMP : PB) : 0;
}

/* ---------------- per-pass renderer over owned rows (strided: y0, y0+step, ...) ----------------
   `sq`, when given, collects squared luminance for the denoiser's variance.
   Behind an open lens the denoiser's guides must blur exactly as the picture
   does, so `guide` sums the first surface of these same rays (7 a pixel).
   `cover` counts the rays that met something, for a transparent background. */
function renderPass(W, H, y0, step, nRows, seed, pass, acc, sq, guide, cover) {
  var thA = (tanH * W) / H,
    oi = 0;
  PASS_BITS = revBits(pass - 1);
  GUIDING = !!guide;
  for (var k = 0; k < nRows; k++) {
    var y = y0 + k * step;
    for (var x = 0; x < W; x++) {
      var pixel = y * W + x;
      RS = hash32(seed + Math.imul(pixel, 9781) + Math.imul(pass, 0x3c6ef372));
      if (RS === 0) RS = 0x9e3779b9 | 0;
      PIX_SEED = hash32(pixel + 0x51ed270b);
      sobolPair(0);
      cameraDir((2 * (x + QX)) / W - 1, 1 - (2 * (y + QY)) / H, thA);
      pathTrace(CAMO[0], CAMO[1], CAMO[2], CAMD[0], CAMD[1], CAMD[2], OUT);
      if (guide) for (var g = 0, at = (oi / 3) * 7; g < 7; g++) guide[at + g] += GUIDE[g];
      if (cover && !ESCAPED) cover[oi / 3]++;
      acc[oi] += OUT[0];
      acc[oi + 1] += OUT[1];
      acc[oi + 2] += OUT[2];
      if (sq) {
        var lum = 0.2126 * OUT[0] + 0.7152 * OUT[1] + 0.0722 * OUT[2];
        sq[k * W + x] += lum * lum;
      }
      oi += 3;
    }
  }
}
/* The camera ray through one point of the picture, into CAMO and CAMD. With a
   lens it starts somewhere on the opening and passes the same point of the
   focus plane, which stands square to the camera at LENS_F. */
var PANE = new Float64Array(3);
var CAMO = new Float64Array(3), CAMD = new Float64Array(3);
function cameraDir(sx, sy, thA) {
  var a = sx * thA, b = sy * tanH + shiftY, ox = 0, oy = 0;
  if (LENS_R > 0) {
    sobolPair(11); // past the ten slots of pair()
    var r = LENS_R * Math.sqrt(QX), turn = 2 * Math.PI * QY;
    ox = r * Math.cos(turn);
    oy = r * Math.sin(turn);
    a -= ox / LENS_F;
    b -= oy / LENS_F;
  }
  CAMO[0] = cpx + ox * crx + oy * cux;
  CAMO[1] = cpy + ox * cry + oy * cuy;
  CAMO[2] = cpz + ox * crz + oy * cuz;
  var x = cfx + a * crx + b * cux, y = cfy + a * cry + b * cuy, z = cfz + a * crz + b * cuz;
  var l = Math.sqrt(x * x + y * y + z * z) || 1;
  CAMD[0] = x / l;
  CAMD[1] = y / l;
  CAMD[2] = z / l;
}

function guideAt(r, g, b) {
  GUIDE[0] = r;
  GUIDE[1] = g;
  GUIDE[2] = b;
  GUIDE[3] = hNx;
  GUIDE[4] = hNy;
  GUIDE[5] = hNz;
  GUIDE[6] = 1;
}

/* Mean guides of the passes so far. A blurred pixel averages many faces: its
   normal keeps their common direction, and its length says how much of the
   pixel is surface at all, which is what the denoiser reads as sky or not. */
function lensGuides(guide, passes) {
  var n = guide.length / 7, alb = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
  for (var i = 0; i < n; i++) {
    var g = i * 7, c = i * 3;
    for (var k = 0; k < 3; k++) alb[c + k] = guide[g + k] / passes;
    var x = guide[g + 3], y = guide[g + 4], z = guide[g + 5], l = Math.sqrt(x * x + y * y + z * z);
    if (l < 1e-6) continue;
    l = guide[g + 6] / passes / l;
    nrm[c] = x * l;
    nrm[c + 1] = y * l;
    nrm[c + 2] = z * l;
  }
  return { alb: alb, nrm: nrm };
}

/* First-hit albedo + normal for the denoiser: four rays a pixel, so the edges
   in them are as soft as the edges in the picture. Sky keeps a zero normal. */
function renderAux(W, H, y0, step, nRows) {
  var thA = (tanH * W) / H,
    n = nRows * W;
  var alb = new Float32Array(n * 3),
    nrm = new Float32Array(n * 3),
    oi = 0;
  for (var k2 = 0; k2 < nRows; k2++) {
    var y = y0 + k2 * step;
    for (var x = 0; x < W; x++) {
      for (var a = 0; a < 4; a++) {
        cameraDir((2 * (x + [0.375, 0.875, 0.125, 0.625][a])) / W - 1,
          1 - (2 * (y + [0.125, 0.375, 0.625, 0.875][a])) / H, thA);
        firstSurface(CAMD[0], CAMD[1], CAMD[2], alb, nrm, oi);
      }
      oi += 3;
    }
  }
  return { alb: alb, nrm: nrm };
}
function firstSurface(dx, dy, dz, alb, nrm, oi) {
  var ox = cpx, oy = cpy, oz = cpz;
  for (var k = 0; k < 4; k++) {
    // march through thin glass to the first opaque hit
    if (!trace(ox, oy, oz, dx, dy, dz, 1e30, true)) break;
    var m = hMat,
      mi = m * 3;
    if (M_OP[m] >= 1) {
      TEXC[0] = TEXC[1] = TEXC[2] = 1;
      if (M_TEX[m] >= 0) texSample(M_TEX[m], hU, hV, TEXC);
      alb[oi] += 0.25 * M_COL[mi] * TEXC[0];
      alb[oi + 1] += 0.25 * M_COL[mi + 1] * TEXC[1];
      alb[oi + 2] += 0.25 * M_COL[mi + 2] * TEXC[2];
      shadeNormal(dx, dy, dz, false);
      nrm[oi] += 0.25 * hNx;
      nrm[oi + 1] += 0.25 * hNy;
      nrm[oi + 2] += 0.25 * hNz;
      return;
    }
    var adv = hT + EPS;
    ox += dx * adv;
    oy += dy * adv;
    oz += dz * adv;
  }
  if (TRANSPARENT) return; // nothing is seen here: nothing to divide out
  alb[oi] += 0.25;
  alb[oi + 1] += 0.25;
  alb[oi + 2] += 0.25;
}

// The exported power is integrated flux. Normalize the cone by its solid
// angle so narrowing the beam concentrates that flux on the lit surface.
function lampBeamWeight(i, x, y, z) {
  var b = i * 6, scale = L_BEAM[b + 5];
  if (!scale) return 1;
  var cos = x * L_BEAM[b] + y * L_BEAM[b + 1] + z * L_BEAM[b + 2];
  var outer = L_BEAM[b + 3], inner = L_BEAM[b + 4];
  if (cos < outer) return 0;
  if (cos >= inner) return scale;
  var u = (cos - outer) / (inner - outer);
  return scale * u * u * (3 - 2 * u);
}

/* pure entry point (used by the node test; the worker drives renderPass itself) */
function renderRows(scene, W, H, y0, y1, seed, spp) {
  initScene(scene);
  var acc = new Float64Array((y1 - y0) * W * 3);
  for (var p = 1; p <= spp; p++) renderPass(W, H, y0, 1, y1 - y0, seed, p, acc);
  var out = new Float32Array(acc.length),
    inv = 1 / spp;
  for (var i = 0; i < acc.length; i++) out[i] = acc[i] * inv;
  return out;
}

/* ---------------- worker protocol ---------------- */
if (typeof self !== "undefined" && typeof window === "undefined") {
  var _halt = false, _pass = 0, _max = 0, _W = 0, _H = 0, _y0 = 0, _step = 1, _nRows = 0, _seed = 0,
    _acc = null, _sq = null, _guide = null, _cover = null, _sent = 0;
  var _loop = function () {
    if (_halt || _pass >= _max) {
      self.postMessage({ type: "done", passes: _pass });
      return;
    }
    try {
      _pass++;
      renderPass(_W, _H, _y0, _step, _nRows, _seed, _pass, _acc, _sq, _guide, _cover);
      // The page repaints a few times a second. Copying every fast pass over
      // to it only kept its main thread and the allocator busy.
      if (_pass === 1 && !_guide) {
        var aux = renderAux(_W, _H, _y0, _step, _nRows);
        self.postMessage(
          {
            type: "aux",
            y0: _y0,
            step: _step,
            nRows: _nRows,
            alb: aux.alb,
            nrm: aux.nrm,
          },
          [aux.alb.buffer, aux.nrm.buffer],
        );
      }
    } catch (err) {
      self.postMessage({
        type: "error",
        message: String((err && err.message) || err),
      });
      return;
    }
    // The first pass goes after its guides: a photo stopped in between would
    // take the rows still without normals for sky and leave them noisy.
    if (_pass === 1 || _pass >= _max || performance.now() - _sent > 300) sendPass();
    setTimeout(_loop, 0); // yield so a 'stop' can land
  };
  var sendPass = function () {
    var n = _acc.length, buf = new Float32Array(n), vr = new Float32Array(n / 3), inv = 1 / _pass;
    for (var i = 0, p = 0; i < n; i += 3, p++) {
      buf[i] = _acc[i] * inv; // running average, linear HDR
      buf[i + 1] = _acc[i + 1] * inv;
      buf[i + 2] = _acc[i + 2] * inv;
      var lum = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
      // variance of the mean; a single pass has none to measure yet
      vr[p] = _pass > 1 ? Math.max(0, _sq[p] * inv - lum * lum) / (_pass - 1) : lum * lum;
    }
    var reply = { type: "pass", pass: _pass, y0: _y0, step: _step, nRows: _nRows, buf: buf, vr: vr };
    var moved = [buf.buffer, vr.buffer];
    if (_guide) {
      var guides = lensGuides(_guide, _pass);
      reply.alb = guides.alb;
      reply.nrm = guides.nrm;
      moved.push(guides.alb.buffer, guides.nrm.buffer);
    }
    if (_cover) {
      reply.cover = Float32Array.from(_cover, function (v) { return v * inv; });
      moved.push(reply.cover.buffer);
    }
    self.postMessage(reply, moved);
    _sent = performance.now();
  };
  self.onmessage = function (e) {
    var msg = e.data;
    if (msg.type === "compile") {
      try {
        initScene(msg.scene);
        self.postMessage({ type: "compiled", packed: packScene() });
      } catch (err) {
        self.postMessage({ type: "error", message: String((err && err.message) || err) });
      }
      return;
    }
    if (msg.type === "stop") {
      _halt = true;
      return;
    }
    if (msg.type === "start") {
      try {
        _halt = false;
        _pass = 0;
        _max = msg.maxSpp;
        _seed = msg.seed;
        [_W, _H, _y0, _step, _nRows] = [msg.W, msg.H, msg.y0, msg.step || 1, msg.nRows];
        initScene(msg.scene, msg.packed);
        _acc = new Float64Array(_nRows * _W * 3);
        _sq = new Float64Array(_nRows * _W);
        _guide = LENS_R > 0 ? new Float64Array(_nRows * _W * 7) : null;
        _cover = TRANSPARENT ? new Float64Array(_nRows * _W) : null;
      } catch (err) {
        self.postMessage({
          type: "error",
          message: String((err && err.message) || err),
        });
        return;
      }
      setTimeout(_loop, 0);
    }
  };
}
