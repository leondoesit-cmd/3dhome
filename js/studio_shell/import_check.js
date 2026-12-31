/* After a plan is read from a drawing: the wall ends that meet nothing, one at
   a time, each with the edits that would settle it (js/import_review.js). */
import { canEditPlan, S } from "../state.js";
import { uiDir } from "../text_dir.js";
import { getLang } from "../i18n.js";
import { detectRooms, wallProject } from "../geometry.js";
import { ignoreWarning, jointWarnings } from "../constraint_engine.js";
import { abortHistoryTransaction, beginHistoryTransaction, commitHistoryTransaction, pushHistory } from "../history.js";
import { executeCommand } from "../commands/executor.js";
import { openingPlaceCommand } from "../commands/opening_place.js";
import { agentCommandEnvironment, applyRemove, finishRemove, splitWallAt, targetLocked } from "../interaction/wall_edit.js";
import { endChoices, joinEnd, joinTouching, openEnd, prepareGapOpening } from "../import_review.js";
import { centerOn, rotatePx, sx, sz } from "../plan_view.js";
import { fitView, onAfterRender, render2D } from "../plan2d.js";
import { roomNameFromTexts } from "../dxf_import.js";
import { setTool } from "../interaction.js";
import { refreshTree, withoutRoomPrompts } from "../ui_tree.js";
import { fmtLenText } from "../display_units.js";
import { flash } from "../ui.js";
import { el, icon } from "./panel.js";
import { placeStrip } from "./selection_bar.js";
import { startMsg } from "./start_strings.js";

let review = null, checkBar = null, ghost = null, whenDone = null;
const reviews = new Map();
// A copy of the plan as another design option has the same floors, so each
// option keeps its own check.
// A plan without options becomes "option-1" when its first copy is made
// (js/design_options.js), so it goes by that name from the start.
const optionNow = () => S.workspace.designOption?.active ?? "option-1";
const placeKey = (floor = S.workspace.activeFloor) => JSON.stringify([optionNow(), floor]);
export const importChecking = () => [...reviews.values()].some(item => item.doc === S.workspace.documentKey && item.option === optionNow() && !item.finished);
const current = () => review && review.doc === S.workspace.documentKey && review.option === optionNow() && review.floor === S.workspace.activeFloor && canEditPlan();
const ends = () => jointWarnings().filter(w => w.kind === "openEnd" && review.ids.has(w.walls[0]));
const locked = wall => targetLocked({ kind: "wall", ref: wall });
const splitWall = (state, wall, p) => splitWallAt(wall, wallProject(wall, p.x, p.z).s);
const options = { splitWall, locked };

function hideCheck() {
  checkBar?.remove(); checkBar = null;
  ghost?.remove(); ghost = null;
  if (S.warnSel === S.importCheckEnd) S.warnSel = null;
  S.importCheckEnd = null;
}

function finish() {
  const open = ends();
  const left = open.length;
  const joined = [...review.joined].filter(key => !open.some(w => w.key === key)).length;
  review.finished = true;
  hideCheck();
  whenDone();
  fitView();
  render2D();
  setTimeout(() => flash(startMsg("checkDone", { joined, left })), 100);
}

// rooms that closed just now take the names written in them on the sheet
function nameRooms() {
  for (const room of detectRooms()) {
    const meta = S.roomMeta[room.key];
    if (meta?.name || meta?.noRoom) continue;
    const name = roomNameFromTexts(room.pts, review.texts);
    if (name) S.roomMeta[room.key] = { ...meta, name, cx: room.cx, cz: room.cz };
  }
}

function join(end, choice, kind) {
  const id = end.walls[0];
  const params = kind && prepareGapOpening(S, id, end.node, choice, kind);
  if (kind && !params) return flash(startMsg("checkNoFit"), "error");
  const token = beginHistoryTransaction();
  try {
    const made = joinEnd(S, id, end.node, choice.to, options);
    if (!made || (kind && !executeCommand(openingPlaceCommand, params, agentCommandEnvironment(), { history: false }).ok)) {
      abortHistoryTransaction(token);
      return flash(startMsg(kind ? "checkNoFit" : "checkChanged"), "error");
    }
    nameRooms();
    commitHistoryTransaction(token);
  } catch (err) {
    abortHistoryTransaction(token);
    throw err;
  }
  review.joined.add(end.key);
  S.dirty3D = true;
  refreshTree();
  show();
}

function checkButton(label, run, primary) {
  const b = el("button", primary ? "primary" : "", label);
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}

function choicesOf(end, can, left) {
  const out = [];
  const gap = can.join?.gap;
  if (can.join) {
    if (can.join.doorway) {
      for (const [type, label] of [["door", "checkDoor"], ["window", "checkWindow"]]) {
        const params = prepareGapOpening(S, end.walls[0], end.node, can.join, type);
        if (params) out.push([label, () => join(end, can.join, type), params.width]);
      }
    }
    out.push([gap < 0 ? "checkTrim" : "checkWall", () => join(end, can.join)]);
  } else if (!can.doubled && !can.locked) {
    out.push(["checkDraw", () => { review.drawing = true; setTool("wall"); }]);
  }
  out.push(["checkFine", () => { pushHistory(); ignoreWarning(end.key); show(); }]);
  if (can.remove) out.push(["checkRemove", () => {
    const wall = S.walls.find(w => w.id === end.walls[0]);
    pushHistory();
    applyRemove({ kind: "wall", ref: wall });
    finishRemove();
    show();
  }]);
  out.push(["checkNext", () => show(true)]);
  if (left > 3) out.push(["checkRest", () => {
    pushHistory();
    for (const w of ends()) if (!w.ignored) ignoreWarning(w.key);
    show();
  }]);
  const bar = checkBar;
  return out.map(([label, run, width], i) => checkButton(startMsg(label, { gap: fmtLenText(Math.abs(gap || 0)) }) +
    (width ? " · " + fmtLenText(width) : ""), () => {
    if (bar !== checkBar || !current() || !sameChoice(end, can, left)) return refreshImportCheck(true);
    run();
  }, !i && label !== "checkFine" && label !== "checkRemove"));
}

function sameChoice(end, can, left) {
  const waiting = ends().filter(w => !w.ignored);
  const now = waiting.find(w => w.key === end.key);
  return now && now.node === end.node && now.x === end.x && now.z === end.z && waiting.length === left &&
    JSON.stringify(endChoices(S, now.walls[0], now.node, options)) === JSON.stringify(can);
}

/* Move on to the open end nearest the last one and draw its strip. */
function show(skip) {
  const left = ends().filter(w => !w.ignored);
  if (skip && review.at) review.seen.add(review.at.key);
  if (left.length && left.every(w => review.seen.has(w.key))) review.seen.clear();
  const waiting = left.filter(w => !review.seen.has(w.key)), last = review.at || waiting[0];
  if (!waiting.length) return finish();
  const far = w => Math.hypot(w.x - last.x, w.z - last.z);
  const kept = !skip && waiting.find(w => w.key === last.key && far(w) < 1);
  const end = kept || waiting.reduce((a, b) => (far(b) < far(a) ? b : a));
  review.at = { ...end };
  S.warnSel = S.importCheckEnd = end.key;
  if (S.SC < 1) S.SC = 1;
  // The end stands a quarter in from the edge, with the rest of the plan beside it.
  const view = document.getElementById("view-2d"), xs = S.nodes.map(n => n.x), zs = S.nodes.map(n => n.z);
  const toward = (list, from, size) => {
    const reach = (size || 0) / S.SC / 4, way = (Math.min(...list) + Math.max(...list)) / 2 - from;
    return from + Math.max(-reach, Math.min(reach, way));
  };
  centerOn(toward(xs, end.x, view?.clientWidth), toward(zs, end.z, view?.clientHeight));
  paintCheck(end, left.length);
  render2D();
}

function paintCheck(end, left) {
  const focus = checkBar?.contains(document.activeElement);
  checkBar?.remove();
  checkBar = el("section", "st-next");
  checkBar.id = "st-import-check";
  checkBar.dir = uiDir(getLang());
  checkBar.setAttribute("aria-label", startMsg("check"));
  const can = endChoices(S, end.walls[0], end.node, options);
  review.can = can;
  review.left = left;
  const buttons = choicesOf(end, can, left), text = el("div", "st-next-text"), row = el("div", "st-next-actions");
  text.setAttribute("role", "status");
  text.append(el("small", "", startMsg("checkLeft", { n: left })), el("strong", "", startMsg("checkTitle")),
    el("span", "", can.locked ? startMsg("checkLocked") : can.doubled ? startMsg("checkDoubled") :
      !can.join ? startMsg("checkNone") : can.join.gap < 0 ? startMsg("checkOverrun") :
      Math.round(can.join.gap) === 0 ? startMsg("checkTouch") : startMsg("checkJoin", { gap: fmtLenText(can.join.gap) })));
  row.append(...buttons);
  const bar = checkBar;
  const close = checkButton("", () => {
    if (bar === checkBar && current() && sameChoice(end, can, left)) finish();
    else refreshImportCheck(true);
  });
  close.className = "st-icon";
  close.title = startMsg("checkStop");
  close.setAttribute("aria-label", close.title);
  close.append(icon("ph-x"));
  checkBar.append(text, row, close);
  review.painted = getLang();
  document.getElementById("center-canvas").append(checkBar);
  placeStrip(checkBar);
  if (focus) row.querySelector("button").focus({ preventScroll: true });
}

/* The join on offer, dashed on the plan. */
function paintGhost() {
  ghost?.remove(); ghost = null;
  if (!current() || !review.at || !checkBar || checkBar.hidden) return;
  const end = openEnd(S, review.at.walls[0], review.at.node), to = end && review.can?.join?.to;
  if (!to) return;
  const svg = (tag, attrs) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    return node;
  };
  const p = rotatePx(sx(end.at.x), sz(end.at.z)), q = rotatePx(sx(to.x), sz(to.z));
  ghost = svg("svg", { class: "st-import-ghost", "aria-hidden": "true" });
  ghost.append(svg("line", { x1: p.x, y1: p.y, x2: q.x, y2: q.y }), svg("circle", { cx: q.x, cy: q.y, r: 5 }));
  document.getElementById("view-2d").append(ghost);
}

/* Down to one option, the project loses its options: the check of the one that
   stayed goes on under the plain name. */
let lastOption = null, beforeDelete = null;
function followOption() {
  const doc = S.workspace.documentKey, plain = !S.workspace.designOption, order = JSON.stringify(S.workspace.designOption?.order);
  // Undo brought the deleted option back: so do the checks as they were.
  if (!plain && beforeDelete?.doc === doc && beforeDelete.order === order) {
    for (const [key, item] of reviews) if (item.doc === doc) reviews.delete(key);
    for (const [key, item, option] of beforeDelete.checks) reviews.set(key, Object.assign(item, { option }));
    beforeDelete = null;
  }
  if (plain && lastOption?.doc === doc && lastOption.id !== optionNow()) {
    beforeDelete = { doc, order: lastOption.order, checks: [...reviews].filter(([, item]) => item.doc === doc).map(([key, item]) => [key, item, item.option]) };
    const kept = [...reviews.values()].filter(item => item.doc === doc && item.option === lastOption.id);
    for (const [key, item] of reviews) if (item.doc === doc) reviews.delete(key);
    for (const item of kept) {
      item.option = optionNow();
      reviews.set(placeKey(item.floor), item);
    }
  }
  lastOption = { doc, id: optionNow(), order };
}

/* Keep each floor's check with its own import, including while it is closed. */
export function refreshImportCheck(force = false) {
  followOption();
  const next = reviews.get(placeKey());
  if (review !== next) { hideCheck(); review = next; }
  if (!canEditPlan() && review?.drawing && S.tool === "wall") setTool("select");
  if (!current() || review.finished || !document.body.matches(".studio, .st-phone") || S.tool !== "select" || S.placeType) {
    if (checkBar) { hideCheck(); render2D(); }
    return false;
  }
  review.drawing = false;
  if (!review.started) { startCheck(true); return !review.finished; }
  if (force || !checkBar || review.painted !== getLang() || !sameChoice(review.at, review.can, review.left)) show();
  else placeStrip(checkBar);
  return !review.finished;
}

function startCheck(deferred) {
  review.started = true;
  const pending = ends().filter(w => !w.ignored);
  let save = deferred;
  // A photo's walls are estimates: even a small gap is the user's to close.
  const joined = !review.ask && joinTouching(S, pending.map(w => [w.walls[0], w.node]), {
    ...options, imported: review.ids,
    beforeJoin() { if (save) { pushHistory(); save = false; } },
    onJoin(id, side) { review.joined.add("end:" + id + ":" + side); },
  });
  if (joined) {
    S.dirty3D = true;
    nameRooms();
    withoutRoomPrompts(refreshTree);
  }
  if (!document.body.matches(".studio, .st-phone")) {
    review.finished = true;
    whenDone();
  } else if (S.tool === "select" && !S.placeType) show();
}

export function initImportCheck(done) {
  whenDone = done;
  // A new option can take the name and number of a deleted one: its checks are not that one's.
  window.addEventListener("design-option-new", () => { beforeDelete = null; });
  onAfterRender(paintGhost);
  window.addEventListener("wall-split", ({ detail }) => {
    if (current() && review.ids.has(detail.from)) review.ids.add(detail.to);
  });
  for (const name of ["plan-undo", "plan-redo"]) window.addEventListener(name, () => {
    if (current() && review.finished && ends().some(w => !w.ignored)) review.finished = false;
    refreshImportCheck(true);
  });
  window.addEventListener("plan-imported", ({ detail }) => {
    if (!canEditPlan()) return;
    const { floorId, wallIds, texts, ask } = detail;
    for (const [id, old] of reviews) if (old.doc !== S.workspace.documentKey) reviews.delete(id);
    const item = { doc: S.workspace.documentKey, option: optionNow(), floor: floorId, ask, ids: new Set(wallIds), texts,
      joined: new Set(), seen: new Set(), at: null };
    reviews.set(placeKey(floorId), item);
    if (S.workspace.activeFloor !== floorId) return;
    hideCheck();
    review = item;
    startCheck(false);
  });
}
