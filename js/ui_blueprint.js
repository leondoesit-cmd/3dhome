import { generatedChangePermission } from "./redesign.js";
// Blueprint import modal: upload a floor-plan image, run it through the local
// VLM (blueprint.js), preview the parse, then commit it to the scene via
// buildLayout(). Also owns the failure states (server offline, model missing,
// out-of-memory / truncated JSON → suggest lower-resolution retry).
import { canEditPlan, S, uid } from "./state.js";
import { setWorkLayer, saveLayers } from "./layers.js";
import { fmtLimit, displayUnit, unitLabel } from "./display_units.js";
import { t } from "./i18n.js";
import { toDisplayLength, fromDisplayLength } from "./planning_units.js";
import { pushHistory } from "./history.js";
import { render2D, fitView } from "./plan2d.js";
import { buildLayout } from "./generator.js";
import { flash, refreshTree, fillProps } from "./ui.js";
import { parseBlueprint, parseBlueprintCV, parseBlueprintLocal, parseBlueprintRaster, BP_MODELS, BP_ENGINES, BP_ENDPOINT } from "./blueprint.js";
import { convertCadToWalls } from "./cad_to_walls.js";
import { detectRooms } from './geometry.js';
import { inRoom } from './geometry/room_boundary.js';
import { unclaimedBlueprintRoom } from './core/blueprint_rooms.js';
import { setBlueprintReference } from './blueprint_trace.js';
import { floorProtected, floorSeen, readingPlace } from './blueprint_guard.js';
import { draftRoomName } from './blueprint_notes.js';
import { draftKey, drawBlueprintDraft, fillBlueprintNotes, photoPlacement } from './blueprint_preview.js';
import { isPlanLabelFile, parseBlueprintLabel } from './blueprint_label_import.js';

var lastFile = null;
var lastResult = null;
var currentMaxDim = 1568;
// Models that run through parseBlueprintLocal (browser reader or Basalt).
function namedModel(value) {
  return BP_MODELS.find(function (m) { return m.id === value; });
}

function el(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}

export function openBlueprintModal() {
  lastFile = null;
  lastResult = null;
  currentMaxDim = 1568;

  var overlay = el("div", "bp-overlay");
  var modal = el("div", "bp-modal bp-import-modal");
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', t('bp_title'));
  var opener = document.activeElement;
  var closed = false, jobId = 0, activeParse = null;
  overlay.appendChild(modal);

  const blueprintControlsOut = blueprintControls(runParse);
  var {
    title, drop, dropTxt, fileIn, row, modelSel, widthLbl, widthIn, row2, endpointIn, customModelIn,
    printedLabel, printedIn,
  } = blueprintControlsOut;
  const { unit, isCV } = blueprintControlsOut;

  var status = el("div", "bp-status");
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  var preview = el("canvas", "bp-preview");
  preview.style.display = "none";
  var warnBox = el("div", "bp-warn");
  warnBox.style.display = "none";

  var btnRow = el("div", "bp-btnrow");
  var before = el('p', 'bp-before'); before.setAttribute('role', 'status');
  var seen = floorSeen();
  btnRow.append(before);
  var btnCancel = el("button", null, t("cancel"));
  var btnParse = el("button", "btn-accent", t("bp_parse"));
  btnParse.disabled = true;
  var btnApply = el("button", "btn-accent", t("bp_apply"));
  btnApply.textContent = t("bp2_create");
  btnApply.style.display = "none";
  btnRow.appendChild(btnCancel);
  btnRow.appendChild(btnParse);
  btnRow.appendChild(btnApply);

  modal.appendChild(title);
  modal.appendChild(drop);
  modal.appendChild(fileIn);
  var urlDetails = el('details', 'bp-import-url');
  urlDetails.appendChild(el('summary', null, t('bp2_hosted')));
  var urlLabel = el('label', null, t('bp2_url'));
  var urlInput = el('input'); urlInput.type = 'url'; urlInput.placeholder = '/plans/apartment.jpg';
  urlLabel.appendChild(urlInput); urlDetails.appendChild(urlLabel);
  var urlButton = el('button', null, t('bp2_load')); urlButton.type = 'button'; urlDetails.appendChild(urlButton);
  urlButton.onclick = async function () {
    var requestId = ++jobId;
    lastResult = null; btnApply.style.display = 'none'; preview.style.display = 'none'; btnParse.disabled = true;
    status.textContent = t('bp2_loading'); urlButton.disabled = true;
    try {
      var source = new URL(urlInput.value.trim(), location.href);
      if (source.origin !== location.origin || !/^https?:$/.test(source.protocol)) throw new Error(t('bp2_url_err'));
      var response = await fetch(source.href);
      if (!response.ok) throw new Error(t('bp2_load_err', { n: response.status }));
      var blob = await response.blob();
      if (closed || requestId !== jobId) return;
      setFile(new File([blob], source.pathname.split('/').pop() || 'plan.jpg', { type: blob.type }));
    } catch (err) { if (!closed && requestId === jobId) { lastFile = null; status.textContent = err.message; } }
    finally { urlButton.disabled = false; }
  };
  /* The width is only needed when no printed size was read, so it waits with
     the engines until then (showScale). */
  var hint = el('p', 'bp-import-hint', t('bp3_hint'));
  var scaleRow = el('div', 'bp-row bp-scale');
  scaleRow.append(widthLbl);
  var advanced = el('details', 'bp-import-url');
  advanced.append(el('summary', null, t('bp3_more')), row, row2, printedLabel, scaleRow, urlDetails);
  modal.append(hint, advanced);
  function showScale(ask) { if (ask) warnBox.before(scaleRow); else printedLabel.after(scaleRow); }
  modal.appendChild(status);
  modal.appendChild(preview);
  modal.appendChild(draftKey());
  modal.appendChild(warnBox);
  modal.appendChild(btnRow);
  document.body.appendChild(overlay);

  function close() {
    closed = true; jobId++;
    activeParse?.abort();
    overlay.remove();
    opener?.focus();
  }
  overlay.onkeydown = function (e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key !== 'Tab') return;
    var controls = Array.from(modal.querySelectorAll('button, input, select')).filter(n => !n.disabled && n.getClientRects().length);
    var first = controls[0], last = controls[controls.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  drop.focus();
  btnCancel.onclick = close;
  overlay.onclick = function (e) {
    if (e.target === overlay) close();
  };

  function setFile(f) {
    activeParse?.abort();
    widthIn.disabled = false;
    jobId++; lastResult = null; btnApply.style.display = 'none'; preview.style.display = 'none';
    if (!f || (!/^image\/(jpeg|png|webp)$/.test(f.type) && !isPlanLabelFile(f))) {
      lastFile = null; btnParse.disabled = true;
      status.textContent = t("bp_badfile");
      return;
    }
    lastFile = f;
    dropTxt.textContent = f.name + " (" + Math.round(f.size / 1024) + " KB)";
    btnParse.disabled = false;
    status.textContent = "";
    if (isPlanLabelFile(f) || ['auto','browser'].includes(modelSel.value) || namedModel(modelSel.value)) runParse();
  }
  drop.onclick = function () { fileIn.click(); };
  fileIn.onchange = function () { setFile(fileIn.files[0]); };
  drop.ondragover = function (e) { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = function () { drop.classList.remove("over"); };
  drop.ondrop = function (e) {
    e.preventDefault();
    drop.classList.remove("over");
    setFile(e.dataTransfer.files[0]);
  };

  const { showError, drawPreview } = blueprintFeedback(btnParse, preview, btnApply, warnBox, modelSel, customModelIn, runParse, modal);

  function sayWhere() {
    var at = readingPlace(modelSel.value, endpointIn.value.trim());
    hint.textContent = t('bp3_hint') + ' ' + t('bp3_at_' + at.key, { host: at.host });
  }
  modelSel.addEventListener('change', sayWhere);
  endpointIn.addEventListener('input', sayWhere);
  sayWhere();

  // ---- pipeline ----------------------------------------------------------
  function runParse() {
    if (!lastFile) return;
    activeParse?.abort();activeParse=new AbortController();
    var thisJob = ++jobId;
    lastResult = null;
    btnParse.disabled = true;
    modal.classList.remove('bp-read');
    before.classList.remove('bp-alert');
    before.textContent = '';
    btnApply.style.display = "none";
    warnBox.style.display = "none";
    preview.style.display = "none";
    const widthCm = fromDisplayLength(Number(widthIn.value), unit);
    if ((isCV() || ['auto','browser'].includes(modelSel.value) || namedModel(modelSel.value)) && !widthIn.checkValidity()) {
      btnParse.disabled = false; status.textContent = t('bp2_width_err', {low:fmtLimit(100,'plan'), high:fmtLimit(10000,'plan')}); return;
    }
    // the stage text plus the time it has run: the local vision stage can take
    // minutes, and a still message reads as a hang
    var stageText = "", stageStart = performance.now();
    var showStage = function () {
      if (closed || thisJob !== jobId || !stageText) return;
      var s = Math.floor((performance.now() - stageStart) / 1000);
      status.textContent = stageText + (s >= 3 ? " · " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : "");
    };
    var ticker = setInterval(showStage, 1000);
    var stopTicker = function () { clearInterval(ticker); stageText = ""; };
    var onProgress = function (stage) {
      if (closed || thisJob !== jobId) return stopTicker();
      stageText = ({ 'vision-loading': t('bp3_loading'), ocr: t('bp3_text'), vision: t('bp3_rooms') }[stage] || t("bp_stage_" + stage)) +
        (!isCV() && currentMaxDim < 1568 ? " (" + currentMaxDim + "px)" : "");
      stageStart = performance.now();
      showStage();
    };
    var finalModel = modelSel.value === "custom" ? customModelIn.value : modelSel.value;
    var finalEndpoint = endpointIn.value.trim();

    localStorage.setItem("bp_endpoint", finalEndpoint);
    localStorage.setItem("bp_engine_sel", modelSel.value);
    if (modelSel.value === "custom") {
      localStorage.setItem("bp_model", customModelIn.value);
    }

    var job = isPlanLabelFile(lastFile)
      ? parseBlueprintLabel(lastFile)
      : modelSel.value === 'auto'
      ? parseBlueprintLocal(lastFile, { widthCm, usePrintedScale:printedIn.checked, signal:activeParse.signal, onProgress: onProgress })
      : modelSel.value === 'browser'
      ? parseBlueprintRaster(lastFile, { widthCm, onProgress: onProgress })
      : namedModel(modelSel.value)
      ? parseBlueprintLocal(lastFile, { widthCm, usePrintedScale: printedIn.checked, signal: activeParse.signal, onProgress: onProgress, engine: namedModel(modelSel.value).engine })
      : isCV()
      ? parseBlueprintCV(lastFile, {
          widthCm: widthCm || 1000,
          ollamaModel: finalModel.indexOf("cv+") === 0 ? finalModel.slice(3) : null,
          onProgress: onProgress,
        })
      : parseBlueprint(lastFile, {
          model: finalModel,
          endpoint: finalEndpoint,
          maxDim: currentMaxDim,
          onProgress: onProgress,
        });
    job
      .then(function (res) {
        stopTicker();
        if (closed || thisJob !== jobId) return;
        lastResult = res;
        status.textContent = res.recognition ? t('bp3_done', { walls: res.reconstruction.walls.length, openings: res.reconstruction.openings.length, rooms: res.reconstruction.rooms.filter(r=>r.name).length }) + (res.recognition.scale === 'printed' ? ' ' + t('bp3_scale') : '') : res.cad ? t('bp2_regions', { n: res.floorplan.rooms.length }) : t("bp_found", { n: res.floorplan.rooms.length });
        widthIn.disabled = !!res.reviewed;
        btnParse.disabled = false;
        btnParse.textContent = t("bp_retry");
        btnParse.className = '';
        drawPreview(res);
        var warns = res.warnings.slice();
        if (res.repaired) warns.unshift(t("bp_repaired"));
        showScale(res.recognition?.scale === 'fallback');
        var toCheck = fillBlueprintNotes(warnBox, warns, res.reconstruction);
        before.textContent = t('bp3_replaces') + (toCheck ? ' ' + t(toCheck === 1 ? 'bp3_tocheck1' : 'bp3_tocheck', { n: toCheck }) : '');
        btnApply.style.display = "";
      })
      .catch(function (err) {
        stopTicker();
        if (closed || thisJob !== jobId) return;
        status.textContent = "";
        showError(err.kind ? err : { kind: "bad-json", message: err.message });
      });
  }
  btnParse.onclick = runParse;

  btnApply.onclick = function () {
    if (!lastResult || !canEditPlan()) return;
    if (!generatedChangePermission(S, "document.import_blueprint").ok) { flash(t("redesign_protected"), "error"); return; }
    if (floorProtected()) {
      status.textContent = t('bp2_protected'); return;
    }
    if (floorSeen() !== seen) { seen = floorSeen(); before.textContent = t('bp3_moved'); before.classList.add('bp-alert'); return; }
    pushHistory();
    /* Newer/local parsers may return actual wall surface lines and arcs.  Keep
       the established room-box path as a fallback, but prefer analytic CAD
       conversion when supplied so thickness, curves and opening locations are
       not flattened into bounding rectangles. */
    var cad = lastResult.cadEntities || lastResult.cad;
    if (lastResult.reconstruction) {
      var graph = lastResult.reconstruction;
      const wallIds = new Map(graph.walls.map(w => [w.id, uid()]));
      S.nodes = graph.nodes.map(n=>({...n}));
      S.walls = graph.walls.map(w=>({...w,id:wallIds.get(w.id)}));
      S.openings = graph.openings.map(o=>({...o,id:uid(),wall:wallIds.get(o.wall)}));
      S.items = graph.items.map(it=>({...it,id:uid()}));
      S.planStyle = 'presentation';
      S.showDims = false; // Explicit recognized dimensions remain as annotations.
      S.annotations = graph.annotations.map(a=>({...a,id:uid()}));
      S.roomMeta = {};
      assignBlueprintRooms(graph, lastResult.recognition?.roomBoxes);
    } else if (cad && (cad.lines || cad.arcs)) {
      var converted = convertCadToWalls(cad, {
        wallTypeByLayer: lastResult.wallTypeByLayer || {},
        singleLineWalls: !!lastResult.singleLineWalls,
        defaultThickness: 10,
        allocate: uid,
      });
      S.nodes = converted.nodes;
      S.walls = converted.walls;
      S.openings = converted.openings;
      S.items = [];
      S.annotations = [];
      S.roomMeta = {};
      detectRooms().forEach(function (room, i) { S.roomMeta[room.key] = { name: 'Room ' + (i + 1), floor: 'wood' }; });
    } else {
      buildLayout(lastResult.layout, true);
    }
    S.sel = null;
    setWorkLayer("structure");
    saveLayers();
    window.dispatchEvent(new CustomEvent('layers:changed'));
    S.dirty3D = true;
    if (lastResult.sourceDataUrl) {
      var bounds = lastResult.bounds, size = lastResult.imageSize;
      setBlueprintReference({ version: 1, name: lastFile.name, dataUrl: lastResult.sourceDataUrl, width: size.width, height: size.height, rotation: 0, ...photoPlacement(bounds, size, lastResult.layout, lastResult.referenceCalibration), opacity: .4, visible: true, imported: true, sourceType: 'image' });
    }
    render2D();
    fitView();
    refreshTree(); fillProps();
    close();
    // A photo is a draft to compare with its picture, so it opens on the plan.
    if (lastResult.reconstruction && lastResult.sourceDataUrl) {
      document.getElementById('viewPlanBtn')?.click();
      // The open wall ends, one at a time (js/studio_shell/import_check.js).
      window.dispatchEvent(new CustomEvent('plan-imported', { detail: { floorId: S.workspace.activeFloor, wallIds: S.walls.map(w => w.id), texts: [], ask: true } }));
    } else window.dispatchEvent(new Event('blueprint:converted'));
    flash(t("bp_applied"));
  };
}

// lifted out of openBlueprintModal()
function blueprintControls(runParse) {
  var title = el("h3", null, t("bp_title"));
  var drop = el("button", "bp-drop");
  drop.type = 'button';
  drop.appendChild(el("i", "ph ph-blueprint"));
  var dropTxt = el("div", null, t(matchMedia('(max-width: 767px)').matches ? 'bp3_pick' : 'bp_drop'));
  drop.appendChild(dropTxt);
  var fileIn = el("input");
  fileIn.type = "file";
  fileIn.accept = "image/jpeg,image/png,image/webp,.json,application/json";
  fileIn.style.display = "none";

  var row = el("div", "bp-row");
  var modelLbl = el("label", null, t("bp_engine"));
  var modelSel = el("select");
  BP_ENGINES.forEach(function (m) {
    var o = el("option", null, ['auto', 'browser', 'cv'].includes(m.id) ? t('bp3_' + m.id) : m.label);
    o.value = m.id;
    modelSel.appendChild(o);
  });
  modelLbl.appendChild(modelSel);
  row.appendChild(modelLbl);

  // plan width sets the CV parser's pixel scale; VLM engines read dimensions
  // from the drawing's own labels instead
  const unit = displayUnit("plan");
  var widthLbl = el("label", null, t("bp_width", {u:unitLabel("plan")}));
  var widthIn = el("input");
  widthIn.type = "number";
  widthIn.value = String(toDisplayLength(1000, unit));
  widthIn.min = String(toDisplayLength(100, unit));
  widthIn.max = String(toDisplayLength(10000, unit));
  widthIn.required = true;
  // Any value: printed dimensions like 807 are not multiples of 10, and a step
  // mismatch made checkValidity() reject them as "out of range".
  widthIn.step = "any";
  widthIn.style.width = "70px";
  widthLbl.appendChild(widthIn);
  row.appendChild(widthLbl);

  var oCustom = el("option", null, t('bp3_custom'));
  oCustom.value = "custom";
  modelSel.appendChild(oCustom);

  // Older installations can have a missing custom model saved. Every new
  // import starts with the built-in parser; external engines remain opt-in.
  modelSel.value = 'auto';

  var row2 = el("div", "bp-row");
  row2.style.marginTop = "10px";

  var endpointLbl = el("label", null, t("bp2_endpoint"));
  var endpointIn = el("input");
  endpointIn.type = "text";
  endpointIn.value = localStorage.getItem("bp_endpoint") || BP_ENDPOINT;
  endpointIn.style.width = "180px";
  endpointLbl.appendChild(endpointIn);
  row2.appendChild(endpointLbl);

  var customModelIn = el("input");
  customModelIn.type = "text";
  customModelIn.value = localStorage.getItem("bp_model") || "";
  customModelIn.style.width = "120px";
  customModelIn.placeholder = t("bp2_model_id");
  customModelIn.style.display = "none";
  row2.appendChild(customModelIn);

  function isCV() { return modelSel.value === "cv" || modelSel.value.indexOf("cv+") === 0; }
  function syncEngineUI() {
    widthLbl.style.display = isCV() || ['auto','browser'].includes(modelSel.value) || namedModel(modelSel.value) ? "" : "none";
    printedLabel.style.display = modelSel.value === 'auto' ? '' : 'none';
    row2.style.display = ['auto','browser','cv'].includes(modelSel.value) || namedModel(modelSel.value) ? 'none' : '';
    customModelIn.style.display = modelSel.value === "custom" ? "" : "none";
  }
  modelSel.onchange = function () { syncEngineUI(); if (lastFile) runParse(); };
  widthIn.style.width = '100px';
  widthIn.onchange = function () { if (lastFile) runParse(); };
  var printedLabel=el('label','bp-import-hint');
  var printedIn=el('input');printedIn.type='checkbox';printedIn.checked=true;
  printedLabel.append(printedIn,document.createTextNode(" " + t("bp2_printed")));
  printedIn.onchange=function(){if(lastFile)runParse();};
  syncEngineUI();
  return {
    title, drop, dropTxt, fileIn, row, modelSel, unit, widthLbl, widthIn, row2, endpointIn,
    customModelIn, isCV, printedLabel, printedIn,
  };
}

// lifted out of openBlueprintModal()
function blueprintFeedback(btnParse, preview, btnApply, warnBox, modelSel, customModelIn, runParse, modal) {
  // ---- failure UI --------------------------------------------------------
  function showError(err) {
    btnParse.disabled = false;
    btnParse.textContent = t("bp_retry");
    btnParse.className = "btn-accent";
    preview.style.display = "none";
    btnApply.style.display = "none";
    warnBox.style.display = "block";
    warnBox.className = "bp-warn bp-error";
    if (err.kind === "offline") {
      warnBox.innerHTML = "";
      warnBox.appendChild(el("div", null, t("bp_offline")));
      var cmd = el("pre", null, "OLLAMA_ORIGINS='*' ollama serve\n# Or start LM Studio / LocalAI on this endpoint");
      warnBox.appendChild(cmd);
    } else if (err.kind === "cv-offline") {
      warnBox.innerHTML = "";
      warnBox.appendChild(el("div", null, t("bp_cv_offline")));
      warnBox.appendChild(el("pre", null, "python3 tools/blueprint_cv.py --serve"));
    } else if (err.kind === "no-model") {
      warnBox.innerHTML = "";
      warnBox.appendChild(el("div", null, t("bp_nomodel")));
      var mname = modelSel.value === "custom" ? customModelIn.value : (modelSel.value.indexOf("cv+") === 0 ? modelSel.value.slice(3) : modelSel.value);
      warnBox.appendChild(el("pre", null, "ollama pull " + mname));
    } else if (err.kind === "oom") {
      // The M2 Pro ran out of unified memory mid-generation (timeout or
      // truncated JSON). Offer a half-resolution auto-retry.
      warnBox.innerHTML = "";
      warnBox.appendChild(el("div", null, t("bp_oom")));
      var half = el("button", "btn-accent", t("bp_retry_lowres"));
      half.onclick = function () {
        currentMaxDim = Math.max(512, Math.round(currentMaxDim / 2));
        runParse();
      };
      warnBox.appendChild(half);
      if (modelSel.value !== BP_MODELS[0].id)
        warnBox.appendChild(el("div", null, t("bp_try12b")));
    } else {
      warnBox.textContent = t("bp_parsefail") + (err.message ? " — " + err.message : "");
    }
  }

  // ---- preview render ----------------------------------------------------
  function drawPreview(res) {
    if (res.reconstruction) {
      preview.style.display = 'block';
      var named = {...res, reconstruction: {...res.reconstruction, rooms: res.reconstruction.rooms.map(r => ({...r, name: draftRoomName(r.name)}))}};
      modal.classList.add('bp-read');
      drawBlueprintDraft(preview, named, Math.min(620, modal.clientWidth - 44));
      return;
    }
    var lay = res.layout;
    var W = 460, H = 320, pad = 16;
    preview.width = W * devicePixelRatio;
    preview.height = H * devicePixelRatio;
    preview.style.width = W + "px";
    preview.style.height = H + "px";
    var ctx = preview.getContext("2d");
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var sc = Math.min((W - pad * 2) / lay.w, (H - pad * 2) / lay.d);
    var ox = (W - lay.w * sc) / 2, oy = (H - lay.d * sc) / 2;
    if (res.cad) {
      ctx.strokeStyle = '#166c96'; ctx.lineWidth = 2;
      res.cad.lines.forEach(function (line) {
        ctx.beginPath(); ctx.moveTo(ox + line.a.x * sc, oy + line.a.z * sc);
        ctx.lineTo(ox + line.b.x * sc, oy + line.b.z * sc); ctx.stroke();
      });
      res.cad.doors.forEach(function (o) { ctx.fillStyle = '#c76a10'; ctx.fillRect(ox + o.center.x * sc - 3, oy + o.center.z * sc - 3, 6, 6); });
      res.cad.windows.forEach(function (o) { ctx.fillStyle = '#149dca'; ctx.fillRect(ox + o.center.x * sc - 3, oy + o.center.z * sc - 3, 6, 6); });
      preview.style.display = 'block';
      return;
    }

    // relative wall thickness from the VLM's wall list (exterior vs interior)
    var thick = res.floorplan.walls.filter(function (w) { return w.type === "exterior"; })[0];
    var extPx = Math.max(2, ((thick && thick.thickness) || 20) * sc * 0.5);

    lay.rooms.forEach(function (r) {
      var x = ox + r.x0 * sc, y = oy + r.z0 * sc;
      var rw = (r.x1 - r.x0) * sc, rh = (r.z1 - r.z0) * sc;
      ctx.fillStyle = r.clamped ? "rgba(220,160,60,0.18)" : "rgba(90,140,190,0.12)";
      ctx.fillRect(x, y, rw, rh);
      ctx.strokeStyle = "#5a7a96";
      ctx.lineWidth = extPx;
      ctx.strokeRect(x, y, rw, rh);
      ctx.fillStyle = "#333";
      ctx.font = "600 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(r.name, x + rw / 2, y + rh / 2 - 6);
      ctx.font = "10px sans-serif";
      ctx.fillStyle = "#777";
      var lbl = (r.original_label ? r.original_label + " · " : "") +
        Math.round(r.x1 - r.x0) + "×" + Math.round(r.z1 - r.z0);
      ctx.fillText(lbl, x + rw / 2, y + rh / 2 + 8);
    });
    preview.style.display = "block";
  }
  return { showError, drawPreview };
}

function assignBlueprintRooms(graph, roomBoxes) {
  var claimed = new Set();
  detectRooms().forEach(function (room,i) {
    var label = graph.rooms.find(r=>!claimed.has(r)&&inRoom(room,r.seed.x,r.seed.z));
    if (!label && roomBoxes) {
      var small = unclaimedBlueprintRoom(room, S.openings);
      S.roomMeta[room.key] = small ? {...small, name: draftRoomName(small.name)} : {noRoom:true};
      return;
    }
    if (label) claimed.add(label);
    S.roomMeta[room.key] = {name:label?.name ? draftRoomName(label.name) : t('bp3_room',{n:i+1}),floor:label?.floor || 'wood',roomType:label?.roomType,cx:room.cx,cz:room.cz};
  });
  graph.rooms.forEach(function(label){
    if(label.name&&!claimed.has(label))
      S.annotations.push({id:uid(),kind:'note',x:label.seed.x,z:label.seed.z,text:draftRoomName(label.name)});
  });
}
