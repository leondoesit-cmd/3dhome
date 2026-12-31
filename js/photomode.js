// Photo mode: progressive path-traced rendering of the current 3D view in a worker pool.
// Keeps the live camera framing by default and renders up to 1440p. The traced
// frame is then developed like a photograph (js/photo_denoise.js, tone_map.js):
// noise filter, lens glow, metered exposure, white balance and a film look.
// The screen itself is js/photomode/panel.js.
import { ensureBuilt, extractPTScene, getNavigationView, has3D, init3D, restoreNavigationView, snapshot3D } from "./view3d.js";
import { cameraViews } from "./camera_views.js";
import { mountViewList, recallView } from "./camera_views_ui.js";
import { asLengthInput, fmtLenText, parseLen, unitLabel } from "./display_units.js";
import { switchFloorAndWait } from "./floors.js";
import { getLang, t } from "./i18n.js";
import { photoText } from "./photo_strings.js";
import { keepAwake, renderViews } from "./photomode/batch.js";
import { meterFrame, uncover, whiteGains } from "./photomode/develop.js";
import { encodePng16, photoFileName, storedZip } from "./photomode/files.js";
import { RES, buildPanel } from "./photomode/panel.js";
import { toneMap16, toneMapRows } from "./photomode/tone_map.js";
import { S } from "./state.js";
import { download, flash } from "./ui.js";
import { mountSunControls, setHour, unmountSunControls } from "./ui/sun_controls.js";
import { applyLens } from "./view3d/gizmo_env.js";
import { photoCamera, photoSurfaceAt } from "./view3d/photo_scene.js";
import { apertureRadius, currentLens, fovToMm, mmToFov } from "./view3d/view_lens.js";

var DN_FIRST = 4, // passes before the first denoised preview
  DN_GROWTH = 1.6; // then again each time the samples grow by this factor, and at completion
var GLOW = 0.05; // share of the light a lens spreads around bright spots
var RAW_MS = 350; // cooldown after a raw repaint before a worker pass can repaint

var overlay = null,
  ui = null, // the panel's elements (js/photomode/panel.js)
  canvas = null,
  ctx = null,
  img = null,
  qSel = null,
  aspectSel = null,
  progEl = null,
  dnEl = null,
  sppEl = null,
  exEl = null,
  renderBtn = null,
  stopBtn = null,
  lookEl = null,
  autoEl = null,
  glowEl = null,
  balanceEl = null;
var workers = [],
  renderGeneration = 0,
  running = false,
  W = 0,
  H = 0,
  exposure = 1,
  targetSpp = 0,
  startT = 0,
  endT = 0,
  bandPass = {},
  doneCount = 0;
var hdr = null,
  alb = null,
  nrm = null,
  vr = null,
  cover = null, // how much of each pixel the model fills, with a transparent background
  meter = 1, // automatic exposure, over the scene's own
  lastDN = 0,
  denoiseWorker = null,
  denoisePending = false,
  shown = null, // the frame on screen before tone mapping
  shot = null, // the camera that took it
  rawPaintEnd = 0,
  waiting = null, // resolves once the photo being traced is finished, or given up
  batch = null, // { stopped } while saved views render one after another
  picked = new Set(),
  previewTimer = 0,
  release = null, // undoes what the open panel subscribed to
  opened = null, // what closing puts back: lens, focus
  panelLang = "";

function settleRender(done) {
  var resolve = waiting;
  waiting = null;
  if (resolve) resolve(done);
}

/* ---- the panel ---- */

function buildOverlay() {
  if (overlay) {
    release();
    overlay.remove();
  }
  ui = buildPanel();
  panelLang = getLang();
  ({ overlay, canvas } = ui);
  [qSel, aspectSel, sppEl, dnEl, exEl] = [ui.size, ui.shape, ui.samples, ui.denoise, ui.brightness];
  [lookEl, autoEl, glowEl, balanceEl] = [ui.look, ui.auto, ui.glow, ui.balance];
  [progEl, renderBtn, stopBtn] = [ui.status, ui.render, ui.stop];
  document.getElementById("view-3d").appendChild(overlay);
  var dropList = mountViewList(ui.viewList, { picked, onPick: syncBatch });
  mountSunControls(ui.sun);
  release = function () {
    dropList();
    unmountSunControls(ui.sun);
  };
  wirePanel();
}

function wirePanel() {
  // finishing choices re-develop the traced frame, never re-trace it
  exEl.addEventListener("input", function () { if (shown) paintRows(shown, 0, H); });
  ui.kelvin.addEventListener("input", function () { if (shown) paintRows(shown, 0, H); });
  [lookEl, autoEl, balanceEl].forEach(function (control) {
    control.addEventListener("change", function () {
      syncPanel();
      if (shown) paintRows(shown, 0, H);
    });
  });
  [glowEl, dnEl].forEach(function (control) {
    control.addEventListener("change", function () { paintAll(true); });
  });
  // these are traced: they take effect with the next render
  [qSel, sppEl, ui.straight, ui.transparent].forEach(function (control) { control.addEventListener("change", settingChanged); });
  aspectSel.addEventListener("change", function () { shown ? settingChanged() : fitPreview(); });
  // and these change what the 3D view shows, so the framing comes back
  ui.hour.addEventListener("input", function () { setHour(ui.hour.valueAsNumber); });
  ui.focal.addEventListener("input", function () {
    applyLens({ fov: mmToFov(ui.focal.valueAsNumber) });
    showPreview();
  });
  ui.aperture.addEventListener("change", function () {
    applyLens({ aperture: Number(ui.aperture.value) });
    syncPanel();
    settingChanged();
  });
  ui.focus.addEventListener("change", function () {
    var cm = parseLen(ui.focus.value);
    setFocus(cm > 0 ? cm : null);
  });
  ui.focusReset.addEventListener("click", function () { setFocus(null); });
  ui.frame.addEventListener("click", focusOnClick);
  renderBtn.addEventListener("click", start);
  stopBtn.addEventListener("click", finishEarly);
  ui.save.addEventListener("click", savePhoto);
  ui.batch.addEventListener("click", function () { batch ? stopBatch() : renderPicked(); });
  ui.close.addEventListener("click", closePhotoMode);
  overlay.addEventListener("keydown", function (e) {
    // the planner's one-letter tools must not act on the plan behind the photo
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
    if (e.key === "Escape") closePhotoMode();
  });
}

/* Controls that follow the lens, the hour or another control. */
function syncPanel() {
  var lens = currentLens(), blur = lens.aperture > 0;
  ui.focal.value = fovToMm(lens.fov);
  ui.focal.showValue();
  ui.hour.value = S.hour;
  ui.hour.showValue();
  ui.aperture.value = String(lens.aperture);
  ui.focusRow.hidden = !blur;
  ui.focusReset.hidden = lens.focus == null;
  ui.frame.classList.toggle("focusing", blur);
  asLengthInput(ui.focus, lens.focus);
  ui.focus.placeholder = photoText("focusAuto");
  ui.focus.previousSibling.textContent = photoText("focus") + " (" + unitLabel() + ")";
  if (!blur || lens.focus == null) ui.mark.hidden = true;
  ui.kelvin.parentElement.hidden = balanceEl.value !== "kelvin";
  ui.save.disabled = !shown || running;
}

function syncBatch() {
  var n = picked.size;
  ui.batch.disabled = !batch && !n;
  ui.batch.textContent = batch ? photoText("batchCancel") : n === 1 ? photoText("batchOne") : photoText("batchRun", { n });
  ui.batch.hidden = !batch && !n;
  ui.batchNote.hidden = !n;
  ui.panel.classList.toggle("batching", !!batch);
  lockScene();
}

/* A photo being traced belongs to the camera and sun it started with. */
function lockScene() {
  ui.panel.querySelectorAll("fieldset").forEach(function (set) { set.disabled = !!batch || (running && !!set.dataset.scene); });
  ui.viewList.inert = !!batch || running;
  renderBtn.disabled = !!batch;
}

function settingChanged() {
  if (shown && !running) progEl.textContent = photoText("stale");
}

/* ---- framing preview: the 3D view itself, in the photo's shape ---- */

function photoAspect(live) {
  var aspect = parseFloat(aspectSel.value);
  if (!(aspect > 0)) aspect = live || 16 / 9;
  // Bad or stale layout values should never create an enormous canvas. This
  // still covers portrait through ultrawide viewports without changing framing.
  return Math.max(0.4, Math.min(3, aspect));
}

function fitPreview() {
  var live = photoCamera(false).aspect, aspect = photoAspect(live);
  ui.frame.style.setProperty("--photo-aspect", aspect);
  // same height either way: a narrow photo crops the view, a wide one sees past it
  ui.preview.style.objectFit = aspect > live ? "contain" : "cover";
}

function showPreview() {
  if (!ui || !isPhotoOpen() || batch || running) return;
  hdr = shown = shot = null;
  ui.mark.hidden = true;
  overlay.classList.remove("developed");
  renderBtn.textContent = t("p_render");
  progEl.textContent = photoText("ready");
  ui.bar.value = 0;
  syncPanel();
  fitPreview();
  clearTimeout(previewTimer);
  // after the hour or the pose settles: the picture is read back from the GPU
  previewTimer = setTimeout(function () {
    ensureBuilt();
    snapshot3D().then(function (url) { if (url && !shown && isPhotoOpen()) ui.preview.src = url; });
  }, 180);
}

/* ---- focus ---- */

function setFocus(cm) {
  applyLens({ focus: cm && Math.round(cm) });
  syncPanel();
  settingChanged();
}
/* How far in front of the photo's camera a point stands, square to the picture. */
function depthOf(point, camera) {
  return point.reduce(function (sum, v, i) { return sum + (v - camera.pos[i]) * camera.fwd[i]; }, 0);
}
function focusOnClick(event) {
  if (batch || running || !(currentLens().aperture > 0)) return;
  var box = ui.frame.getBoundingClientRect();
  var u = (event.clientX - box.left) / box.width, v = (event.clientY - box.top) / box.height;
  var point = photoSurfaceAt(shot || photoCamera(false), box.width / box.height, u * 2 - 1, 1 - v * 2);
  var depth = point && depthOf(point, photoCamera(ui.straight.checked));
  if (!(depth > 0)) {
    progEl.textContent = photoText("focusNone");
    return;
  }
  setFocus(depth);
  ui.mark.style.left = u * 100 + "%";
  ui.mark.style.top = v * 100 + "%";
  ui.mark.hidden = false;
  progEl.textContent = photoText("focusSet", { d: fmtLenText(currentLens().focus) }) + (shown ? ". " + photoText("stale") : "");
}
/* Open the camera's aperture and focus it: on the chosen distance, or on what
   stands in the middle of the picture. */
function focusCamera(camera, aspect) {
  var lens = currentLens();
  if (!(lens.aperture > 0)) return;
  var middle = lens.focus == null ? photoSurfaceAt(camera, aspect, 0, 0) : null;
  camera.lensRadius = apertureRadius(lens);
  camera.focus = lens.focus ?? Math.max(10, middle ? depthOf(middle, camera) : 400);
}

/* ---- tracing ---- */

function stopWorkers() {
  renderGeneration++;
  stopDenoise();
  workers.forEach(function (w) {
    try {
      w.postMessage({ type: "stop" });
    } catch (e) {}
    try {
      w.terminate();
    } catch (e) {}
  });
  workers = [];
  setRunning(false);
}

function setRunning(on) {
  if (running && !on) endT = performance.now();
  running = on;
  if (stopBtn) stopBtn.style.display = on ? "" : "none";
  if (ui) {
    lockScene();
    ui.save.disabled = on || !shown;
  }
}

/* keep what has been traced so far and develop it as the final photo */
function finishEarly() {
  if (!running) return;
  var reached = minPass();
  stopWorkers();
  targetSpp = reached;
  if (hdr && reached > 0) paintAll(true);
  else {
    settleRender(false);
    showPreview(); // nothing to develop yet: back to the framing
  }
}

/* user brightness multiplier over the scene exposure, 0.2..2.5 */
function brightness() {
  return exEl ? (parseInt(exEl.value, 10) || 100) / 100 : 1;
}

/* The frame's light and how the settings expose, balance and grade it */
function grade(frame) {
  var src = cover ? uncover(frame, cover) : frame;
  // rows not traced yet are black: metering them would flash the first repaint
  var whole = minPass() > 0;
  if (autoEl) meter = whole && autoEl.checked ? meterFrame(src, cover) : 1;
  return {
    src, scale: exposure * brightness() * meter, look: lookEl ? lookEl.value : undefined,
    white: balanceEl ? whiteGains(balanceEl.value, ui.kelvin.valueAsNumber, whole ? { src: frame, alb, nrm } : null) : undefined,
  };
}

/* tone map a row range from the given HDR buffer into the canvas */
function paintRows(frame, y0, y1) {
  shown = frame;
  var g = grade(frame);
  toneMapRows(g.src, img.data, W, y0, y1, g.scale, g.look, g.white);
  if (cover) for (var p = y0 * W; p < y1 * W; p++) img.data[p * 4 + 3] = cover[p] * 255 + 0.5;
  ctx.putImageData(img, 0, 0, 0, y0, W, y1 - y0);
}

function paintRaw() {
  paintRows(hdr, 0, H);
  rawPaintEnd = performance.now();
}

function minPass() {
  var m = 1e9;
  for (var k in bandPass) if (bandPass[k] < m) m = bandPass[k];
  return m === 1e9 ? 0 : m;
}

/* user-selected denoise strength, 0..1 */
function dnStrength() {
  return dnEl ? (parseInt(dnEl.value, 10) || 0) / 100 : 0;
}

function glowAmount() {
  // a glow has nothing to fall on where the background is cut away
  return glowEl && glowEl.checked && !cover ? GLOW : 0;
}

function progressText() {
  if (ui) ui.bar.value = running ? minPass() / targetSpp : 1;
  var mp = minPass(),
    ms = (running ? performance.now() : endT || performance.now()) - startT,
    secs = (ms / 1000).toFixed(0);
  if (!running) return t("p_done", { spp: targetSpp, s: secs });
  var text = t("p_samples", { mp: mp, spp: targetSpp, s: secs });
  if (mp > 2 && mp < targetSpp) text += " · " + t("p_left", { s: Math.ceil((ms / mp) * (targetSpp - mp) / 1000) });
  return text;
}

function stopDenoise() {
  if (denoiseWorker) denoiseWorker.terminate();
  denoiseWorker = null;
  denoisePending = false;
}

/* the last development of a finished trace: the photo is ready */
function photoReady() {
  if (running) return;
  if (ui) ui.save.disabled = !shown;
  settleRender(true);
}

function paintAll(denoiseWanted) {
  if (!hdr) return;
  var develop = denoiseWanted && minPass() > 0;
  // measured noise sets how much the filter does, so it needs no fading out
  var amount = develop ? dnStrength() : 0, glow = develop ? glowAmount() : 0;
  if (!amount && !glow) {
    stopDenoise();
    paintRaw();
    progEl.textContent = progressText();
    photoReady();
    return;
  }
  if (denoiseWorker) {
    denoisePending = true;
    return;
  }
  progEl.textContent = t("p_denoising", { keep: progEl.textContent });
  var worker = new Worker("js/photo_denoise.js");
  denoiseWorker = worker;
  worker.onmessage = function (event) {
    if (worker !== denoiseWorker) return;
    var pending = denoisePending;
    stopDenoise();
    paintRows(event.data, 0, H);
    progEl.textContent = progressText();
    if (pending) paintAll(true);
    else photoReady();
  };
  worker.onerror = function (err) {
    if (worker !== denoiseWorker) return;
    stopDenoise();
    paintRaw();
    progEl.textContent = t("p_errWorker", { msg: err.message || "" });
    photoReady(); // without the filter, but a photo
  };
  // Structured clone takes a consistent snapshot while the trace workers
  // continue filling the live frame. Only one snapshot is in flight.
  worker.postMessage(amount ? { W, H, hdr, alb, nrm, vr, amount, glow } : { W, H, hdr, amount, glow });
}

function start() {
  settleRender(false);
  stopWorkers();
  var generation = renderGeneration;
  var transparent = !!ui && ui.transparent.checked;
  var scene = extractPTScene({ straight: !ui || ui.straight.checked, transparent });
  if (!scene) {
    progEl.textContent = t("f_no3d");
    return;
  }
  if (renderBtn) renderBtn.textContent = t("p_restart");
  exposure = scene.exposure || 1;
  var q = RES[qSel.value] || RES["1080"];
  var aspect = photoAspect(scene.camera.aspect);
  focusCamera(scene.camera, aspect);
  shot = scene.camera;
  H = q.h;
  W = Math.max(1, Math.round(H * aspect));
  canvas.width = W;
  canvas.height = H;
  ctx = canvas.getContext("2d");
  img = ctx.createImageData(W, H);
  for (var i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  ctx.putImageData(img, 0, 0);
  hdr = new Float32Array(W * H * 3);
  alb = new Float32Array(W * H * 3);
  nrm = new Float32Array(W * H * 3);
  vr = new Float32Array(W * H);
  cover = transparent ? new Float32Array(W * H) : null;
  shown = null;
  if (ui) {
    clearTimeout(previewTimer);
    overlay.classList.add("developed");
    overlay.classList.toggle("cutout", transparent);
    ui.frame.style.setProperty("--photo-aspect", W / H);
  }
  targetSpp = parseInt(sppEl.value, 10) || 120;
  doneCount = 0;
  lastDN = 0;
  rawPaintEnd = 0;
  startT = performance.now();
  setRunning(true);
  progEl.textContent = t("p_prep");
  // one worker per available core; interleaved rows -> naturally load-balanced across cores
  var n = Math.max(2, Math.min(16, (navigator.hardwareConcurrency || 4) - 1));
  n = Math.min(n, H);
  bandPass = new Uint32Array(n);
  function scatter(dst, src, y0, step, nRows, size) {
    var row = W * (size || 3);
    for (var k = 0; k < nRows; k++) dst.set(src.subarray(k * row, (k + 1) * row), (y0 + k * step) * row);
  }
  // The first worker packs the geometry and builds its search tree once; the
  // others take the finished arrays instead of each repeating that work.
  function traceWith(packed) {
    var shell = Object.assign({}, scene, { prims: [] });
    workers.forEach(function (worker, w) {
      worker.postMessage({
        type: "start", scene: shell, packed: packed, W: W, H: H, y0: w, step: n,
        nRows: Math.floor((H - 1 - w) / n) + 1, seed: 1234 + w * 7919, maxSpp: targetSpp,
      });
    });
  }
  for (var w = 0; w < n; w++) {
    var wk = new Worker("js/pt-worker.js");
    wk.onmessage = function (e) {
      if (generation !== renderGeneration) return;
      var d = e.data;
      if (d.type === "compiled") traceWith(d.packed);
      else if (d.type === "pass") {
        scatter(
          hdr,
          new Float32Array(d.buf.buffer || d.buf),
          d.y0,
          d.step,
          d.nRows,
        );
        if (d.vr) scatter(vr, new Float32Array(d.vr.buffer || d.vr), d.y0, d.step, d.nRows, 1);
        if (d.cover) scatter(cover, d.cover, d.y0, d.step, d.nRows, 1);
        if (d.alb) { // an open lens refines the denoiser's guides with every pass
          scatter(alb, d.alb, d.y0, d.step, d.nRows);
          scatter(nrm, d.nrm, d.y0, d.step, d.nRows);
        }
        bandPass[d.y0] = d.pass;
        var mp = minPass();
        // rows are interleaved, so raw updates repaint the whole frame (throttled);
        // once denoising kicks in, the canvas only updates via denoised repaints
        if ((!(dnStrength() || glowAmount()) || lastDN === 0) && performance.now() - rawPaintEnd > RAW_MS) {
          paintRaw();
        }
        progEl.textContent = progressText();
        if ((dnStrength() || glowAmount()) && mp < targetSpp && mp >= (lastDN ? lastDN * DN_GROWTH : DN_FIRST)) {
          lastDN = mp;
          paintAll(true);
        }
      } else if (d.type === "aux") {
        scatter(
          alb,
          new Float32Array(d.alb.buffer || d.alb),
          d.y0,
          d.step,
          d.nRows,
        );
        scatter(
          nrm,
          new Float32Array(d.nrm.buffer || d.nrm),
          d.y0,
          d.step,
          d.nRows,
        );
      } else if (d.type === "done") {
        doneCount++;
        if (doneCount >= workers.length) {
          stopWorkers(); // each still holds its own copy of the scene
          lastDN = targetSpp;
          paintAll(true);
        }
      } else if (d.type === "error") {
        stopWorkers(); // or the others would trace on and overwrite the message
        progEl.textContent = t("p_errRender", { msg: d.message });
        settleRender(false);
      }
    };
    wk.onerror = function (err) {
      if (generation !== renderGeneration) return;
      stopWorkers();
      progEl.textContent = t("p_errWorker", { msg: err.message || "" });
      settleRender(false);
    };
    workers.push(wk);
  }
  workers[0].postMessage({ type: "compile", scene: scene });
}

/* ---- files ---- */

/* The picture on screen as a file: 8 bits as painted, 16 from the light itself. */
async function photoBlob() {
  if (!shown) return null;
  if (ui.format.value !== "16") return new Promise(function (resolve) { canvas.toBlob(resolve, "image/png"); });
  var g = grade(shown);
  return encodePng16(W, H, toneMap16(g.src, g.scale, g.look, g.white, cover));
}

function saveBlob(name, blob) {
  var url = URL.createObjectURL(blob);
  download(name, url);
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}

async function savePhoto() {
  if (!shown) {
    flash(photoText("noPhoto"));
    return;
  }
  ui.save.disabled = true;
  try {
    saveBlob("home-photo.png", await photoBlob());
  } catch (error) {
    flash(photoText("saveFailed", { msg: error.message }), "error");
  }
  ui.save.disabled = running;
}

/* ---- the batch ---- */

/* The recalled view is built once nothing has rebuilt it for a moment: a
   storey switch and late textures each cause one more. */
async function sceneSettled() {
  var changedAt = performance.now(), limit = changedAt + 8000;
  var mark = function () { changedAt = performance.now(); };
  window.addEventListener("scene3d:rebuilt", mark);
  do {
    ensureBuilt();
    await new Promise(function (resolve) { setTimeout(resolve, 150); });
  } while (performance.now() - changedAt < 600 && performance.now() < limit);
  window.removeEventListener("scene3d:rebuilt", mark);
}

function renderPhoto() {
  start();
  return running ? new Promise(function (resolve) { waiting = resolve; }) : Promise.resolve(false);
}

async function renderPicked() {
  var views = cameraViews(S.workspace).filter(function (v) { return picked.has(v.id); });
  if (!views.length || batch) return;
  stopWorkers();
  var run = batch = { stopped: false };
  var before = { nav: getNavigationView(), lens: currentLens(), hour: S.hour, floor: S.workspace.activeFloor };
  syncBatch();
  var letSleep = await keepAwake(), result;
  try {
    result = await renderViews(views, {
      stopped: function () { return run.stopped; },
      report: function (i, view) {
        ui.hint.textContent = photoText("batchAt", { i: i + 1, n: views.length, name: view.name });
        progEl.textContent = t("p_prep");
      },
      recall: async function (view) {
        if (!await recallView(view.id)) return false;
        await sceneSettled();
        return true;
      },
      render: renderPhoto, file: photoBlob, name: function (view, i, n) { return photoFileName(view.name, i, n); },
    });
    if (S.workspace.activeFloor !== before.floor) await switchFloorAndWait(before.floor);
    setHour(before.hour);
    applyLens(before.lens);
    restoreNavigationView(before.nav);
    if (result.files.length === 1) saveBlob(result.files[0].name, result.files[0].blob);
    else if (result.files.length) saveBlob("photos.zip", await storedZip(result.files));
  } catch (error) {
    flash(photoText("saveFailed", { msg: error.message }), "error");
  } finally {
    letSleep();
    batch = null;
    ui.hint.textContent = photoText("previewNote");
    syncBatch();
  }
  showPreview();
  if (!result) return;
  var n = result.files.length;
  progEl.textContent = !n ? photoText("batchNothing") : result.bad ? photoText("batchPartial", { n, bad: result.bad })
    : n === 1 ? photoText("batchDoneOne") : photoText("batchDone", { n });
}

/* What is finished is still downloaded; the view being traced is dropped. */
function stopBatch() {
  if (!batch) return;
  batch.stopped = true;
  stopWorkers();
  settleRender(false);
}

/* ---- open and close ---- */

export function openPhotoMode() {
  /* Photo mode path-traces the planner's own 3D scene, and three is late-bound
     (js/three_lazy.js), so a session that has stayed on the plan has no scene
     to extract. Build it and come back instead of refusing. */
  if (!has3D()) {
    return init3D().then(function (ok) { return !!ok && openPhotoMode(); });
  }
  if (!overlay || panelLang !== getLang()) buildOverlay();
  // Open on the framing: path tracing is expensive, so the user picks the
  // resolution, light and view first and presses Render.
  settleRender(false);
  stopWorkers();
  if (!isPhotoOpen()) opened = { lens: currentLens(), focus: document.activeElement };
  overlay.classList.add("on");
  syncBatch();
  showPreview();
  overlay.focus({ preventScroll: true });
  return true;
}
export function closePhotoMode() {
  stopBatch();
  settleRender(false);
  stopWorkers();
  clearTimeout(previewTimer);
  if (!isPhotoOpen()) return;
  overlay.classList.remove("on");
  // a finished 1440p frame holds over 200 MB
  hdr = alb = nrm = vr = cover = shown = shot = img = null;
  canvas.width = canvas.height = 0;
  if (opened) {
    // the lens tried out for a photo is not the 3D view's
    applyLens(opened.lens);
    opened.focus?.focus?.({ preventScroll: true });
    opened = null;
  }
}
export function isPhotoOpen() {
  return !!(overlay && overlay.classList.contains("on"));
}
if (typeof window !== "undefined") {
  window.addEventListener("planner-light-changed", showPreview);
  window.addEventListener("camera-views:recalled", function () {
    if (opened && !batch) opened.lens = currentLens(); // this view is where closing leaves the user
    showPreview();
  });
}
