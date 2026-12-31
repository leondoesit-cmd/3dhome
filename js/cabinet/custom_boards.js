/* Boards the user adds: a supplier's decor by name and code, a flat colour or a
   photographed swatch, with grain, sheet size and price. One record is both a
   sheet (stock.js nests and prices it) and a finish (the 3D model shows it).
   Three homes: the live registry here, the personal library in this browser,
   and the project file, which carries the boards its cabinets use so it opens
   the same on any machine. */
const LIB_KEY = "home3d_cab_boards";
const PREFIX = "cb_";
const USES = ["carcass", "front", "back", "top"];
const live = new Map();
let library = null, revision = 0;

export const isCustomBoard = (id) => typeof id === "string" && id.startsWith(PREFIX);
export const boardsRevision = () => revision;

// names reach many HTML lists (cut plan, bill, quote), and a board can arrive in
// somebody else's project file: markup characters never get in
const text = (v, n) => String(v ?? "").replace(/[<>]/g, "").replace(/"/g, "\u2033").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n);
const num = (v, lo, hi, def) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : def);

/* A record as it may come from a form, a file or another project. Anything
   that is not a board is refused with null. */
export function cleanBoard(b) {
  if (!b || typeof b !== "object") return null;
  const name = text(b.name, 60);
  if (!name) return null;
  const img = typeof b.img === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.img) && b.img.length < 400000 ? b.img : null;
  const use = (Array.isArray(b.use) ? b.use : []).filter((u) => USES.includes(u));
  return {
    id: isCustomBoard(b.id) && /^cb_[a-z0-9]{4,24}$/.test(b.id) ? b.id : PREFIX + Math.random().toString(36).slice(2, 10).padEnd(8, "0"),
    name, supplier: text(b.supplier, 40), code: text(b.code, 40),
    col: num(b.col, 0, 0xffffff, 0xd8d2c4) | 0, img, imgCm: num(b.imgCm, 2, 400, 60),
    rough: num(b.rough, 0.02, 1, 0.55), grain: !!b.grain,
    l: num(b.l, 50, 420, 280), w: num(b.w, 30, 260, 207), t: num(b.t, 0.3, 6, 1.8),
    price: num(b.price, 0, 1e6, 0), use: use.length ? use : ["carcass", "front"],
  };
}
const label = (b) => [b.name, b.supplier, b.code].filter(Boolean).join(" · ") + " " + Math.round(b.t * 10) + " mm";
const sheetOf = (b) => ({
  id: b.id, custom: true, he: label(b), en: label(b), l: b.l, w: b.w, t: b.t, price: b.price, grain: b.grain,
  use: b.use, sup: b.supplier || "own-board", col: b.col, hand: "board", dens: 700,
});

export function registerBoard(raw) {
  const b = cleanBoard(raw);
  if (!b) return null;
  if (JSON.stringify(live.get(b.id)?.board) !== JSON.stringify(b)) { live.set(b.id, { board: b, sheet: sheetOf(b) }); revision++; }
  return b;
}
function ensureLibrary() {
  if (library) return library;
  library = [];
  try {
    const raw = JSON.parse(localStorage.getItem(LIB_KEY) || "[]");
    if (Array.isArray(raw)) for (const r of raw) { const b = registerBoard(r); if (b) library.push(b.id); }
  } catch { /* no storage: the project's own boards still work */ }
  return library;
}
function saveLibrary() {
  try { localStorage.setItem(LIB_KEY, JSON.stringify(library.map((id) => live.get(id)?.board).filter(Boolean))); return true; }
  catch { return false; }
}
export function customBoard(id) { if (isCustomBoard(id)) ensureLibrary(); return live.get(id)?.board || null; }
export function customSheet(id) { if (isCustomBoard(id)) ensureLibrary(); return live.get(id)?.sheet || null; }
export function customSheets() { ensureLibrary(); return [...live.values()].map((e) => e.sheet); }
export function customBoards() { ensureLibrary(); return [...live.values()].map((e) => e.board); }
export const inLibrary = (id) => ensureLibrary().includes(id);

/* Save a board to the project registry and the personal library. */
export function saveBoard(raw, { personal = true } = {}) {
  ensureLibrary();
  const b = registerBoard(raw);
  if (!b) return null;
  let stored = true;
  if (personal && !library.includes(b.id)) library.push(b.id);
  if (library.includes(b.id)) stored = saveLibrary();
  return { board: b, stored };
}
/* Out of the library. A board the open project still uses stays registered. */
export function forgetBoard(id, items) {
  ensureLibrary();
  library = library.filter((x) => x !== id);
  saveLibrary();
  if (!boardIdsUsed(items).includes(id) && live.delete(id)) revision++;
}

function boardIdsUsed(items) {
  const ids = new Set();
  for (const it of items || []) {
    const sp = it?.cab;
    if (!sp) continue;
    for (const v of [sp.finFront, sp.finCarcass, ...Object.values(sp.stock || {}), ...(sp.cols || []).map((c) => c.fin)]) if (isCustomBoard(v)) ids.add(v);
  }
  return [...ids];
}
/* What the project file carries, and how it is taken back in. */
export function projectBoards(items) {
  const out = boardIdsUsed(items).map((id) => customBoard(id)).filter(Boolean);
  return out.length ? out : undefined;
}
export function checkpointBoards() {
  const previous = new Map(live), previousRevision = revision;
  return () => {
    live.clear();
    for (const [id, board] of previous) live.set(id, board);
    revision = previousRevision;
  };
}

export function loadProjectBoards(list) {
  if (Array.isArray(list)) for (const raw of list.slice(0, 500)) if (isCustomBoard(raw?.id)) registerBoard(raw);
}

/* The finish side: the same shape as a FINISH entry, plus the picture. */
export function customFinish(id) {
  const b = customBoard(id);
  return b ? { he: b.name, en: b.name, col: b.col, rough: b.rough, tex: b.img, texCm: b.imgCm, board: b.id } : null;
}
