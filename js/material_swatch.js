/* A finish chip drawn from the finish's own maps: a ball of the material, lit
   from the upper left, on a 2D canvas. Costs no GPU context, so a page of a
   hundred finishes is a hundred small canvases sharing about ten pictures.
   Until the picture is in (or when it is missing) the ball is plain colour. */
import { materialById, materialUrl } from "./material_library.js";
import { finishTint, linearToSrgb, srgbToLinear } from "./material_finishes.js";

const TEX = 192;
const pixels = new Map(); // base id -> Promise<Uint8ClampedArray | null>
function basePixels(id) {
  let job = pixels.get(id);
  if (!job) {
    pixels.set(id, (job = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = c.height = TEX;
        const x = c.getContext("2d", { willReadFrequently: true });
        x.imageSmoothingQuality = "high";
        // half of the picture: a chip shows the pattern close up
        x.drawImage(img, 0, 0, img.width / 2, img.height / 2, 0, 0, TEX, TEX);
        resolve(x.getImageData(0, 0, TEX, TEX).data);
      };
      img.onerror = () => resolve(null);
      img.src = materialUrl(id, "color", "1k");
    })));
  }
  return job;
}

/** Shade one ball: `data` is the target ImageData bytes, `tex` a TEX² picture or null. */
export function shadeBall(data, size, entry, tex) {
  const base = entry.base || entry.id;
  const keep = tex ? entry.keep || 0 : 0;
  const tint = tex ? finishTint(entry.color, base, keep, entry.metal) : [16, 8, 0].map((s) => srgbToLinear(((entry.color >> s) & 255) / 255));
  const rough = (entry.rough[0] + entry.rough[1]) / 2, shine = 2 / Math.max(0.02, rough * rough), metal = entry.metal > 0;
  const L = [-0.45, 0.62, 0.64], R = size * 0.46, mid = size / 2;
  const h = [L[0], L[1], L[2] + 1], hl = Math.hypot(...h), H = h.map((v) => v / hl);
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const at = (py * size + px) * 4, x = (px + 0.5 - mid) / R, y = (mid - py - 0.5) / R, r2 = x * x + y * y;
    if (r2 > 1.06) { data[at + 3] = 0; continue; }
    const z = Math.sqrt(Math.max(0, 1 - r2)), nl = Math.max(0, x * L[0] + y * L[1] + z * L[2]);
    let c = [1, 1, 1];
    if (tex) {
      const u = Math.floor((0.5 + Math.asin(Math.max(-1, Math.min(1, x))) / Math.PI) * (TEX - 1)), v = Math.floor((0.5 - Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI) * (TEX - 1));
      const t = (v * TEX + u) * 4;
      c = [0, 1, 2].map((k) => srgbToLinear(tex[t + k] / 255));
      const grey = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
      c = c.map((k) => grey + (k - grey) * keep);
    }
    const spec = Math.pow(Math.max(0, x * H[0] + y * H[1] + z * H[2]), shine) * Math.min(3, 0.05 / (rough * rough + 0.02));
    const sheen = entry.kind === "fabric" ? Math.pow(1 - z, 3) * 0.25 : 0;
    // a metal shows the room instead of taking light: bright above, dark horizon
    const env = metal ? 0.25 + 0.75 * Math.pow(Math.max(0, y * 0.5 + 0.55), 1.4) + 0.35 * Math.max(0, 1 - Math.abs(y + 0.15) * 7) * -1 : 0.32 + 0.95 * nl;
    for (let k = 0; k < 3; k++) {
      const alb = c[k] * tint[k];
      const lit = alb * Math.max(0.06, env) + (metal ? alb * spec : spec) * nl + sheen * (alb * 0.6 + 0.1);
      data[at + k] = Math.round(linearToSrgb(Math.min(1, Math.max(0, lit))) * 255);
    }
    data[at + 3] = Math.round(255 * Math.min(1, Math.max(0, (1.03 - Math.sqrt(r2)) * R)));
  }
}

/** A <canvas> of the finish `id`; it repaints itself when the picture lands. */
export function finishSwatch(id, size = 72) {
  const entry = materialById(id), canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.setAttribute("aria-hidden", "true");
  if (!entry || entry.color == null) return canvas;
  const paint = (tex) => {
    const x = canvas.getContext("2d"), img = x.createImageData(size, size);
    shadeBall(img.data, size, entry, tex);
    x.putImageData(img, 0, 0);
  };
  paint(null);
  basePixels(entry.base || entry.id).then((tex) => { if (tex) paint(tex); });
  return canvas;
}
