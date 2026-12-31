/* A shelf or cabinet from wall to wall: point between two walls, see the width
   on the plan, set depth and height, apply. The same card says why a dragged
   piece stopped and offers that fit. The geometry is js/fit_between.js, the
   stop js/drag_stop.js, the words js/studio_shell/fit_card_text.js. */
import { wallPoints } from "../wall_map.js";
import { uiDir } from "../text_dir.js";
import { S, canEditPlan, planPlace } from "../state.js";
import { getLang, onLangChange } from "../i18n.js";
import { onAfterRender, planHud, render2D, requestRenderHUDVisual, rotatePx, sx, sz } from "../plan2d.js";
import { inputBounds, toBasePx, wx, wz } from "../planner_input.js";
import { displayUnit, fmtLen, fmtLenText, parseLen } from "../display_units.js";
import { isCabinetItem } from "../build3d_input.js";
import { placementBottom } from "../item_embedding.js";
import { clearDragStop, dragStopOf } from "../drag_stop.js";
import { planFitBetween, suggestFit } from "../fit_between.js";
import { pushHistory } from "../history.js";
import { releaseHold } from "../item_align.js";
import { itemCorners } from "../placement_resolver.js";
import { fillProps, fitBetweenInPlanner, flash } from "../ui.js";
import { gameActive, placeStrip } from "./selection_bar.js";
import { el } from "./panel.js";
import { fitLines, fitReason, fitWord as T, stopLine } from "./fit_card_text.js";

let fitCard = null, fitShown = "", fit = null; // fit: { itemId, looks, place, point, picking, size, plan, seen, stale }

const placeOf = () => planPlace(S);
/* What the shown fit was worked out from. Someone else's edit, or Undo, while
   the card is open must be shown before it can be applied. */
const inputsOf = () => {
  const it = fit.itemId == null ? null : pieceOf(fit.itemId), p = fit.plan;
  return JSON.stringify([it && [it.w, it.d, it.h, it.x, it.z, it.rot, it.elev], p?.ok, p?.reason, p?.w, p?.x, p?.z, p?.rot, p?.wallIds]);
};

const pieceOf = id => S.items.find(it => it.id === id) || null;
const chosen = () => (S.sel?.kind === "item" ? S.sel.ref : null);

function fitOptions() {
  const item = pieceOf(fit.itemId);
  return { ...fit.size, point: fit.point, item: item || undefined };
}
function replan() { fit.plan = fit.point ? planFitBetween(S, fitOptions()) : null; fit.seen = inputsOf(); }
function ownChange() { followPiece(); replan(); fit.stale = !!fit.touched; fit.touched = false; }
/* Somebody else resized the piece meanwhile, also while a place is being
   picked: the form takes the new sizes, and the next press only shows them. */
const looksOf = it => (it ? JSON.stringify([it.w, it.d, it.h, placementBottom(it), it.locked, it.cab]) : "");
function followPiece() {
  const it = fit.itemId == null ? null : pieceOf(fit.itemId), looks = looksOf(it);
  if (looks === fit.looks) return;
  fit.looks = looks;
  fit.touched = true;
  Object.assign(fit.size, { depth: it.d, height: it.h, elevation: placementBottom(it) });
}
function recheck() {
  followPiece();
  if (!fit.point || fit.picking) return false;
  const before = fit.seen;
  replan();
  if (fit.seen === before && !fit.touched) return false;
  fit.touched = false;
  return (fit.stale = true);
}

export function openFitCard(from) {
  if (!canEditPlan()) return;
  const it = chosen(), piece = it && isCabinetItem(it) ? it : null;
  fit = { itemId: piece?.id ?? null, looks: looksOf(piece), place: placeOf(), point: from || null, picking: !from, plan: null,
    size: { depth: piece?.d ?? 45, height: piece?.h ?? 50, elevation: piece ? placementBottom(piece) : 210, open: !piece } };
  if (!document.getElementById("plan").clientWidth) document.getElementById("viewPlanBtn")?.click();
  // While fitting, the piece's own handles, sizes and panel only get in the way.
  if (piece) { S.sel = null; fillProps(); }
  document.body.classList.add("st-fitting");
  replan();
  render2D();
}
function closeFit() {
  const piece = fit?.itemId != null && fit.place === placeOf() ? pieceOf(fit.itemId) : null;
  fit = null;
  document.body.classList.remove("st-fitting");
  if (piece && !S.sel) { S.sel = { kind: "item", ref: piece }; fillProps(); }
  clearDragStop();
  render2D();
}
function apply() {
  if (!canEditPlan()) { closeFit(); return; }
  if (recheck()) { refreshFit(true); requestRenderHUDVisual(); return; }
  const result = fitBetweenInPlanner(fitOptions());
  if (!result.ok) { flash(fitReason(result, fit.itemId == null), "error"); return; }
  closeFit();
}

function fitButton(label, run, primary) {
  const b = el("button", primary ? "primary" : "", label);
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}
function fitField(key, name) {
  const label = el("label"), input = el("input");
  input.type = "text";
  input.inputMode = "decimal";
  input.value = fmtLenText(fit.size[name]);
  input.dir = "ltr";
  input.addEventListener("change", () => {
    const v = parseLen(input.value, displayUnit());
    if (v >= 0) { fit.size[name] = v; ownChange(); }
    render2D();
    refreshFit(true);
  });
  label.append(el("span", "", T(key)), input);
  return label;
}

function fitContent() {
  const text = el("div", "st-next-text"), row = el("div", "st-next-actions");
  text.setAttribute("role", "status");
  text.append(el("strong", "", T("title")));
  if (fit.picking) {
    text.append(el("span", "", T("pick")));
    row.append(fitButton(T("cancel"), closeFit));
    return [text, row];
  }
  if (fit.stale) text.append(el("span", "st-fit-stop", T("stale")));
  for (const line of fitLines(fit.plan, fmtLenText, fit.itemId == null)) text.append(el("span", fit.plan.ok ? "" : "st-fit-stop", line));
  if (fit.plan.ok) text.append(el("small", "", T("drawn")));
  const sizes = el("div", "st-fit-sizes"), open = el("label", "st-fit-open"), box = el("input");
  box.type = "checkbox";
  box.checked = !!fit.size.open;
  box.addEventListener("change", () => { fit.size.open = box.checked; });
  open.append(box, el("span", "", T("open")));
  sizes.append(fitField("depth", "depth"), fitField("height", "height"), fitField("elev", "elevation"));
  if (!fit.itemId || pieceOf(fit.itemId)?.cab) sizes.append(open);
  const go = fitButton(T("apply"), apply, true);
  go.disabled = !fit.plan.ok;
  const depth = !fit.plan.ok && fit.plan.reason === "span" ? Math.floor(fit.plan.usableDepth || 0) : 0;
  if (depth >= 10) row.append(fitButton(T("useDepth", { d: fmtLenText(depth) }), () => { fit.size.depth = depth; ownChange(); render2D(); refreshFit(true); }, true));
  row.append(go, fitButton(T("other"), () => { fit.picking = true; fit.plan = null; render2D(); }), fitButton(T("cancel"), closeFit));
  return [text, sizes, row];
}
function stopContent(it, stop) {
  const text = el("div", "st-next-text"), row = el("div", "st-next-actions");
  text.setAttribute("role", "status");
  text.append(el("strong", "", stopLine(stop, fmtLenText)));
  if (S.snapObj === false) text.append(el("span", "", T("snapOff")));
  const plan = canEditPlan() && isCabinetItem(it) ? suggestFit(S, { ...it, ...stop.to }) : null;
  if (plan?.ok) row.append(fitButton(T("fit", { w: fmtLenText(plan.w) }), () => openFitCard(stop.to), true));
  if (it.hold && canEditPlan()) row.append(fitButton(T("release"), () => {
    if (canEditPlan() && pieceOf(it.id) === it && it.hold) { pushHistory(); releaseHold(it); S.dirty3D = true; fillProps(); }
    closeFit();
  }));
  row.append(fitButton(T("close"), closeFit));
  return [text, row];
}

function refreshFit(force) {
  if (fit && (!canEditPlan() || fit.place !== placeOf() || (fit.itemId != null && !pieceOf(fit.itemId)))) {
    fit = null;
    document.body.classList.remove("st-fitting");
  }
  if (fit && !S.action) recheck();
  const it = chosen(), stop = fit || S.action ? null : dragStopOf(it);
  if ((!fit && !stop) || gameActive() || S.wallEditProposal?.local) {
    if (fitCard) fitCard.hidden = true;
    fitShown = "";
    return;
  }
  if (!fitCard) {
    fitCard = el("section", "st-next st-fit-card");
    fitCard.id = "st-fit-card";
    document.getElementById("center-canvas").append(fitCard);
  }
  fitCard.hidden = !placeStrip(fitCard);
  const key = JSON.stringify([getLang(), displayUnit(), S.snapObj, canEditPlan(), fit ? fit : [stop, it.hold]]);
  if (key === fitShown && force !== true) return;
  fitShown = key;
  fitCard.dir = uiDir(getLang());
  fitCard.setAttribute("aria-label", T("title"));
  fitCard.replaceChildren(...(fit ? fitContent() : stopContent(it, stop)));
}

/* Pointing. The click belongs to the fitCard, so nothing gets selected or drawn. */
function pointAt(e) {
  const r = inputBounds(document.getElementById("plan"));
  const p = toBasePx(e.clientX - r.left, e.clientY - r.top);
  return { x: wx(p.x, p.y), z: wz(p.x, p.y) };
}
function hover(e) {
  if (!fit?.picking) return;
  e.stopPropagation();
  fit.plan = planFitBetween(S, { ...fitOptions(), point: pointAt(e) });
  requestRenderHUDVisual();
}
function pressFit(e) {
  if (!fit?.picking || e.button) return;
  e.preventDefault();
  e.stopPropagation();
  fit.point = pointAt(e);
  fit.picking = false;
  ownChange();
  render2D();
}

/* A cross-bar and a word at the point where the usable wall ends, set away
   from the place that was tried. */
function paintWallEnd(c, at, A, B, words) {
  const run = Math.hypot(B.x - A.x, B.y - A.y) || 1, bx = (B.x - A.x) / run, by = (B.y - A.y) / run;
  c.beginPath();
  c.moveTo(at.x - by * 16, at.y + bx * 16);
  c.lineTo(at.x + by * 16, at.y - bx * 16);
  c.stroke();
  c.save();
  c.font = "600 13px system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  const half = c.measureText(words).width / 2 + 8, up = Math.abs(by) < 0.5;
  const tx = up ? at.x : at.x + half + 22, ty = up ? at.y - 32 : at.y;
  c.fillRect(tx - half, ty - 12, half * 2, 24);
  c.fillStyle = "#fff";
  c.fillText(words, tx, ty);
  c.restore();
}

/* The wall that ends too early, and the way along it to where it is whole. */
function paintShortWall(c, plan, place) {
  const w = S.walls.find(v => v.id === plan.shortWall), a = w && S.nodes[w.a], b = w && S.nodes[w.b];
  if (!a || !b) return;
  const px = p => rotatePx(sx(p.x), sz(p.z)), A = px(a), B = px(b), from = px(place);
  c.strokeStyle = c.fillStyle = "#c44834";
  c.lineWidth = 7;
  c.beginPath();
  for (const p of wallPoints(w, S.nodes)) c.lineTo(px(p).x, px(p).y);
  c.stroke();
  if (plan.limit) paintWallEnd(c, px(plan.limit), A, B, T(plan.limit.height ? "tooHigh" : "endsMark"));
  if (!plan.toward) return; // nowhere along this wall is there room
  const goal = px(plan.toward), L = Math.hypot(B.x - A.x, B.y - A.y) || 1, ux = (B.x - A.x) / L, uy = (B.y - A.y) / L;
  const way = Math.sign((goal.x - from.x) * ux + (goal.y - from.y) * uy) || 1, tip = { x: from.x + ux * way * 62, y: from.y + uy * way * 62 };
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(from.x + ux * way * 26, from.y + uy * way * 26);
  c.lineTo(tip.x, tip.y);
  c.stroke();
  c.beginPath();
  c.moveTo(tip.x + ux * way * 8, tip.y + uy * way * 8);
  c.lineTo(tip.x - uy * 7, tip.y + ux * 7);
  c.lineTo(tip.x + uy * 7, tip.y - ux * 7);
  c.fill();
}

function paintFit() {
  const plan = fit?.plan, c = planHud?.getContext("2d");
  if (!c || !plan) return;
  if (!plan.ok && plan.shortWall && !fit.picking) { c.save(); paintShortWall(c, plan, fit.point); c.restore(); }
  if (!plan.gap || !(plan.w > 0)) return;
  const pts = itemCorners(plan, plan.x, plan.z, plan.rot).map(p => rotatePx(sx(p.x), sz(p.z)));
  c.save();
  c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
  c.closePath();
  c.setLineDash([7, 5]);
  c.lineWidth = 2;
  c.strokeStyle = plan.ok ? "#26b99a" : "#c44834";
  c.fillStyle = plan.ok ? "rgba(38,185,154,.18)" : "rgba(196,72,52,.14)";
  c.fill();
  c.stroke();
  const x = pts.reduce((n, p) => n + p.x, 0) / pts.length, y = pts.reduce((n, p) => n + p.y, 0) / pts.length;
  c.font = "600 13px system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineWidth = 4;
  c.setLineDash([]);
  c.strokeStyle = "rgba(255,255,255,.9)";
  const words = plan.ok ? fmtLenText(plan.w) : plan.usableDepth >= 10 ? T("deep", { d: fmtLenText(plan.usableDepth) }) : "✕";
  c.strokeText(words, x, y);
  c.fillStyle = "#17313c";
  c.fillText(words, x, y);
  c.restore();
}

export function initFitCard() {
  const canvas = document.getElementById("plan");
  canvas.addEventListener("pointermove", hover, true);
  canvas.addEventListener("pointerdown", pressFit, true);
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !fit) return;
    e.stopPropagation();
    closeFit();
  }, true);
  onAfterRender(paintFit);
  onAfterRender(refreshFit);
  onLangChange(refreshFit);
  window.addEventListener("resize", refreshFit);
}
