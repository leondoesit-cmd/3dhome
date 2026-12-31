/* The catalogues kept in this browser (IndexedDB "home3d-catalogs"):
   { id, name, brand, source, importedAt, products }. */
import { productFamily, sameListing } from "./products.js";

const DB = "home3d-catalogs", STORE = "catalogs";
function database() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function store(mode, run) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("write failed"));
    });
  } finally { db.close(); }
}
export const saveCatalog = (catalog) => store("readwrite", (s) => s.put(catalog));
export const removeCatalog = (id) => store("readwrite", (s) => s.delete(id));
export const loadCatalogs = async () => ((await store("readonly", (s) => s.getAll())) || []).sort((a, b) => String(a.name).localeCompare(String(b.name)));

export const catalogId = (name) => "c_" + (String(name || "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60) || "catalog");

// The old first row owned the bare SKU id. Match the unedited fields first,
// then corrected dimensions, then a supplier size change for a unique item.
function matchSaved(old, fresh) {
  const families = new Map();
  for (const p of old) {
    const key = productFamily(p);
    if (!families.has(key)) families.set(key, []);
    families.get(key).push(p);
  }
  const candidates = fresh.map(p => (families.get(productFamily(p)) || []).filter(was => {
    if (!p.sku && !p.gtin && !p.name) return was.id === p.id;
    const source = "type" in (was.own || {}) ? { ...was, type: null } : was;
    if (was.colorName !== p.colorName) return false;
    if (sameListing(source, p)) return true;
    // A replacement photo is weak evidence. Keep the other listing checks
    // and let the matching passes resolve any competing variants.
    return !!(p.sku || p.gtin) && was.name === p.name &&
      sameListing({ ...source, image: "" }, p);
  }));
  const matches = new Map(), used = new Set();
  for (const mode of ["exact", "corrected", "updated"]) {
    const claims = new Map();
    fresh.forEach((p, i) => {
      if (matches.has(i)) return;
      const choices = candidates[i].filter(was => !used.has(was) && ["w", "d", "h"].every(k =>
        mode === "updated" || (mode === "corrected" && k in (was.own || {})) || was[k] === p[k]));
      const pictured = choices.filter(was => p.image && was.image === p.image);
      const pool = pictured.length ? pictured : choices;
      const priced = pool.filter(was => was.price === p.price && was.currency === p.currency);
      const was = pool.length === 1 ? pool[0] : priced.length === 1 ? priced[0] : pool.find(was => was.id === p.id);
      if (was) claims.set(was, claims.has(was) ? null : i);
    });
    for (const [was, i] of claims) {
      if (i === null) continue;
      matches.set(i, was);
      used.add(was);
    }
  }
  return matches;
}

/* A newer copy of the same catalogue: prices and sizes follow it, a type or
   size the user set stays, and a product that is no longer listed is kept but
   marked. -> { products, added, changed, gone } */
export function mergeProducts(old, fresh) {
  const before = new Set(old.map(p => p.id)), seen = new Set();
  const matches = matchSaved(old, fresh);
  const reserved = new Set([...before, ...fresh.map(p => p.id)]);
  let added = 0, changed = 0, gone = 0;
  const products = fresh.map((p, i) => {
    const was = matches.get(i);
    if (!was) {
      added++;
      if (!before.has(p.id)) return p;
      let n = 1;
      while (reserved.has(p.id + n)) n++;
      const id = p.id + n;
      reserved.add(id);
      return { ...p, id };
    }
    seen.add(was.id);
    if (was.price !== p.price || was.currency !== p.currency) changed++;
    return { ...p, id: was.id, ...was.own, ...(was.own && { own: was.own }) };
  });
  for (const p of old) if (!seen.has(p.id)) { if (!p.gone) gone++; products.push({ ...p, gone: true }); }
  return { products, added, changed, gone };
}

/* Every word must be found; numbers may be a size ("sofa 220"). */
export function searchProducts(catalogs, query = "", { type = "", max = 200 } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean), found = [[], []];
  for (const c of catalogs) for (const p of c.products) {
    if (type && p.type !== type) continue;
    const hay = [p.name, p.brand, p.series, p.sku, p.gtin, p.category, p.colorName, p.material, c.name].join(" ").toLowerCase();
    if (!words.every((w) => hay.includes(w) || (/^\d+$/.test(w) && [p.w, p.d, p.h].some((v) => v && Math.abs(v - Number(w)) < 1)))) continue;
    found[!p.type || p.gone || p.issues?.includes("part") ? 1 : 0].push({ catalog: c, product: p }); // covers and spare parts last
  }
  const rows = found.flat();
  return { rows: rows.slice(0, max), total: rows.length };
}
