/* Colour of a white light source from its temperature in kelvin. Pure.
   Lamps and the photo's white balance share lampWhite(), so setting a photo
   to a bulb's temperature makes that bulb's light neutral. */
export const LAMP_KELVIN = Object.freeze({ min: 1800, max: 6500 });

const LUMA = [0.2126, 0.7152, 0.0722];
const luminance = rgb => rgb.reduce((sum, v, i) => sum + v * LUMA[i], 0);

/* Linear sRGB of a black body, brightest channel 1. Kim et al.'s cubic fit of
   the Planckian locus (1667–25000 K). */
export function planckRGB(kelvin) {
  const k = 1000 / Math.max(1667, Math.min(25000, kelvin));
  const x = kelvin <= 4000 ? ((-0.2661239 * k - 0.234358) * k + 0.8776956) * k + 0.17991
    : ((-3.0258469 * k + 2.1070379) * k + 0.2226347) * k + 0.24039;
  const y = kelvin <= 2222 ? ((-1.1063814 * x - 1.3481102) * x + 2.18555832) * x - 0.20219683
    : kelvin <= 4000 ? ((-0.9549476 * x - 1.37418593) * x + 2.09137015) * x - 0.16748867
      : ((3.081758 * x - 5.8733867) * x + 3.75112997) * x - 0.37001483;
  const X = x / y, Z = (1 - x - y) / y;
  const rgb = [3.2404542 * X - 1.5371385 - 0.4985314 * Z, -0.969266 * X + 1.8760108 + 0.041556 * Z,
    0.0556434 * X - 0.2040259 + 1.0572252 * Z].map(v => Math.max(0, v));
  const top = Math.max(...rgb);
  return rgb.map(v => v / top);
}

/* The eye adapts half way to a warm room, so the scene shows every lamp half
   way (in stops) between its true colour and white. Unit luminance. */
export function lampWhite(kelvin) {
  const rgb = planckRGB(kelvin).map(Math.sqrt), y = luminance(rgb);
  return rgb.map(v => v / y);
}

/* The same bulb as an sRGB hex swatch. */
export function kelvinHex(kelvin) {
  return planckRGB(kelvin).reduce((hex, v) =>
    hex * 256 + Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)), 0);
}

/* Channel gains that make light of colour `rgb` neutral without changing its
   brightness; `strength` 0..1 leaves some of the cast. */
export function neutralGains(rgb, strength = 1) {
  const y = luminance(rgb);
  if (!(y > 0)) return [1, 1, 1];
  const gains = rgb.map(v => Math.max(0.25, Math.min(6, y / Math.max(1e-6, v))) ** strength);
  const kept = luminance(rgb.map((v, i) => v * gains[i])) / y;
  return gains.map(v => v / kept);
}
