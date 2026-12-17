/* Photo Mode denoising worker. Each message owns one consistent frame snapshot. */

/* edge-aware A-trous filter over the full HDR buffer, guided by albedo + normal */
function denoise(W, H, hdr, alb, nrm) {
  var n = W * H * 3,
    a = new Float32Array(hdr),
    b = new Float32Array(n);
  var KW = [1, 2, 1, 2, 4, 2, 1, 2, 1],
    steps = [1, 2, 4],
    s,
    y,
    x;
  for (s = 0; s < steps.length; s++) {
    var st = steps[s];
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        var ci = (y * W + x) * 3;
        var n0x = nrm[ci],
          n0y = nrm[ci + 1],
          n0z = nrm[ci + 2];
        var sky0 = n0x * n0x + n0y * n0y + n0z * n0z < 0.5;
        var a0 = alb[ci],
          a1 = alb[ci + 1],
          a2 = alb[ci + 2];
        var c0 = a[ci],
          c1 = a[ci + 1],
          c2 = a[ci + 2];
        var sw = 0,
          sr = 0,
          sg = 0,
          sb = 0;
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy * st;
          if (yy < 0 || yy >= H) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx * st;
            if (xx < 0 || xx >= W) continue;
            var qi = (yy * W + xx) * 3;
            var w = KW[(dy + 1) * 3 + dx + 1];
            var qnx = nrm[qi],
              qny = nrm[qi + 1],
              qnz = nrm[qi + 2];
            var skyq = qnx * qnx + qny * qny + qnz * qnz < 0.5;
            if (sky0 !== skyq) {
              continue;
            } // hard edge between sky and geometry
            if (!sky0) {
              var nd = n0x * qnx + n0y * qny + n0z * qnz;
              if (nd < 0) nd = 0;
              nd *= nd;
              nd *= nd;
              nd *= nd;
              nd *= nd; // nd^16
              w *= nd;
            }
            var da =
              Math.abs(alb[qi] - a0) +
              Math.abs(alb[qi + 1] - a1) +
              Math.abs(alb[qi + 2] - a2);
            w *= Math.exp(-da * 9);
            var dc =
              Math.abs(a[qi] - c0) +
              Math.abs(a[qi + 1] - c1) +
              Math.abs(a[qi + 2] - c2);
            w *= Math.exp(-dc * 0.9);
            sw += w;
            sr += a[qi] * w;
            sg += a[qi + 1] * w;
            sb += a[qi + 2] * w;
          }
        }
        if (sw > 0) {
          b[ci] = sr / sw;
          b[ci + 1] = sg / sw;
          b[ci + 2] = sb / sw;
        } else {
          b[ci] = c0;
          b[ci + 1] = c1;
          b[ci + 2] = c2;
        }
      }
    }
    var t = a;
    a = b;
    b = t;
  }
  return a;
}

self.onmessage = function (event) {
  const { W, H, hdr, alb, nrm, amount } = event.data;
  const filtered = denoise(W, H, hdr, alb, nrm);
  if (amount < 1) {
    for (let i = 0; i < filtered.length; i++) filtered[i] = hdr[i] + amount * (filtered[i] - hdr[i]);
  }
  self.postMessage(filtered, [filtered.buffer]);
};
