/* Which library parts a typed text means: every word is in the part's name
   (active language or the Hebrew base), its type id, the shelves it sits on
   ("bedroom", "kitchen") or its everyday names ("couch", "basin"). The
   library's own box takes any part of a word; `wordStarts` wants the start of
   one, so "door" is not everything on the Outdoor shelf. */
export function searchLibrary(query, { catalog, furn, label, labels, shelf, aliases = {} }, wordStarts = false) {
  const words = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean)
    .map(w => w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  const hay = new Map();
  if (!words.length) return [];
  for (const cat of catalog) for (const sub of cat.sub || []) for (const type of sub.items || []) {
    if (!furn[type]) continue;
    const shelves = [shelf(cat), cat.label, shelf(sub), sub.label].join(" ").toLowerCase();
    if (hay.has(type)) { hay.set(type, hay.get(type) + " " + shelves); continue; }
    hay.set(type, [label(type), labels?.(type), furn[type].label, type.replace(/([a-z])([A-Z])/g, "$1 $2"), aliases[type]].filter(Boolean).join(" ").toLowerCase() + " " + shelves);
  }
  return [...hay].filter(([, text]) => words.every(w => wordStarts ? /[\s(/-]/.test(text[text.indexOf(w) - 1] ?? " ") && text.includes(w) || text.includes(" " + w) : text.includes(w))).map(([type]) => type);
}
