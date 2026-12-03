// K2 naming, the "pieces" rule: a finishing feature (fillet, chamfer) names
// edges by persistent id. When an earlier feature splits a named edge (a slot
// across it), the pieces get new names and the old one is gone from the input
// body. The kernel used to skip that id without a word, so part of the
// selection silently dropped out. Here a missing id becomes its pieces,
// flagged as a split, or is reported as consumed when nothing is left of it.
// OpenCascade's history names the pieces `id~k` (aliasOf id).
import { aliasPieces } from "./history_names.js";

/* ids: the resolved edge ids; resolutions: the feature's topology run;
   topology: the input body's published topology; has(id): whether the kernel
   can find that edge in the input body (brep.subshapes, which is what the
   finishing operation looks up). Without `has` the published topology
   decides. Returns the ids to use and any issues to report for `feature`. */
export function splitEdgeIds(ids, resolutions, topology, feature, has) {
  if (!topology || !topology.length) return { ids: ids, issues: [] };
  const published = new Set();
  topology.forEach((e) => {
    if (e.kind !== "edge") return;
    published.add(e.persistentId);
    (e.memberPersistentIds || []).forEach((id) => published.add(id));
  });
  const present = { has: has || ((id) => published.has(id)) };
  const out = [], issues = [], name = (feature && (feature.name || feature.id)) || "";
  const descendants = (id) => aliasPieces(id, topology, "edge").filter((piece) => present.has(piece.persistentId));
  ids.forEach((id) => {
    const resolved = resolutions?.find((entry) => entry.reference?.persistentId === id)?.topology?.persistentId;
    const direct = present.has(id);
    const pieces = descendants(id);
    if (!pieces.length && !direct && resolved && resolved !== id) pieces.push(...descendants(resolved));
    if (pieces.length) {
      pieces.forEach((p) => { if (!out.includes(p.persistentId)) out.push(p.persistentId); });
      issues.push({ severity: "warning", code: "topology-reference-split", featureId: feature && feature.id, reference: id,
        pieces: pieces.map((p) => p.persistentId), message: name + " uses " + pieces.length + " pieces of " + id + ", which an earlier feature split" });
    } else if (direct || (resolved && present.has(resolved))) {
      const target = direct ? id : resolved;
      if (!out.includes(target)) out.push(target);
    } else {
      issues.push({ severity: "warning", code: "topology-reference-consumed", featureId: feature && feature.id, reference: id,
        message: name + " skipped " + id + ": an earlier feature removed it" });
    }
  });
  return { ids: out, issues: issues };
}

/* Add a feature's published topology to the rebuild's registry. A name an
   earlier build gave by ordinal (legacyPersistentId) resolves to the item
   history renamed, unless a real item has that name. */
export function publishTopology(registry, items) {
  (items || []).forEach((item) => {
    if (!registry.byPersistentId.has(item.persistentId)) registry.list.push(item);
    registry.byPersistentId.set(item.persistentId, item);
  });
  (items || []).forEach((item) => {
    const legacy = item.legacyPersistentId;
    if (legacy && !registry.byPersistentId.has(legacy)) registry.byPersistentId.set(legacy, item);
  });
  return registry;
}
