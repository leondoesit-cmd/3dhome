// Which feature results the exact CAD worker may hand back to the rebuild
// instead of computing them again. A restored result skips only the feature's
// builder; everything the rebuild does before it (reference and sketch
// resolution, linked-sketch updates) still runs. So a type qualifies when its
// builder's only output is its body and names, or when what else it writes is
// recorded with the body and replayed (see workerCacheRecord). A worker may
// restore one only after its entire upstream geometry key matches.
//
// Two kinds:
// - PERSISTED: expensive operations whose serialized BREP is also kept across
//   reloads (native_body_store). A union is always passed through the same
//   transport representation when built, so a restored one is identical.
// - LIVE: kept only as the native body the worker already holds, never
//   serialized. Cheap primitives (serializing costs more than building them),
//   the other booleans (a serialized round trip changes OCCT's surface
//   sharing, which downstream fillets depend on) and sketch-driven extrusions
//   and revolves, whose recorded side effects live with the body.
const PERSISTED = new Set(['shell', 'draft', 'union', 'fillet', 'chamfer']);
const LIVE = new Set(['box', 'cylinder', 'sphere', 'subtract', 'intersect', 'boolean', 'extrude', 'revolve']);

export function isWorkerCacheBody(type) {
  return PERSISTED.has(type) || LIVE.has(type);
}

export function persistsWorkerCacheBody(type) {
  return PERSISTED.has(type);
}

// The sketch an extrusion's builder reads, as regenerateFeatures picks it.
function extrusionSketchId(feature, sketchIds) {
  return feature.params?.sketchId || (typeof feature.sketch === 'string' ? feature.sketch : null)
    || (feature.inputs || []).find(id => sketchIds.has(id)) || null;
}

// What a finished run must remember beside a feature's body so a later
// restore reproduces the run exactly, or null when the feature must not be
// restored this time.
// - extrude: its resolved parameters (`resolvedExtrusions`, read by later
//   features and by the editor's projection sync). Its builder may also write
//   an associative-boundary update for its sketch; that is not replayed, so an
//   extrusion whose sketch got any boundary update in the run is not kept.
export function workerCacheRecord(feature, run, document = {}) {
  if (!isWorkerCacheBody(feature?.type)) return null;
  if (feature.type !== 'extrude') return {};
  const sketchIds = new Set((document.sketches || []).map(sketch => sketch.id));
  const sketchId = extrusionSketchId(feature, sketchIds);
  if (sketchId && run?.boundaryUpdates?.has(sketchId)) return null;
  if (!run?.resolvedExtrusions?.has(feature.id)) return null;
  return { resolvedExtrusion: structuredClone(run.resolvedExtrusions.get(feature.id)) };
}
