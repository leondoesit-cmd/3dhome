/* K2 naming: names from OpenCascade's own history (the record
   cad_kernel/naming_history.js takes inside a boolean, fillet or chamfer).

   extractBrepTopology calls this after it has bound the expected names and
   given every unmatched subshape a generated ordinal. Each unmatched
   subshape traced to a named input subshape receives a history name:
     - the one piece that replaced it keeps the parent's name;
     - the pieces of a split one are `parent~k` (k by position along the
       pieces, 1-based) with `aliasOf: parent`.
   The ordinal it would have had stays reachable as `legacyPersistentId`, so a
   saved reference to it still resolves exactly. Extraction reserves the
   pieces of verified edge splits for this pass.
   `raw` items carry kind, transportOrdinal, persistentId and descriptor;
   `pool` is the set of items no expected name took; `used` the names taken.
   A piece stays owned by the operation that made it: a support reference is
   staged in its owner's own result (stageFeatureId), where only it exists. */
const point = (item) => {
  const d = item.descriptor || {}, b = d.bounds;
  if (b?.min && b?.max) return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2];
  const p = d.origin || d.center || { x: 0, y: 0, z: 0 };
  return [p.x, p.y, p.z];
};

function byPosition(a, b) {
  const p = point(a), q = point(b);
  for (let i = 0; i < 3; i++) if (Math.abs(p[i] - q[i]) > 1e-7) return p[i] - q[i];
  return String(a.signature || "").localeCompare(String(b.signature || ""));
}

export function applyHistoryNames(raw, pool, history, used) {
  if (!history) return;
  const byOrdinal = { face: new Map(), edge: new Map() };
  raw.forEach((item) => byOrdinal[item.kind]?.set(item.transportOrdinal, item));
  const claimed = new Set();
  ["face", "edge"].forEach((kind) => {
    const entries = [...(history[kind] || [])];
    if (kind === "edge") entries.sort((a, b) => Number(b.pieces.length > 1) - Number(a.pieces.length > 1));
    entries.forEach(({ parent, pieces, ancestors = [] }) => {
      const all = [...new Set(pieces)].map((n) => byOrdinal[kind].get(n)).filter(Boolean).sort(byPosition);
      all.forEach((item, at) => {
        if (!pool.has(item) || claimed.has(item)) return;
        const name = all.length === 1 && !used.has(parent) ? parent : parent + "~" + (at + 1);
        if (used.has(name)) return;
        claimed.add(item);
        used.add(name);
        item.legacyPersistentId = item.persistentId;
        item.persistentId = name;
        const lineage = name === parent ? ancestors : [parent, ...ancestors];
        if (lineage.length) [item.aliasOf, ...item.aliasAncestors] = lineage;
      });
    });
  });
}

/* A name an earlier build gave by ordinal, mapped to the name it has now. */
export function legacyIdMap(topology) {
  const map = new Map();
  (topology || []).forEach((item) => { if (item.legacyPersistentId) map.set(item.legacyPersistentId, item.persistentId); });
  return map;
}

/* The pieces of `id` in a body's published topology: its split children. */
export function aliasPieces(id, topology, kind) {
  return (topology || []).filter((item) => (!kind || item.kind === kind)
    && (item.aliasOf === id || item.aliasAncestors?.includes(id)));
}
