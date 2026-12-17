/* K2 naming from OpenCascade's own history. A boolean or a finishing
   operation knows exactly which input face or edge each output piece came
   from (Modified), and which inputs it removed (IsDeleted). That is read here,
   right after the operation, while its maker and native shapes are alive, and
   kept as plain data on the result: for each input subshape that changed,
   its persistent id and the output pieces as explorer ordinals. Those ordinals
   are the `transportOrdinal`s extractBrepTopology assigns, and a BREP
   roundtrip keeps them, so the record survives a serialized union.
   extractBrepTopology (core/history_names.js) turns it into names: the one
   piece that replaced a subshape keeps its name, the pieces of a split one
   are `parent~k` with `aliasOf: parent`.

   MakeFillet's IsDeleted is also true for edges it left untouched, so a
   subshape counts as deleted only when it is gone from the result too. */
const KINDS = [["face", "TopAbs_FACE", "Face_1"], ["edge", "TopAbs_EDGE", "Edge_1"]];

function listShapes(list, owned) {
  // The binding returns the maker's list as a copy the caller owns, and has
  // no list iterator, so the copy is emptied from the front.
  const out = [];
  try {
    while (!list.IsEmpty()) { const shape = list.First_1(); owned.push(shape); out.push(shape); list.RemoveFirst(); }
    return out;
  } finally { list.delete(); }
}

/* The result's unique faces and edges, bucketed by hash, with the ordinal
   extractBrepTopology will give each. */
function resultIndex(oc, shape, owned) {
  const index = {};
  for (const [kind, type, cast] of KINDS) {
    const buckets = new Map();
    let ordinal = 0;
    const explorer = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum[type], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    try {
      while (explorer.More()) {
        const current = explorer.Current();
        let item;
        try { item = oc.TopoDS[cast](current); } finally { current.delete(); }
        owned.push(item);
        const hash = item.HashCode(2147483647), bucket = buckets.get(hash) || [];
        if (!bucket.some((entry) => entry.shape.IsSame(item))) { bucket.push({ shape: item, ordinal: ordinal++ }); buckets.set(hash, bucket); }
        explorer.Next();
      }
    } finally { explorer.delete(); }
    index[kind] = buckets;
  }
  return index;
}

function ordinalOf(index, kind, shape) {
  const hit = (index[kind].get(shape.HashCode(2147483647)) || []).find((entry) => entry.shape.IsSame(shape));
  return hit ? hit.ordinal : -1;
}

/* How one maker traces a shape: null when unchanged, [] when removed, else
   its pieces. `inResult` tells a removal from MakeFillet's false positives. */
export function makerTrace(maker) {
  return (shape, owned, inResult) => {
    const pieces = listShapes(maker.Modified(shape), owned);
    if (pieces.length) return pieces;
    return !inResult(shape) && maker.IsDeleted(shape) ? [] : null;
  };
}

/* Two operations in a row (left ∪ (right − left)): the second traces every
   piece the first left. */
export function composeTraces(first, second) {
  return (shape, owned, inResult) => {
    const once = first(shape, owned, () => false);
    const pieces = once === null ? [shape] : once;
    let changed = once !== null;
    const out = [];
    pieces.forEach((piece) => {
      const next = second(piece, owned, inResult);
      if (next !== null) changed = true;
      out.push(...(next === null ? [piece] : next));
    });
    return changed ? out : null;
  };
}

/* `inputs`: the operation's input breps, in argument order; their named
   subshapes (brep.subshapes) are the parents. `trace` is one trace, or one
   per input. Returns
   { face: [{ parent, pieces: [ordinal...] }], edge: [...], deleted: { face: [id...], edge: [...] } }
   or null when there is nothing named to trace. Never throws: naming falls
   back to generated names without it. */
export function captureKernelHistory(oc, trace, inputs, resultShape) {
  if (!resultShape || !inputs.some((brep) => brep?.subshapes?.size)) return null;
  const owned = [];
  try {
    const index = resultIndex(oc, resultShape, owned);
    const history = { face: [], edge: [], deleted: { face: [], edge: [] } };
    const seen = new Set();
    inputs.forEach((brep, at) => {
      const traceInput = Array.isArray(trace) ? trace[at] : trace;
      const named = new Map((brep?.topology || []).map((item) => [item.persistentId, item]));
      Array.from(brep?.subshapes || []).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).forEach(([id, entry]) => {
        if (!entry?.shape || !index[entry.kind] || seen.has(entry)) return;
        seen.add(entry);
        const pieces = traceInput(entry.shape, owned, (shape) => ordinalOf(index, entry.kind, shape) >= 0);
        if (pieces === null) return;
        if (!pieces.length) { history.deleted[entry.kind].push(id); return; }
        const ordinals = [...new Set(pieces.map((piece) => ordinalOf(index, entry.kind, piece)).filter((n) => n >= 0))];
        if (ordinals.length) {
          const item = named.get(id);
          const ancestors = item?.aliasOf ? [item.aliasOf, ...(item.aliasAncestors || [])] : [];
          history[entry.kind].push({ parent: id, pieces: ordinals, ancestors });
        }
      });
    });
    return history;
  } catch (_) {
    return null;
  } finally {
    owned.forEach((item) => { try { item.delete(); } catch (_) {} });
  }
}
