/* Photo Mode finishing worker. Each message owns one consistent frame snapshot. */

/* Edge-aware A-trous filter guided by the first surface's albedo and normal,
   and by how noisy each pixel measurably still is (after Schied et al.,
   "Spatiotemporal Variance-Guided Filtering", 2017).

   It filters the LIGHT, not the picture: the surface colour is divided out
   first and multiplied back afterwards, so wood grain, tiles and paintings
   stay as sharp as they were traced. Because the allowed difference follows
   the measured noise, a converged frame passes through nearly untouched. */
var BASE = 0.03; // keeps the division sane on black surfaces

function denoise(W, H, hdr, alb, nrm, variance) {
  var n = W * H, i, x, y, c;
  var a = new Float32Array(n * 3), b = new Float32Array(n * 3);
  var va = new Float32Array(n), vb = new Float32Array(n), sky = new Uint8Array(n), N = new Float32Array(n * 3);
  for (i = 0; i < n; i++) {
    c = i * 3;
    // an edge pixel averages two faces: its normal is short, not absent
    var len = Math.sqrt(nrm[c] * nrm[c] + nrm[c + 1] * nrm[c + 1] + nrm[c + 2] * nrm[c + 2]);
    sky[i] = len < 0.3 ? 1 : 0;
    for (var k = 0; k < 3; k++) N[c + k] = sky[i] ? 0 : nrm[c + k] / len;
    a[c] = hdr[c] / (alb[c] + BASE);
    a[c + 1] = hdr[c + 1] / (alb[c + 1] + BASE);
    a[c + 2] = hdr[c + 2] / (alb[c + 2] + BASE);
    if (variance) {
      var d = 0.2126 * alb[c] + 0.7152 * alb[c + 1] + 0.0722 * alb[c + 2] + BASE;
      va[i] = variance[i] / (d * d);
    }
  }
  settleSpecks(W, H, a, va, sky, variance);
  // A dark pixel that has not met the rare bright paths yet reports hardly any
  // noise. Trust the wider neighbourhood where it says otherwise.
  var wide = new Float32Array(n);
  boxBlur(va, vb, W, H, 3, 1, W, 1);
  boxBlur(vb, wide, H, W, 3, W, 1, 1);
  for (i = 0; i < n; i++) if (wide[i] > va[i]) va[i] = wide[i];

  var KW = [1, 2, 1, 2, 4, 2, 1, 2, 1], steps = [1, 2, 4, 8, 16];
  for (var s = 0; s < steps.length; s++) {
    var st = steps[s];
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        i = y * W + x;
        c = i * 3;
        if (sky[i]) {
          // open sky is noiseless, and its edge must not take light from the room
          b[c] = a[c];
          b[c + 1] = a[c + 1];
          b[c + 2] = a[c + 2];
          continue;
        }
        var l0 = a[c] + a[c + 1] + a[c + 2];
        // tolerance: a few standard deviations of the noise that is left here
        var tol = 1 / (3 * 3 * 9 * smoothVariance(va, W, H, x, y) + 1e-6 * l0 * l0 + 1e-9);
        var sw = 0, sr = 0, sg = 0, sb = 0, sv = 0;
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy * st;
          if (yy < 0 || yy >= H) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx * st;
            if (xx < 0 || xx >= W) continue;
            var j = yy * W + xx, q = j * 3;
            if (sky[j]) continue;
            var nd = N[c] * N[q] + N[c + 1] * N[q + 1] + N[c + 2] * N[q + 2];
            if (nd < 0.5) continue;
            nd *= nd;
            nd *= nd;
            nd *= nd;
            nd *= nd;
            nd *= nd; // ^32
            var da = Math.abs(alb[q] - alb[c]) + Math.abs(alb[q + 1] - alb[c + 1]) + Math.abs(alb[q + 2] - alb[c + 2]);
            var dl = a[q] + a[q + 1] + a[q + 2] - l0;
            var e = da * 4 + dl * dl * tol;
            // exp(-e), by its series: this line runs 45 times a pixel
            var w = (KW[(dy + 1) * 3 + dx + 1] * nd) / (1 + e * (1 + e * (0.5 + e * (0.1667 + e * 0.0417))));
            sw += w;
            sr += a[q] * w;
            sg += a[q + 1] * w;
            sb += a[q + 2] * w;
            sv += va[j] * w * w;
          }
        }
        b[c] = sr / sw;
        b[c + 1] = sg / sw;
        b[c + 2] = sb / sw;
        vb[i] = sv / (sw * sw);
      }
    }
    var t = a;
    a = b;
    b = t;
    t = va;
    va = vb;
    vb = t;
  }
  for (i = 0; i < n * 3; i++) a[i] *= alb[i] + BASE;
  return a;
}

/* The variance of one pixel is itself noisy: read it over its neighbours. */
function smoothVariance(v, W, H, x, y) {
  var i = y * W + x, l = x ? i - 1 : i, r = x < W - 1 ? i + 1 : i, u = y ? i - W : i, d = y < H - 1 ? i + W : i;
  return 0.4 * v[i] + 0.15 * (v[l] + v[r] + v[u] + v[d]);
}

/* Lone specks: a pixel far above everything around it is one rare light path,
   not detail. Also estimates the variance from the neighbourhood when the
   tracer has not measured one. */
function settleSpecks(W, H, a, va, sky, measured) {
  var src = new Float32Array(a.length / 3), i;
  for (i = 0; i < src.length; i++) src[i] = a[i * 3] + a[i * 3 + 1] + a[i * 3 + 2];
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      i = y * W + x;
      if (sky[i]) continue;
      var count = 0, sum = 0, sq = 0, top = 0, second = 0;
      for (var yy = Math.max(0, y - 1); yy <= Math.min(H - 1, y + 1); yy++) {
        for (var xx = Math.max(0, x - 1); xx <= Math.min(W - 1, x + 1); xx++) {
          var j = yy * W + xx;
          if (sky[j]) continue;
          count++;
          sum += src[j];
          sq += src[j] * src[j];
          if (j === i) continue;
          if (src[j] > top) {
            second = top;
            top = src[j];
          } else if (src[j] > second) second = src[j];
        }
      }
      if (!measured) va[i] = Math.max(0, sq / count - (sum / count) * (sum / count)) / 9;
      if (measured && !(measured[i] > 0)) continue; // every pass agreed: it is really that bright
      if (count < 6 || src[i] <= second * 1.5) continue;
      var k = (second * 1.5) / src[i];
      a[i * 3] *= k;
      a[i * 3 + 1] *= k;
      a[i * 3 + 2] *= k;
      va[i] *= k * k;
    }
  }
}

/* The soft halo a real lens puts around lamps and bright windows. Light is
   moved, not added: what spreads out is taken from the bright pixel itself. */
function lensGlow(W, H, rgb, strength) {
  var K = Math.max(2, Math.round(H / 270)), w = Math.ceil(W / K), h = Math.ceil(H / K);
  var a = new Float32Array(w * h * 3), b = new Float32Array(w * h * 3), x, y, c, i;
  for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
    i = (y * W + x) * 3;
    var bx = (x / K) | 0, by = (y / K) | 0, at = (by * w + bx) * 3;
    var share = 1 / (Math.min(K, W - bx * K) * Math.min(K, H - by * K)); // edge blocks are smaller
    for (c = 0; c < 3; c++) a[at + c] += Math.min(rgb[i + c], 8) * share;
  }
  for (var round = 0, r = 3; round < 3; round++, r *= 2) {
    boxBlur(a, b, w, h, r, 3, w * 3, 3);
    boxBlur(b, a, h, w, r, w * 3, 3, 3);
  }
  for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
    var fx = Math.max(0, Math.min(w - 1, (x + 0.5) / K - 0.5)), fy = Math.max(0, Math.min(h - 1, (y + 0.5) / K - 0.5));
    var x0 = fx | 0, y0 = fy | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    fx -= x0;
    fy -= y0;
    i = (y * W + x) * 3;
    for (c = 0; c < 3; c++) {
      var g = (a[(y0 * w + x0) * 3 + c] * (1 - fx) + a[(y0 * w + x1) * 3 + c] * fx) * (1 - fy) +
        (a[(y1 * w + x0) * 3 + c] * (1 - fx) + a[(y1 * w + x1) * 3 + c] * fx) * fy;
      rgb[i + c] += strength * (g - Math.min(rgb[i + c], 8));
    }
  }
}
/* running-sum box blur of `len` samples along one axis, for every line */
function boxBlur(src, dst, len, lines, r, stride, line, channels) {
  var inv = 1 / (2 * r + 1);
  for (var n = 0; n < lines; n++) for (var c = 0; c < channels; c++) {
    var o = n * line + c, sum = 0, last = o + (len - 1) * stride;
    for (var k = -r; k <= r; k++) sum += src[o + Math.max(0, Math.min(len - 1, k)) * stride];
    for (k = 0; k < len; k++) {
      var at = o + k * stride;
      dst[at] = sum * inv;
      sum += src[Math.min(last, at + (r + 1) * stride)] - src[Math.max(o, at - r * stride)];
    }
  }
}

self.onmessage = function (event) {
  const { W, H, hdr, alb, nrm, vr, amount, glow } = event.data;
  let out = hdr;
  if (amount > 0) {
    out = denoise(W, H, hdr, alb, nrm, vr);
    if (amount < 1) {
      for (let i = 0; i < out.length; i++) out[i] = hdr[i] + amount * (out[i] - hdr[i]);
    }
  }
  if (glow > 0) lensGlow(W, H, out, glow);
  self.postMessage(out, [out.buffer]);
};
