// Canvas glue for straightening phone photos of floor plans (tilt, skew and
// keystone) before automatic import or manual tracing. The measuring and
// warping math lives in core/blueprint_rectify.js and runs in Node tests.
import { planRectification, scaleRectification, warpImage } from './core/blueprint_rectify.js';

export const STRAIGHTENED_WARNING = 'The photo was straightened (tilt and perspective corrected) before tracing; check overall proportions against a printed dimension.';

// Measured on a ≤1000 px copy, applied to the full canvas. Returns the input
// canvas when it is already straight; otherwise a new canvas marked with
// `straightened`. A larger copy of the same picture (canvas.ocrSource, read
// by the text OCR) gets the same correction and stays on the result.
export function straightenCanvas(canvas) {
  const f = Math.min(1, 1000 / Math.max(canvas.width, canvas.height));
  const small = document.createElement('canvas');
  small.width = Math.round(canvas.width * f); small.height = Math.round(canvas.height * f);
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(canvas, 0, 0, small.width, small.height);
  const measured = planRectification(sctx.getImageData(0, 0, small.width, small.height));
  if (!measured) return canvas;
  const warp = (from) => {
    const rect = scaleRectification(measured, from.width / small.width);
    const warped = warpImage(from.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, from.width, from.height), rect);
    const to = document.createElement('canvas');
    to.width = warped.width; to.height = warped.height;
    to.getContext('2d', { willReadFrequently: true }).putImageData(new ImageData(warped.data, warped.width, warped.height), 0, 0);
    return { to, rect };
  };
  const { to: out, rect } = warp(canvas);
  out.straightened = { maxMove: rect.maxMove };
  if (canvas.ocrSource) out.ocrSource = warp(canvas.ocrSource).to;
  return out;
}
