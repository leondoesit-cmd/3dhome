/* Exploded-view video: the timing of the animation, the choice of container and
   the recording loop. No editor and no three.js here: the caller draws a frame
   for a progress of 0 (assembled) to 1 (fully exploded). */

import { applyExplodedProgress } from "../cad_exploded_view.js";

export const VIDEO_MOTIONS = ["explode", "collapse", "both"];
export const VIDEO_SIZES = { small: [640, 360], hd: [1280, 720], fullhd: [1920, 1080], square: [1080, 1080], portrait: [1080, 1920] };
export const VIDEO_SECONDS = { min: 1, max: 120 };
// VP8 first: the VP9 encoder can take over a second to start on a busy computer,
// and a short film then came out without a single picture.
const TYPES = ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm", "video/mp4"];

/** The best recordable type, or "" where the browser can record none. */
export function videoType(env = globalThis) {
  const Recorder = env.MediaRecorder, canvas = env.HTMLCanvasElement;
  if (typeof Recorder !== "function" || typeof Recorder.isTypeSupported !== "function" || !canvas?.prototype?.captureStream) return "";
  return TYPES.find(type => Recorder.isTypeSupported(type)) || "";
}

/* The film opens and closes on a still, so a viewer sees both end states:
   up to 0.6 s each, never more than a tenth of a short clip. */
export function videoProgress(motion, seconds, at) {
  const still = Math.min(.6, seconds / 10), travel = seconds - still * (motion === "both" ? 3 : 2);
  const ramp = time => Math.max(0, Math.min(1, time));
  if (motion === "both") {
    const half = travel / 2;
    return at < still * 1.5 + half ? ramp((at - still) / half) : 1 - ramp((at - still * 2 - half) / half);
  }
  const progress = ramp((at - still) / travel);
  return motion === "collapse" ? 1 - progress : progress;
}

/** Moves the drawn component groups to `progress` of the saved steps. */
export function poseExplodedGroup(group, assembly, viewId, progress, transformOf) {
  applyExplodedProgress(assembly, viewId, progress);
  group?.traverse(object => {
    const component = object._cadExplodeComponent;
    if (component) {
      const at = transformOf(component), off = component.explodedOffset;
      object.position.set(at.x + (off?.x || 0), at.y + (off?.y || 0), at.z + (off?.z || 0));
    }
    // Leader lines and interference marks belong to a finished pose.
    if (object.userData.cadExplodeLine || object.userData.cadInterference !== undefined) object.visible = false;
  });
}

/* How far the camera must stand so a box fills the picture from this exact
   direction. (Zoom to Fit uses the box's sphere, which leaves a film half empty.) */
export function boxFitDistance(box, { az, el, fov, aspect, margin = 1.12 }) {
  const up = Math.tan(fov * Math.PI / 360) / margin, across = up * aspect;
  const half = ["x", "y", "z"].map(axis => (box[axis + "1"] - box[axis + "0"]) / 2);
  const toCamera = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)], right = [Math.cos(az), 0, -Math.sin(az)];
  const top = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)];
  let distance = 0;
  for (let corner = 0; corner < 8; corner++) {
    const point = half.map((size, i) => corner >> i & 1 ? size : -size), along = axis => point.reduce((sum, value, i) => sum + value * axis[i], 0);
    distance = Math.max(distance, along(toCamera) + Math.max(Math.abs(along(right)) / across, Math.abs(along(top)) / up));
  }
  return distance;
}

/* Records in real time, because MediaRecorder stamps frames by the clock: a
   slow computer gives fewer frames, not a longer film. Resolves to the finished
   Blob, or null when `signal` was aborted. The canvas is the finished picture. */
export async function recordVideo({ canvas, draw, motion, seconds, type, fps = 30, bitsPerSecond, signal, prepare, onProgress = () => {}, env = globalThis }) {
  const now = env.now || (() => performance.now()), wait = env.wait || (ms => new Promise(done => setTimeout(done, ms)));
  draw(videoProgress(motion, seconds, 0));
  await prepare?.();   // shaders and buffers for the new size, before the clock runs
  const stream = canvas.captureStream(fps), chunks = [];
  let recorder = null, failure = null;
  try {
    const options = { mimeType: type, videoBitsPerSecond: bitsPerSecond || Math.round(canvas.width * canvas.height * fps * .12) };
    // The first encoder of a page may need a second to load, and that second
    // would be a still at the start of the film. An empty recording takes it.
    const warm = new env.MediaRecorder(stream, options), ready = new Promise(done => { warm.onstart = done; });
    warm.start();
    await Promise.race([ready, wait(1500)]);
    if (warm.state !== "inactive") warm.stop();
    recorder = new env.MediaRecorder(stream, options);
    const stopped = new Promise(done => { recorder.onstop = done; });
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = event => { failure = event.error || new Error("The recorder stopped"); };
    const started = new Promise(done => { recorder.onstart = done; });
    recorder.start();
    await Promise.race([started, wait(1500)]);
    const start = now();
    for (let frame = 1; !signal?.aborted && !failure; frame++) {
      const at = Math.min(seconds, (now() - start) / 1000);
      draw(videoProgress(motion, seconds, at));
      onProgress(at / seconds);
      if (at >= seconds) break;
      await wait(Math.max(4, Math.min(1000, frame * 1000 / fps - (now() - start))));
    }
    if (!signal?.aborted && !failure) await wait(120);   // the last picture is still on its way to the encoder
    if (recorder.state !== "inactive") { recorder.stop(); await stopped; }
    if (failure) throw failure;
    return signal?.aborted ? null : new Blob(chunks, { type: recorder.mimeType || type });
  } finally {
    if (recorder && recorder.state !== "inactive") try { recorder.stop(); } catch { /* already failing */ }
    stream.getTracks().forEach(track => track.stop());
  }
}

/* Browsers write live WebM without a length, so players show no duration and
   cannot seek. Adds the Duration element to the Info block; any layout it does
   not recognise comes back unchanged. */
export function withWebmDuration(bytes, milliseconds) {
  const find = (id, from, to) => { for (let i = from; i <= to - id.length; i++) if (id.every((byte, k) => bytes[i + k] === byte)) return i; return -1; };
  const limit = Math.min(bytes.length, 4096), info = find([0x15, 0x49, 0xA9, 0x66], 0, limit);
  if (info < 0 || find([0x11, 0x4D, 0x9B, 0x74], 0, info) >= 0) return bytes;   // a SeekHead holds offsets that would move
  const sizeAt = info + 4, width = Math.clz32(bytes[sizeAt]) - 23;
  if (width < 1 || width > 8) return bytes;
  let size = bytes[sizeAt] & (0xFF >> width);
  for (let i = 1; i < width; i++) size = size * 256 + bytes[sizeAt + i];
  const body = sizeAt + width, end = body + size;
  if (end > bytes.length || find([0x44, 0x89], body, end) >= 0) return bytes;
  // TimecodeScale defaults to one millisecond, which every browser writes too.
  const scale = find([0x2A, 0xD7, 0xB1, 0x83, 0x0F, 0x42, 0x40], body, end);
  if (scale < 0) return bytes;
  const added = new Uint8Array(11), next = size + added.length;
  added.set([0x44, 0x89, 0x88]);
  new DataView(added.buffer).setFloat64(3, milliseconds);
  const header = new Uint8Array(8);
  header[0] = 0x01;
  for (let i = 7, left = next; i > 0; i--, left = Math.floor(left / 256)) header[i] = left % 256;
  const out = new Uint8Array(bytes.length - width + 8 + added.length);
  out.set(bytes.subarray(0, sizeAt));
  out.set(header, sizeAt);
  out.set(bytes.subarray(body, end), sizeAt + 8);
  out.set(added, sizeAt + 8 + size);
  out.set(bytes.subarray(end), sizeAt + 8 + next);
  return out;
}
