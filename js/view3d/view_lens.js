/* The 3D camera's lens: field of view, and the aperture and focus Photo mode
   traces with. No three and no imports, so the pure camera-view code and Node
   tests can read it. Focal lengths are full-frame millimetres over the 24 mm
   picture height; distances are centimetres. */
export const DEFAULT_FOV = 45;
export const LENS_MM = Object.freeze({ min: 14, max: 85 });
export const F_STOPS = Object.freeze([1.4, 2, 2.8, 4, 5.6, 8, 11]);

const lens = { fov: DEFAULT_FOV, aperture: 0, focus: null };

export const mmToFov = mm => Math.atan(12 / mm) * 360 / Math.PI;
export const fovToMm = fov => 12 / Math.tan(fov * Math.PI / 360);
export const lensFov = () => lens.fov;

/* A usable lens from anything: a saved view, an imported file. Aperture 0 is
   "everything sharp"; focus null is "whatever the middle of the frame shows". */
export function normalizeLens(raw) {
  const fov = Number(raw?.fov), aperture = Number(raw?.aperture), focus = raw?.focus;
  return {
    fov: Number.isFinite(fov) && fov > 0 ? Math.max(mmToFov(LENS_MM.max), Math.min(mmToFov(LENS_MM.min), fov)) : DEFAULT_FOV,
    aperture: F_STOPS.includes(aperture) ? aperture : 0,
    focus: Number.isFinite(focus) && focus > 0 ? Math.max(10, Math.min(20000, focus)) : null,
  };
}

export const currentLens = () => ({ ...lens });
export function setLens(change) {
  return Object.assign(lens, normalizeLens({ ...lens, ...change }));
}

/* Radius of the lens opening in centimetres. */
export const apertureRadius = ({ fov, aperture }) => aperture > 0 ? fovToMm(fov) / (2 * aperture) / 10 : 0;
