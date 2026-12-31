/* Alignment rules for a run of cabinets. The rules are kept on the cabinets
   themselves (`cab.runRules`, the same list on every unit), so they save, undo
   and copy with them. A rule makes the other units follow the one being edited:
     plinth   plinth type and height
     gap      gap between fronts
     handles  handle type, finish and position rules
     fronts   front style, colour, board and edge band
     lines    compartment and drawer joints that nearly meet are made to meet
   Pure: callers sync definitions and history. */
import { SEC, STD, cabRunGroup, isFloat, normalizeSpec, runSetting } from "../cabinet.js";

export const RUN_RULES = ["plinth", "gap", "handles", "fronts", "lines"];
export const LINE_TOLERANCE = 8; // joints further apart than this are a choice, not a miss

export const cleanRules = (list) => RUN_RULES.filter((r) => Array.isArray(list) && list.includes(r));
export function rulesOf(it, items) {
  return cleanRules(runSetting(cabRunGroup(it, items), "runRules"));
}

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const put = (o, k, v) => { if (v == null) delete o[k]; else o[k] = clone(v); };
const plain = (c) => !c.kind || c.kind === "normal";
export const minOf = (s) => (s.t === "appl" && s.appl ? STD.minSec : Math.max(STD.minSec, (SEC[s.t] || SEC.shelves).min));

/* Heights of the joints between compartments, above the column's foot. */
export function jointsOf(sp) {
  const st = sp.shelf || sp.panel, out = [];
  for (const c of sp.cols || []) {
    if (!plain(c)) continue;
    let y = 0;
    c.secs.forEach((s, i) => { y += s.h; if (i < c.secs.length - 1) out.push(y); y += st; });
  }
  return [...new Set(out.map((v) => Math.round(v * 10) / 10))].sort((a, b) => a - b);
}

function alignLines(src, dst) {
  const lines = jointsOf(src), st = dst.shelf || dst.panel;
  let moved = false;
  const stacks = src.cols.flatMap((c) => (plain(c) ? c.secs : [])).filter((s) => s.t === "drawers");
  for (const c of dst.cols) {
    if (!plain(c)) continue;
    let y = 0;
    for (let i = 0; i < c.secs.length - 1; i++) {
      const a = c.secs[i], b = c.secs[i + 1];
      y += a.h;
      const line = lines.reduce((best, v) => (best == null || Math.abs(v - y) < Math.abs(best - y) ? v : best), null);
      const move = line == null ? 0 : Math.round((line - y) * 10) / 10;
      // a machine's bay keeps the height its class needs
      const held = (a.t === "appl" && a.appl) || (b.t === "appl" && b.appl);
      if (Math.abs(move) >= 0.1 && Math.abs(move) <= LINE_TOLERANCE && !held && a.h + move >= minOf(a) && b.h - move >= minOf(b)) {
        a.h = Math.round((a.h + move) * 10) / 10;
        b.h = Math.round((b.h - move) * 10) / 10;
        y += move;
        moved = true;
      }
      y += st;
    }
    for (const s of c.secs) {
      if (s.t !== "drawers") continue;
      const like = stacks.find((o) => Math.abs(o.h - s.h) < 0.15 && count(o) === count(s));
      if (like && JSON.stringify(like.heights || null) !== JSON.stringify(s.heights || null)) { put(s, "heights", like.heights); moved = true; }
    }
  }
  if (moved) dst.auto = false; // a resize must re-fit it, not re-plan it
}
const count = (s) => s.n || (s.heights || []).length || 0;

const APPLY = {
  plinth(src, dst) { if (isFloat(src) || isFloat(dst)) return; put(dst, "plinthType", src.plinthType); put(dst, "plinth", src.plinth); },
  gap(src, dst) { put(dst, "gap", src.gap); },
  handles(src, dst) {
    dst.hw = { ...dst.hw, handle: src.hw.handle, finish: src.hw.finish };
    // positions of single fronts belong to the cabinet they were set on
    const place = clone(src.hw.place), own = dst.hw.place?.fronts;
    if (place) { delete place.fronts; if (own) place.fronts = own; }
    else if (own) { dst.hw.place = { fronts: own }; return; }
    put(dst.hw, "place", place && Object.keys(place).length ? place : null);
  },
  fronts(src, dst) {
    for (const k of ["front", "finFront", "band", "grainMatch"]) put(dst, k, src[k]);
    dst.stock = { ...dst.stock, front: src.stock.front };
  },
  lines: alignLines,
};

/* One unit made to follow another. Returns true when it changed. */
export function followUnit(src, other, rules) {
  normalizeSpec(other.cab, other.w, other.h, other.d);
  const settled = JSON.stringify(other.cab);
  for (const r of cleanRules(rules)) APPLY[r](src.cab, other.cab);
  if (JSON.stringify(other.cab) === settled) return false;
  normalizeSpec(other.cab, other.w, other.h, other.d);
  return true;
}
/* The whole run follows `src`; returns the units that changed. */
export function applyRunRules(src, items, rules) {
  return cabRunGroup(src, items).filter((it) => it !== src && followUnit(src, it, rules));
}
/* What does not line up with `src` yet: [{rule, item, n}], n = place in the run. */
export function runMismatches(src, items, rules = RUN_RULES) {
  const out = [];
  cabRunGroup(src, items).forEach((it, i) => {
    if (it === src) return;
    for (const rule of cleanRules(rules)) {
      const trial = { ...it, cab: clone(it.cab) };
      if (followUnit(src, trial, [rule])) out.push({ rule, item: it, n: i + 1 });
    }
  });
  return out;
}
export function setRunRules(it, items, rules) {
  const list = cleanRules(rules), group = cabRunGroup(it, items);
  for (const u of group) { if (list.length) u.cab.runRules = [...list]; else delete u.cab.runRules; }
  return group;
}
/* A setting that belongs to the run (trim, the measured opening): kept on the
   run's first unit only, so there is one answer whichever unit is open. */
export function setRunSetting(it, items, key, value) {
  const group = cabRunGroup(it, items), changed = [];
  group.forEach((u, i) => {
    const had = u.cab[key] !== undefined;
    if (i === 0 && value) { u.cab[key] = clone(value); changed.push(u); }
    else if (had) { delete u.cab[key]; changed.push(u); }
  });
  return changed;
}
