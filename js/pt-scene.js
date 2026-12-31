// pt-scene.js — geometry for the photo path tracer: packs the extracted
// primitives into typed arrays and builds their bounding-volume hierarchy.
// A classic script: pt-worker.js loads it with importScripts, and Node tests
// evaluate both files in one context.

/* A triangle is 21 floats: corner, two edges, geometric normal, 3 uvs, and
   the offset of its three corner normals in P_NRM (or -1 when it is flat). */
function flattenPrims(prims) {
  var i, j, k, total = 0, nrmTotal = 0, NP = 0;
  for (i = 0; i < prims.length; i++) {
    var t = prims[i].t;
    if (t === "m") {
      var tris = prims[i].p.length / 9;
      NP += tris;
      total += tris * 21;
      if (prims[i].n) nrmTotal += prims[i].n.length;
    } else {
      NP++;
      total += t === "b" ? 15 : t === "c" ? 14 : t === "s" ? 13 : 21;
    }
  }
  var P_TYPE = new Uint8Array(NP);
  var P_MAT = new Int32Array(NP);
  var P_OFS = new Int32Array(NP);
  var P_AABB = new Float32Array(NP * 6);
  var P_DATA = new Float32Array(total);
  var P_NRM = new Float32Array(nrmTotal);
  var o = 0, n = 0, no = 0;
  for (i = 0; i < prims.length; i++) {
    var p = prims[i];
    if (p.t === "m" || p.t === "t") {
      var count = p.p.length / 9;
      for (k = 0; k < count; k++) {
        P_MAT[n] = p.m;
        P_OFS[n] = o;
        P_TYPE[n] = 3;
        setTriangle(P_DATA, P_AABB, n++, o, p.p, k * 9, p.uv, k * 6);
        P_DATA[o + 18] = p.n ? no + k * 9 : -1;
        o += 21;
      }
      if (p.n) {
        P_NRM.set(p.n, no);
        no += p.n.length;
      }
      continue;
    }
    P_MAT[n] = p.m;
    P_OFS[n] = o;
    for (j = 0; j < 6; j++) P_AABB[n * 6 + j] = p.aabb[j];
    if (p.t === "s") {
      P_TYPE[n] = 2;
      P_DATA.set(p.inv || [1, 0, 0, -p.c[0], 0, 1, 0, -p.c[1], 0, 0, 1, -p.c[2]], o);
      P_DATA[o + 12] = p.r;
      o += 13;
    } else {
      for (j = 0; j < 12; j++) P_DATA[o + j] = p.inv[j];
      if (p.t === "b") {
        P_TYPE[n] = 0;
        P_DATA.set(p.h, o + 12);
        o += 15;
      } else {
        P_TYPE[n] = 1;
        P_DATA[o + 12] = p.r;
        P_DATA[o + 13] = p.hh;
        o += 14;
      }
    }
    n++;
  }
  return { NP, P_TYPE, P_MAT, P_OFS, P_DATA, P_NRM, P_AABB };
}

function setTriangle(D, P_AABB, n, o, q, a, uv, b) {
  var j;
  for (j = 0; j < 3; j++) {
    var v0 = q[a + j], v1 = q[a + 3 + j], v2 = q[a + 6 + j];
    D[o + j] = v0;
    D[o + 3 + j] = v1 - v0;
    D[o + 6 + j] = v2 - v0;
    // A flat triangle needs some thickness for the slab test, no more
    P_AABB[n * 6 + j] = Math.min(v0, v1, v2) - 0.01;
    P_AABB[n * 6 + 3 + j] = Math.max(v0, v1, v2) + 0.01;
  }
  var nx = D[o + 4] * D[o + 8] - D[o + 5] * D[o + 7], ny = D[o + 5] * D[o + 6] - D[o + 3] * D[o + 8],
    nz = D[o + 3] * D[o + 7] - D[o + 4] * D[o + 6];
  var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
  D[o + 9] = nl > 1e-12 ? nx / nl : 0;
  D[o + 10] = nl > 1e-12 ? ny / nl : 1;
  D[o + 11] = nl > 1e-12 ? nz / nl : 0;
  if (uv) for (j = 0; j < 6; j++) D[o + 12 + j] = uv[b + j];
}

/* ---------------- BVH: binned surface-area heuristic, leaf <= 4 ----------------
   A house mixes room-sized wall triangles with furniture meshes of a few
   millimetres. A median split puts both under one node and every ray pays for
   the overlap (~245 nodes a ray in a furnished flat, against ~30 here). */
function buildBVH(NP, P_AABB) {
  var BINS = 16, count = Math.max(1, NP * 2);
  var box = new Float32Array(count * 6), A = new Int32Array(count), C = new Int32Array(count);
  var order = new Int32Array(NP), used = 1, i;
  for (i = 0; i < NP; i++) order[i] = i;
  var binBox = new Float64Array(BINS * 6), binN = new Int32Array(BINS), rightArea = new Float64Array(BINS);
  var grow = new Float64Array(6), cen = new Float64Array(6);
  function reset(b, o) {
    b[o] = b[o + 1] = b[o + 2] = 1e30;
    b[o + 3] = b[o + 4] = b[o + 5] = -1e30;
  }
  function add(b, o, src, q) {
    for (var k = 0; k < 3; k++) {
      if (src[q + k] < b[o + k]) b[o + k] = src[q + k];
      if (src[q + 3 + k] > b[o + 3 + k]) b[o + 3 + k] = src[q + 3 + k];
    }
  }
  function area(b, o) {
    var x = b[o + 3] - b[o], y = b[o + 4] - b[o + 1], z = b[o + 5] - b[o + 2];
    return x < 0 ? 0 : x * y + y * z + z * x;
  }
  var work = NP ? [0, 0, NP, 0] : [];
  while (work.length) {
    var depth = work.pop(), end = work.pop(), start = work.pop(), node = work.pop(), n = end - start;
    reset(grow, 0);
    reset(cen, 0);
    for (i = start; i < end; i++) {
      var q = order[i] * 6;
      add(grow, 0, P_AABB, q);
      for (var k = 0; k < 3; k++) {
        var c = P_AABB[q + k] + P_AABB[q + 3 + k];
        if (c < cen[k]) cen[k] = c;
        if (c > cen[k + 3]) cen[k + 3] = c;
      }
    }
    for (k = 0; k < 6; k++) box[node * 6 + k] = grow[k];
    A[node] = start;
    C[node] = n;
    if (n <= 2) continue;
    var parent = area(grow, 0), best = n > 4 ? 1e30 : n, bestAxis = -1, bestBin = 0, bestScale = 0;
    for (var axis = 0; axis < 3 && depth < 60; axis++) {
      var lo = cen[axis], span = cen[axis + 3] - lo;
      if (!(span > 1e-6)) continue;
      var scale = BINS * 0.999999 / span;
      for (i = 0; i < BINS; i++) {
        reset(binBox, i * 6);
        binN[i] = 0;
      }
      for (i = start; i < end; i++) {
        q = order[i] * 6;
        var b = ((P_AABB[q + axis] + P_AABB[q + 3 + axis] - lo) * scale) | 0;
        binN[b]++;
        add(binBox, b * 6, P_AABB, q);
      }
      reset(grow, 0);
      var held = 0;
      for (i = BINS - 1; i > 0; i--) {
        add(grow, 0, binBox, i * 6);
        held += binN[i];
        rightArea[i] = held * area(grow, 0);
      }
      reset(grow, 0);
      held = 0;
      for (i = 0; i < BINS - 1; i++) {
        add(grow, 0, binBox, i * 6);
        held += binN[i];
        if (!held || held === n) continue;
        // a step costs about as much as one intersection
        var cost = 1 + (held * area(grow, 0) + rightArea[i + 1]) / parent;
        if (cost < best) {
          best = cost;
          bestAxis = axis;
          bestBin = i;
          bestScale = scale;
        }
      }
    }
    var mid = start;
    if (bestAxis >= 0) {
      for (i = start; i < end; i++) {
        q = order[i] * 6;
        if ((((P_AABB[q + bestAxis] + P_AABB[q + 3 + bestAxis] - cen[bestAxis]) * bestScale) | 0) <= bestBin) {
          var swap = order[i];
          order[i] = order[mid];
          order[mid++] = swap;
        }
      }
    } else if (n > 4) mid = start + (n >> 1); // coincident centres: any split will do
    if (mid === start || mid === end) continue;
    A[node] = used;
    C[node] = 0;
    work.push(used, start, mid, depth + 1, used + 1, mid, end, depth + 1);
    used += 2;
  }
  return { BVH_BOX: box.slice(0, used * 6), BVH_A: A.slice(0, used), BVH_CNT: C.slice(0, used), PRIM_ORDER: order };
}

globalThis.packGeometry = function (prims) {
  var geometry = flattenPrims(prims);
  return Object.assign(geometry, buildBVH(geometry.NP, geometry.P_AABB));
};
