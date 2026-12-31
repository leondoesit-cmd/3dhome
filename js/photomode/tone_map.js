// Tone-map RGB HDR samples and write opaque RGBA bytes.
//
// Looks: "view" is the 3D view's own curve, so the photo matches what was on
// screen; "natural" is a softer camera-like response whose highlights fade to
// white instead of turning yellow or orange; without a look, the original
// per-channel ACES fit.
const TO_8BIT = new Uint8ClampedArray(4097);
for (let i = 0; i <= 4096; i++) {
  const v = i / 4096;
  TO_8BIT[i] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
}
const encode = (v) => TO_8BIT[v > 0 ? (v < 1 ? (v * 4096 + 0.5) | 0 : 4096) : 0];

// ACES fitted by Stephen Hill, as three's ACESFilmicToneMapping applies it.
const hill = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
function viewRow(src, data, si, di, end, scale, white) {
  const kr = scale * white[0] / 0.6, kg = scale * white[1] / 0.6, kb = scale * white[2] / 0.6;
  for (; di < end; si += 3, di += 4) {
    const r = src[si] * kr, g = src[si + 1] * kg, b = src[si + 2] * kb;
    const x = hill(0.59719 * r + 0.35458 * g + 0.04823 * b);
    const y = hill(0.076 * r + 0.90834 * g + 0.01566 * b);
    const z = hill(0.0284 * r + 0.13383 * g + 0.83777 * b);
    data[di] = encode(1.60475 * x - 0.53108 * y - 0.07367 * z);
    data[di + 1] = encode(-0.10208 * x + 1.10813 * y - 0.00605 * z);
    data[di + 2] = encode(-0.00327 * x - 0.07276 * y + 1.07602 * z);
    data[di + 3] = 255;
  }
}

// AgX (Troy Sobotka), with Benjamin Wrensch's polynomial for its curve, and
// a mild contrast and saturation grade on top.
const CURVE = new Float32Array(4097);
for (let i = 0; i <= 4096; i++) {
  const x = i / 4096, x2 = x * x, x4 = x2 * x2;
  const v = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  CURVE[i] = Math.pow(Math.max(0, v), 1.18);
}
function agx(v) {
  const t = (Math.log2(v > 1e-10 ? v : 1e-10) + 12.47393) / 16.5;
  return CURVE[t > 0 ? (t < 1 ? (t * 4096) | 0 : 4096) : 0];
}
function naturalRow(src, data, si, di, end, scale, white) {
  const kr = scale * white[0], kg = scale * white[1], kb = scale * white[2];
  for (; di < end; si += 3, di += 4) {
    const r = src[si] * kr, g = src[si + 1] * kg, b = src[si + 2] * kb;
    let x = agx(0.842479 * r + 0.0784336 * g + 0.0792237 * b);
    let y = agx(0.0423283 * r + 0.8784686 * g + 0.0791661 * b);
    let z = agx(0.0423757 * r + 0.0784336 * g + 0.8791430 * b);
    const l = 0.2126 * x + 0.7152 * y + 0.0722 * z;
    x = l + 1.2 * (x - l);
    y = l + 1.2 * (y - l);
    z = l + 1.2 * (z - l);
    const c0 = 1.1968790 * x - 0.0980209 * y - 0.0990297 * z;
    const c1 = -0.0528969 * x + 1.1519031 * y - 0.0989612 * z;
    const c2 = -0.0529716 * x - 0.0980435 * y + 1.1510737 * z;
    // the curve is already display-encoded
    data[di] = c0 * 255 + 0.5;
    data[di + 1] = c1 * 255 + 0.5;
    data[di + 2] = c2 * 255 + 0.5;
    data[di + 3] = 255;
  }
}

const NEUTRAL = [1, 1, 1];

/* `white` is a gain per channel: the photo's white balance. */
function toneMapRows(src, data, width, y0, y1, scale, look, white = NEUTRAL) {
  if (look === "view" || look === "natural") {
    const row = look === "view" ? viewRow : naturalRow;
    row(src, data, y0 * width * 3, y0 * width * 4, y1 * width * 4, scale, white);
    return;
  }
  const gamma = 1 / 2.2;
  const end = y1 * width;
  for (let pixel = y0 * width; pixel < end; pixel++) {
    const si = pixel * 3;
    const di = pixel * 4;
    for (let channel = 0; channel < 3; channel++) {
      const x = src[si + channel] * scale * white[channel];
      const r = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
      const clamped = r < 0 ? 0 : r > 1 ? 1 : r;
      data[di + channel] = (255 * Math.pow(clamped, gamma)) | 0;
    }
    data[di + 3] = 255;
  }
}

/* The two looks once more in full precision, for a 16-bit file: a Uint16Array
   of RGB, or RGBA with `cover` (0..1 a pixel). */
const srgb = v => v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
const to16 = v => v > 0 ? v < 1 ? Math.round(v * 65535) : 65535 : 0;
function smoothAgx(v) {
  const x = Math.max(0, Math.min(1, (Math.log2(v > 1e-10 ? v : 1e-10) + 12.47393) / 16.5)), x2 = x * x, x4 = x2 * x2;
  return Math.pow(Math.max(0, 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232), 1.18);
}
function toneMap16(src, scale, look, white = NEUTRAL, cover = null) {
  const pixels = src.length / 3, channels = cover ? 4 : 3, out = new Uint16Array(pixels * channels);
  const natural = look === "natural", k = natural ? scale : scale / 0.6;
  for (let p = 0, si = 0, di = 0; p < pixels; p++, si += 3, di += channels) {
    const r = src[si] * k * white[0], g = src[si + 1] * k * white[1], b = src[si + 2] * k * white[2];
    if (natural) {
      let x = smoothAgx(0.842479 * r + 0.0784336 * g + 0.0792237 * b);
      let y = smoothAgx(0.0423283 * r + 0.8784686 * g + 0.0791661 * b);
      let z = smoothAgx(0.0423757 * r + 0.0784336 * g + 0.8791430 * b);
      const l = 0.2126 * x + 0.7152 * y + 0.0722 * z;
      x = l + 1.2 * (x - l);
      y = l + 1.2 * (y - l);
      z = l + 1.2 * (z - l);
      out[di] = to16(1.1968790 * x - 0.0980209 * y - 0.0990297 * z);
      out[di + 1] = to16(-0.0528969 * x + 1.1519031 * y - 0.0989612 * z);
      out[di + 2] = to16(-0.0529716 * x - 0.0980435 * y + 1.1510737 * z);
    } else {
      const x = hill(0.59719 * r + 0.35458 * g + 0.04823 * b);
      const y = hill(0.076 * r + 0.90834 * g + 0.01566 * b);
      const z = hill(0.0284 * r + 0.13383 * g + 0.83777 * b);
      out[di] = to16(srgb(1.60475 * x - 0.53108 * y - 0.07367 * z));
      out[di + 1] = to16(srgb(-0.10208 * x + 1.10813 * y - 0.00605 * z));
      out[di + 2] = to16(srgb(-0.00327 * x - 0.07276 * y + 1.07602 * z));
    }
    if (cover) out[di + 3] = to16(cover[p]);
  }
  return out;
}

export { toneMap16, toneMapRows };
