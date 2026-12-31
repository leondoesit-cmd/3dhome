/* Several compartments at once in the cabinet designer: picking them on the
   elevation, the panel that edits them, and the overlays the front elevation
   carries (picked compartments, real handle positions, the slope, fillers and
   trim). The edits themselves are pure (js/cabinet/multi_edit.js). */
import { DOORS, SEC, doorFit, doorLabel, doorRelevant, fitCtx, isCorner, layoutCab, secFit, secLabel, secRelevant } from "./cabinet.js";
import { copyFirst, evenHeights, pickSummary, removePicked, resolvePicks, setCount, setDoors, setHeights, setType, togglePick } from "./cabinet/multi_edit.js";
import { desT } from "./cabinet_design_strings.js";
import { E, api, btn, el, numInput, row, select, sp } from "./ui_cabinet_ctx.js";

export const pickedNow = () => (E.multi?.length && sp() ? resolvePicks(sp(), E.multi) : []);
export const picking = () => !!(E.pickMode || E.multi?.length);

function setPicks(list) {
  E.multi = list;
  api.setTab("insp", false);
  api.draw();
  api.fillInspector();
}
export function clearPicks() { E.pickMode = false; setPicks([]); }

/* A click on the elevation: with Ctrl / Shift (or while "select several" is on)
   it adds to the picks instead of moving the selection. */
export function multiPick(e, col, sec) {
  if (!sp() || isCorner(sp())) return false;
  if (!(e.ctrlKey || e.metaKey || e.shiftKey || E.pickMode)) {
    if (E.multi?.length) E.multi = [];
    return false;
  }
  let list = E.multi || [];
  // the compartment that was already selected is the first of the several
  const s0 = !list.length && !E.pickMode && E.sel?.sec != null && sp().cols[E.sel.col]?.secs?.[E.sel.sec];
  if (s0 && !(E.sel.col === col && E.sel.sec === sec)) list = [s0.hid];
  setPicks(togglePick(sp(), list, col, sec));
  return true;
}

function columnFits(kind) {
  const L = layoutCab(E.it), cache = new Map();
  return (type, ci) => {
    if (!cache.has(ci)) cache.set(ci, fitCtx(L, L.cols[ci]));
    const f = cache.get(ci);
    return kind === "door" ? doorFit(type, f).ok : secFit(type, f.w, f.colH, f.d).ok;
  };
}
function apply(label, edit) {
  api.act(desT("opMulti") + " · " + label);
  const r = edit(pickedNow());
  if (r.changed) { api.touch(); api.changed(); } else api.fillInspector();
  if (r.skipped) api.flashHint(desT("mSkipped", { n: r.skipped }));
}
export function deletePicked() { apply(desT("mDelete"), removePicked); E.multi = pickedNow().map((p) => p.s.hid); api.draw(); api.fillInspector(); }

/* The entry in the ordinary inspector. */
export function multiButton(wrap) {
  if (!sp() || isCorner(sp())) return;
  const b = btn('<i class="ph ph-selection-plus"></i> ' + desT("several"), () => {
    E.pickMode = true;
    if (E.mode !== "2d" && E.mode !== "split") api.setMode("2d");
    if (E.axis !== "front") api.setAxis("front");
    const s = E.sel?.sec != null && sp().cols[E.sel.col]?.secs?.[E.sel.sec];
    setPicks(s ? [s.hid] : []);
  }, "cb-more");
  b.dataset.des = "multi";
  b.title = desT("severalTip");
  wrap.appendChild(b);
}

/* Takes the inspector over while several compartments are picked. */
export function fillMultiPanel(wrap, title) {
  if (!picking()) return false;
  const list = pickedNow(), sum = pickSummary(list), n = list.length;
  if (title) title.textContent = n === 1 ? desT("picked1") : desT("picked", { n });
  wrap.appendChild(el("div", "cb-note", desT("pickMore")));
  const pick = el("div", "cb-btnrow cb-wrap");
  const all = sp().cols.flatMap((c) => (c.kind && c.kind !== "normal" ? [] : c.secs));
  pick.appendChild(btn(desT("mAll"), () => setPicks(all.map((s) => s.hid)), "cb-sm"));
  if (n && sum.type) pick.appendChild(btn(desT("mSame"), () => setPicks(all.filter((s) => s.t === sum.type).map((s) => s.hid)), "cb-sm"));
  pick.appendChild(btn('<i class="ph ph-x"></i> ' + desT("severalOff"), clearPicks, "cb-sm"));
  wrap.appendChild(pick);
  if (!n) return true;
  const mixed = ["", desT("mixed")], fam = sp().fam;
  const types = Object.keys(SEC).filter((k) => secRelevant(k, fam) || k === sum.type), doors = Object.keys(DOORS).filter((k) => doorRelevant(k, fam) || k === sum.door);
  wrap.appendChild(row(desT("mType"), select((sum.type ? [] : [mixed]).concat(types.map((k) => [k, secLabel(k)])), sum.type || "", (v) => v && apply(secLabel(v), (l) => setType(l, v, columnFits("sec"))))));
  const h = numInput(sum.h ?? 0, (v) => apply(desT("mHeight"), (l) => setHeights(l, v)), 8);
  if (sum.h == null) { h.value = ""; h.placeholder = desT("mixed"); }
  wrap.appendChild(row(desT("mHeight"), h));
  if (sum.counted) {
    const c = numInput(sum.count ?? 0, (v) => apply(desT("mCount"), (l) => setCount(l, v)), 0, 20, null);
    if (sum.count == null) { c.value = ""; c.placeholder = desT("mixed"); }
    wrap.appendChild(row(desT("mCount"), c));
  }
  wrap.appendChild(row(desT("mDoor"), select((sum.door ? [] : [mixed]).concat(doors.map((k) => [k, doorLabel(k)])), sum.door || "", (v) => v && apply(doorLabel(v), (l) => setDoors(l, v, columnFits("door"))))));
  const acts = el("div", "cb-btnrow cb-wrap");
  const even = btn('<i class="ph ph-arrows-out-line-vertical"></i> ' + desT("mEven"), () => apply(desT("mEven"), evenHeights), "cb-sm");
  even.disabled = n <= sum.cols.length;
  const copy = btn('<i class="ph ph-copy"></i> ' + desT("mCopy"), () => apply(desT("mCopy"), (l) => copyFirst(l, columnFits("sec"))), "cb-sm");
  copy.title = desT("mCopyTip");
  copy.disabled = n < 2;
  acts.append(even, copy, btn('<i class="ph ph-trash"></i> ' + desT("mDelete"), deletePicked, "cb-sm btn-danger"));
  wrap.appendChild(acts);
  return true;
}

const cssVar = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

/* Everything the elevation shows on top of the carcass. */
export function drawElevationExtras(state, L, X, Y, k, accent) {
  const c = state.cx, it = state.it, muted = cssVar("--text-muted"), text = cssVar("--text-main");
  c.save();
  c.lineWidth = 1.5;
  // parts the slope, the walls and the trim add outside or across the carcass
  c.strokeStyle = muted;
  c.fillStyle = muted;
  for (const p of L.parts) {
    if (!(p.scribe || p.role === "endPanel" || p.role === "cornice" || p.role === "pelmet")) continue;
    const pts = p.axis === "z" ? p.pts.map((q) => [q.u, q.v]) : [[p.x0, p.y0], [p.x1, p.y0], [p.x1, p.y1], [p.x0, p.y1]];
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
    c.closePath();
    c.globalAlpha = 0.18; c.fill();
    c.globalAlpha = 1; c.stroke();
  }
  if (L.slope && L.slope.side !== "back") {
    const sl = L.slope, w = it.w / 2, dir = sl.side === "left" ? 1 : -1, x0 = -dir * w, x1 = x0 + dir * sl.run;
    c.beginPath();
    c.moveTo(X(x0), Y(sl.low)); c.lineTo(X(x1), Y(it.h)); c.lineTo(X(x0), Y(it.h)); c.closePath();
    c.fillStyle = cssVar("--bg-canvas-2d") || cssVar("--bg-panel");
    c.globalAlpha = 0.85; c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = text; c.lineWidth = 2;
    c.beginPath(); c.moveTo(X(x0), Y(sl.low)); c.lineTo(X(x1), Y(it.h)); c.stroke();
  }
  drawHandles(c, L, X, Y, k, text);
  if (state.multi?.length && !state.thumbPass) {
    c.strokeStyle = accent; c.fillStyle = accent; c.lineWidth = 2.5;
    for (const { col, sec } of resolvePicks(L.sp, state.multi)) {
      const cell = L.cols[col]?.secs[sec];
      if (!cell) continue;
      const box = [X(L.cols[col].x0) + 2, Y(cell.y1) + 2, (L.cols[col].x1 - L.cols[col].x0) * k - 4, (cell.y1 - cell.y0) * k - 4];
      c.globalAlpha = 0.14; c.fillRect(...box);
      c.globalAlpha = 1; c.strokeRect(...box);
    }
  }
  c.restore();
}

/* Handles where they are really drilled, at their real spacing. */
function drawHandles(c, L, X, Y, k, colour) {
  const units = new Map();
  for (const m of L.handleMounts || []) { if (!units.has(m.unit)) units.set(m.unit, []); units.get(m.unit).push(m); }
  c.strokeStyle = colour; c.fillStyle = colour; c.lineCap = "round"; c.lineWidth = Math.max(2, Math.min(4, 1.4 * k));
  for (const list of units.values()) {
    const [a, b] = [list[0], list[list.length - 1]];
    c.beginPath();
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.2) { c.arc(X(a.x), Y(a.y), Math.max(2.5, 1.5 * k), 0, Math.PI * 2); c.fill(); }
    else { const d = Math.hypot(b.x - a.x, b.y - a.y), ex = ((b.x - a.x) / d) * 1.5, ey = ((b.y - a.y) / d) * 1.5; c.moveTo(X(a.x - ex), Y(a.y - ey)); c.lineTo(X(b.x + ex), Y(b.y + ey)); c.stroke(); }
  }
}
