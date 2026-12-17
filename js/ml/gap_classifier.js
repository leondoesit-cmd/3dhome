// Window / not-window classifier for wall gaps (models/gaps_v1, trained by
// tools/ml_gap_train.py on crops from tools/ml_gap_crops.py).
//
// The crop must match the training crop: the page rendered at
// config.crop.pxPerCm, the gap box plus alongCm of wall past each end and
// acrossCm each side of its centre line, vertical gaps turned a quarter turn
// counter-clockwise (PIL ROTATE_90) so the wall runs left to right, grey
// (ITU-R 601 luma, as PIL "L"), area-averaged down to a square of
// config.input px, the grey copied into all three channels, 0..1.
// Pure functions except classifyGaps, which takes an ORT session; no
// imports, so Node tests can run it.

/** Crop rectangle in rendered-page pixels for a gap box in sheet units. */
export function gapCropRect(box, cmPerUnit, scale, { alongCm = 60, acrossCm = 70 } = {}) {
  const x0 = box.x0 * scale, y0 = box.y0 * scale, x1 = box.x1 * scale, y1 = box.y1 * scale;
  const cm = scale / cmPerUnit;
  const horizontal = x1 - x0 >= y1 - y0;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const halfAlong = (horizontal ? x1 - x0 : y1 - y0) / 2 + alongCm * cm, halfAcross = acrossCm * cm;
  const [hw, hh] = horizontal ? [halfAlong, halfAcross] : [halfAcross, halfAlong];
  // integer bounds as PIL's crop(int(...)) takes them
  const left = Math.trunc(cx - hw), top = Math.trunc(cy - hh);
  return { x: left, y: top, w: Math.trunc(cx + hw) - left, h: Math.trunc(cy + hh) - top, rotate: !horizontal };
}

/**
 * Model input [3 * size * size] for one crop of an RGBA page image. Pixels
 * outside the page count as black (PIL crop pads with zeros).
 */
export function cropToTensor(rgba, width, height, rect, size = 128) {
  const { x, y, w, h, rotate } = rect;
  // the turned crop is h wide and w tall: output (u, v) reads source column
  // w-1-v... PIL ROTATE_90 is counter-clockwise: out(u, v) = in(w-1-v, u)
  const outW = rotate ? h : w, outH = rotate ? w : h;
  const grey = (sx, sy) => {
    if (sx < 0 || sy < 0 || sx >= width || sy >= height) return 0;
    const i = (sy * width + sx) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };
  const at = (u, v) => (rotate ? grey(x + w - 1 - v, y + u) : grey(x + u, y + v));
  const plane = size * size, out = new Float32Array(3 * plane);
  for (let oy = 0; oy < size; oy++) {
    const v0 = (oy * outH) / size, v1 = ((oy + 1) * outH) / size;
    for (let ox = 0; ox < size; ox++) {
      const u0 = (ox * outW) / size, u1 = ((ox + 1) * outW) / size;
      // area average over the source cells this output pixel covers
      let sum = 0, wsum = 0;
      for (let v = Math.floor(v0); v < Math.ceil(v1); v++) {
        const wv = Math.min(v + 1, v1) - Math.max(v, v0);
        for (let u = Math.floor(u0); u < Math.ceil(u1); u++) {
          const wu = Math.min(u + 1, u1) - Math.max(u, u0);
          sum += at(u, v) * wu * wv; wsum += wu * wv;
        }
      }
      const g = (wsum ? sum / wsum : 0) / 255;
      const k = oy * size + ox;
      out[k] = out[plane + k] = out[2 * plane + k] = g;
    }
  }
  return out;
}

/**
 * Window probability per gap. page = { rgba, width, height, scale } rendered
 * at config.crop.pxPerCm * cmPerUnit; gaps = boxes in sheet units.
 */
export async function classifyGaps(ort, session, config, page, gaps, cmPerUnit) {
  const size = config.input, windowIndex = Number(Object.keys(config.id2label).find((k) => config.id2label[k] === "window"));
  const out = [];
  for (const g of gaps) {
    const rect = gapCropRect(g, cmPerUnit, page.scale, config.crop);
    const input = new ort.Tensor("float32", cropToTensor(page.rgba, page.width, page.height, rect, size), [1, 3, size, size]);
    const res = await session.run({ [session.inputNames[0]]: input });
    out.push(Number(res[session.outputNames[0]].data[windowIndex]));
  }
  return out;
}
