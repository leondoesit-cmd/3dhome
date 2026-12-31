// Reading a traced frame the way a camera does: metering, white balance and
// the cut-out of a transparent background. Pure functions over the buffers.
import { lampWhite, neutralGains } from "../color_temperature.js";

var METER_KEY = Math.log2(0.3); // average scene radiance of a well exposed room

/* What a camera's light meter does: read the frame's average on a log scale,
   ignoring the few very bright and very dark spots, and lift it most of the
   way to a normally exposed interior. An evening room stays an evening room.
   Pixels a transparent background left empty are no part of the picture. */
export function meterFrame(src, cover) {
  var step = Math.max(1, Math.floor(src.length / 3 / 20000)) * 3, logs = [];
  for (var i = 0; i < src.length; i += step) {
    if (cover && cover[i / 3] < 0.5) continue;
    logs.push(Math.log2(Math.max(1e-4, 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2])));
  }
  if (!logs.length) return 1;
  logs.sort(function (a, b) { return a - b; });
  var from = Math.floor(logs.length * 0.1), to = Math.ceil(logs.length * 0.9), sum = 0;
  for (i = from; i < to; i++) sum += logs[i];
  var ev = (METER_KEY - sum / Math.max(1, to - from)) * 0.75;
  return Math.pow(2, Math.max(-1.5, Math.min(2.5, ev)));
}

/* The colour of the light in a frame. A camera has to guess it from the
   picture and turns a room of oak floors blue; here the surface colours are
   known, so what is left after dividing them out is the light itself. */
export function frameLight(src, alb, nrm) {
  var step = Math.max(1, Math.floor(src.length / 3 / 20000)) * 3, sum = [0, 0, 0], n = 0;
  for (var i = 0; i < src.length; i += step) {
    if (Math.abs(nrm[i]) + Math.abs(nrm[i + 1]) + Math.abs(nrm[i + 2]) < 0.3) continue; // sky
    if (Math.min(alb[i], alb[i + 1], alb[i + 2]) < 0.08) continue; // too dark to tell
    var r = src[i] / alb[i], g = src[i + 1] / alb[i + 1], b = src[i + 2] / alb[i + 2];
    if (!(r > 1e-4 && g > 1e-4 && b > 1e-4)) continue;
    sum[0] += Math.log(r);
    sum[1] += Math.log(g);
    sum[2] += Math.log(b);
    n++;
  }
  return n ? sum.map(function (v) { return Math.exp(v / n); }) : null;
}

/* Channel gains for a white balance setting: "auto" removes most of the
   light's cast, as cameras do, and keeps a hint of the evening. */
export function whiteGains(mode, kelvin, frame) {
  if (mode === "kelvin") return neutralGains(lampWhite(kelvin));
  var light = mode === "auto" && frame ? frameLight(frame.src, frame.alb, frame.nrm) : null;
  return light ? neutralGains(light, 0.85) : [1, 1, 1];
}

/* With a transparent background a pixel holds only the light of the part that
   is covered. Its own colour is that light spread over the part. */
export function uncover(src, cover) {
  var out = new Float32Array(src.length);
  for (var p = 0, i = 0; p < cover.length; p++, i += 3) {
    var k = cover[p] > 1e-3 ? 1 / cover[p] : 0;
    out[i] = src[i] * k;
    out[i + 1] = src[i + 1] * k;
    out[i + 2] = src[i + 2] * k;
  }
  return out;
}
