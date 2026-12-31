/* Editing several compartments at once. A pick is the compartment's `hid`, so
   it survives a column being added in front of it. Every edit works on the
   spec and returns { changed, skipped } — a compartment that cannot take the
   edit keeps what it had and is counted. Pure. */
import { SEC } from "../cabinet.js";
import { minOf } from "./run_rules.js";

const COUNTED = { drawers: [1, 8], shelves: [0, 20], shoe: [1, 20], pullout: [1, 8] };

const toMm = (v) => Math.round(v * 10) / 10;

export function resolvePicks(sp, picks) {
  const want = new Map((picks || []).map((id, i) => [id, i])), out = [];
  (sp?.cols || []).forEach((c, col) => {
    if (c.kind && c.kind !== "normal") return;
    c.secs.forEach((s, sec) => { if (want.has(s.hid)) out.push({ col, sec, c, s }); });
  });
  // in the order they were picked: "the first one" is the user's first
  return out.sort((a, b) => want.get(a.s.hid) - want.get(b.s.hid));
}
export function togglePick(sp, picks, col, sec) {
  const c = sp?.cols?.[col], set = new Set(picks);
  if (!c || (c.kind && c.kind !== "normal")) return [...set];
  if (sec != null) { const id = c.secs[sec]?.hid; if (id) set.has(id) ? set.delete(id) : set.add(id); return [...set]; }
  // a column header takes the whole column, or lets go of it
  const ids = c.secs.map((s) => s.hid), all = ids.every((id) => set.has(id));
  ids.forEach((id) => (all ? set.delete(id) : set.add(id)));
  return [...set];
}
export function pickSummary(list) {
  const same = (f) => { const v = list.map(f); return v.every((x) => x === v[0]) ? v[0] : null; };
  return { n: list.length, cols: [...new Set(list.map((p) => p.col))], type: same((p) => p.s.t), h: same((p) => toMm(p.s.h)), count: same((p) => p.s.n ?? null), door: same((p) => p.c.door?.t || "none"), counted: list.every((p) => COUNTED[p.s.t]) };
}

/* `fits(type, col)` answers whether a column can hold that type. */
export function setType(list, type, fits) {
  let changed = 0, skipped = 0;
  for (const { s, col } of list) {
    if (s.t === type) continue;
    if (!SEC[type] || (fits && !fits(type, col))) { skipped++; continue; }
    s.t = type;
    for (const k of ["n", "heights", "space", "appl", "nodoor", "fixed"]) delete s[k];
    if (s.h < SEC[type].min) s.h = Math.max(s.h, Math.min(SEC[type].min, SEC[type].def));
    changed++;
  }
  return { changed, skipped };
}
export function setCount(list, n) {
  let changed = 0, skipped = 0;
  for (const { s } of list) {
    const range = COUNTED[s.t];
    if (!range) { skipped++; continue; }
    const v = Math.max(range[0], Math.min(range[1], Math.round(n)));
    if (s.n === v && !s.heights) continue;
    s.n = v; delete s.heights;
    changed++;
  }
  return { changed, skipped };
}

/* Give the picked compartments of one column set heights; the others in it
   share what is left. The column's total never changes, so the re-fit keeps the
   figures. False (and nothing changed) when there is no room. */
function placeHeights(col, wanted) {
  const total = col.secs.reduce((sum, s) => sum + s.h, 0), rest = col.secs.filter((s) => !wanted.has(s)),
    used = [...wanted.values()].reduce((a, b) => a + b, 0), left = total - used;
  for (const [s, h] of wanted) if (h < minOf(s) - 0.05) return false;
  if (!rest.length) { if (Math.abs(left) > 0.15 * col.secs.length) return false; }
  else {
    const least = rest.reduce((sum, s) => sum + minOf(s), 0);
    if (left < least - 0.05) return false;
    const spare = rest.reduce((sum, s) => sum + Math.max(0, s.h - minOf(s)), 0), extra = left - least;
    rest.forEach((s) => { s.h = minOf(s) + (spare > 0.01 ? (extra * Math.max(0, s.h - minOf(s))) / spare : extra / rest.length); });
    rest.forEach((s) => { delete s.fixed; });
  }
  for (const [s, h] of wanted) { s.h = h; s.fixed = true; }
  return true;
}
function perColumn(list, make) {
  const cols = new Map();
  for (const p of list) { if (!cols.has(p.c)) cols.set(p.c, []); cols.get(p.c).push(p.s); }
  let changed = 0, skipped = 0;
  for (const [c, secs] of cols) {
    const wanted = new Map(make(secs).map((h, i) => [secs[i], h]));
    if (secs.every((s) => Math.abs(s.h - wanted.get(s)) < 0.05)) continue;
    if (placeHeights(c, wanted)) changed += secs.length; else skipped += secs.length;
  }
  return { changed, skipped };
}
export const setHeights = (list, h) => perColumn(list, (secs) => secs.map(() => h));
/* The picked compartments of each column share their height evenly. */
export const evenHeights = (list) => perColumn(list, (secs) => { const each = secs.reduce((a, s) => a + s.h, 0) / secs.length; return secs.map(() => each); });

/* What the first picked compartment holds, into all the others. */
export function copyFirst(list, fits) {
  const [first, ...others] = list;
  if (!first) return { changed: 0, skipped: 0 };
  let changed = 0, skipped = 0;
  for (const { s, col } of others) {
    if (fits && !fits(first.s.t, col)) { skipped++; continue; }
    const before = JSON.stringify(s);
    s.t = first.s.t;
    for (const k of ["n", "heights", "space", "appl", "nodoor"]) { if (first.s[k] == null) delete s[k]; else s[k] = JSON.parse(JSON.stringify(first.s[k])); }
    if (JSON.stringify(s) !== before) changed++;
  }
  return { changed, skipped };
}
/* Take the picked compartments out; the rest of the column grows into the room.
   The last compartment of a column stays. */
export function removePicked(list) {
  let changed = 0, skipped = 0;
  for (const { c, s } of list) {
    if (c.secs.length < 2) { skipped++; continue; }
    c.secs.splice(c.secs.indexOf(s), 1);
    changed++;
  }
  return { changed, skipped };
}
export function setDoors(list, type, fits) {
  let changed = 0, skipped = 0;
  for (const c of new Set(list.map((p) => p.c))) {
    const col = list.find((p) => p.c === c).col;
    if ((c.door?.t || "none") === type) continue;
    if (fits && !fits(type, col)) { skipped++; continue; }
    c.door = { leaves: null, hinge: "R", ...c.door, t: type };
    changed++;
  }
  return { changed, skipped };
}
