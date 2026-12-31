/* A small shaded picture of a mesh without WebGL: the import dialog redraws it
   on every change of axis or turn, before anything is in the 3D view. */
export function drawMeshPreview(canvas, parts, box) {
  const W = canvas.width, H = canvas.height, ctx = canvas.getContext("2d"), img = ctx.createImageData(W, H);
  const depth = new Float32Array(W * H).fill(-Infinity), data = img.data;
  const ya = -0.6, pa = 0.42, cy = Math.cos(ya), sy = Math.sin(ya), cp = Math.cos(pa), sp = Math.sin(pa);
  const mid = box.min.map((v, i) => v + box.size[i] / 2), scale = 0.92 * Math.min(W, H) / (Math.hypot(...box.size) || 1);
  const view = (P, o) => {
    const x = P[o] - mid[0], y = P[o + 1] - mid[1], z = P[o + 2] - mid[2], X = x * cy + z * sy, Z = z * cy - x * sy;
    return [W / 2 + X * scale, H / 2 - (y * cp - Z * sp) * scale, (y * sp + Z * cp) * scale];
  };
  for (const p of parts) {
    const rgb = p.material.tint || p.material.color;
    for (let i = 0; i + 2 < p.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => view(p.position, p.index[i + k] * 3));
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, area = nz, L = Math.hypot(nx, ny, nz) || 1;
      if (Math.abs(area) < 1e-6) continue;
      const light = 0.35 + 0.65 * Math.min(1, Math.abs(-0.35 * nx - 0.75 * ny + 0.6 * nz) / L), col = rgb.map((v) => 255 * v * light);
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - a[0], py = y + 0.5 - a[1], s = (px * vy - py * vx) / area, t = (ux * py - uy * px) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const z = a[2] + s * uz + t * vz, o = y * W + x;
        if (z <= depth[o]) continue;
        depth[o] = z;
        data[o * 4] = col[0]; data[o * 4 + 1] = col[1]; data[o * 4 + 2] = col[2]; data[o * 4 + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}
