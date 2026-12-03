# Performance log, 2026-11-26: the Craft adoption plan, speed phase

Plan: adopt the measured speed ideas from SolidCraft (`docs/perf.md` there): a
profiler first, an edit benchmark, then the per-feature evaluation cache.
Each entry gives the method, the machine and before/after numbers.

## S3: a span profiler for the exact CAD worker

`js/core/trace_spans.js` records nested spans in five categories:
- `command`: each worker request;
- `feature`: each feature of a rebuild, timed from its progress event;
- `kernel`: the heavy OpenCascade entry points, wrapped at the `js/cad_kernel.js` re-export;
- `sketch` and `import`: reserved for the next steps.

Off, a span is one boolean test and a direct call. On, it keeps up to 200,000
spans. `summarizeSpans` reports self and total time per name; self time is a
span's time less the spans nested inside it.

Ways to use it:
- In the browser: `await __mfTrace.start()`, do the work, `await __mfTrace.dump({top: 30, trace: true})`, then `__mfTrace.chromeTrace(dump)` for chrome://tracing or ui.perfetto.dev. The page and the worker are separate rows.
- In Node: `node tools/bench_edit.mjs --trace`.

Every regenerate reply now carries `buildMs` per feature, measured whether or
not tracing is on, for the timeline tooltip (plan item I1).

## S1a: `tools/bench_edit.mjs`, the before numbers

How the benchmark works:
- Headless Node on the OCC WASM kernel, through `createCadWorkerExecutor`, the worker's own code path.
- One executor per run keeps its cache between steps, as the app's worker does.
- It asks for the head body only, like the editor's viewport rebuild.
- Each cell is the median of 3 runs. "Recomputed" is features visited minus features restored from the cache.
- Machine: Windows 11, Node 24, a quiet desktop.

| plate-bosses (27 features) | ms | Recomputed | From cache |
|---|---:|---:|---:|
| build | 568 | 27 | 0 |
| unchanged rebuild | 196 | 15 | 12 |
| edit late parameter (hole radius) | 559 | 27 | 0 |
| set it back | 191 | 15 | 12 |
| edit early parameter (plate width) | 557 | 27 | 0 |
| undo | 193 | 15 | 12 |
| redo | 189 | 15 | 12 |

| stacked-cuts (9 features) | ms | Recomputed | From cache |
|---|---:|---:|---:|
| build | 170 | 9 | 0 |
| unchanged rebuild | 123 | 7 | 2 |
| edit late parameter (bore) | 175 | 9 | 0 |
| set it back | 123 | 7 | 2 |
| edit early parameter (width) | 167 | 9 | 0 |
| undo | 121 | 7 | 2 |
| redo | 123 | 7 | 2 |

What the numbers show:
- **A late edit recomputes everything.** Changing only the hole radius (the last two features) rebuilds all 27 and restores nothing.
  - Every cache key includes the document's whole parameter table: `common.parameters` in `cadWorkerGeometryKeys`.
  - So any parameter change misses every key, including keys of features that never read that parameter.
- **"Nothing changed", set back, undo and redo still recompute 15 of 27.** Only shell, draft, union, fillet and chamfer bodies are cached; boxes, cylinders and the cut are rebuilt every time.
- **Profiler, all 42 rebuilds of both models:**
  - booleans are 5.2 s of self time and meshing the head 2.5 s;
  - serializing and deserializing cached bodies cost 0.46 s and 0.37 s;
  - the first build of a process puts about 5 s of WASM load into its first feature (shown as "Plate").

Targets for S1:
- A late edit recomputes 2 features, the hole and the cut.
- Set back, undo and redo recompute 0.
- An unchanged rebuild recomputes 0.

## S2: a scoped cancel keeps the worker and its cache

Before, `cancel(scope)` terminated the CAD worker and rejected every pending
job whenever that scope had work in flight. `queueExactFeaturePreview` cancels
the `finish` scope at every parameter change, so scrubbing a fillet radius or
a shell thickness restarted the worker on each step. Each restart:
- re-ran Emscripten's start-up (the compiled module itself is cached on the page);
- emptied the in-memory body cache;
- and rejected any rebuild queued behind the preview.

Now a scoped cancel ends only that scope's jobs:
- The worker gets `{cancel: ids}`. A cancelled job still in the queue is skipped. A running one is aborted through its `AbortController`, which `regenerateFeatures` checks between features.
- A cancelled job's late result is ignored.
- Only a cancelled job that has started and is still running 3 s later (a native call that cannot be interrupted) terminates the worker.
- A rebuild queued ahead of the preview never starts that clock.

A finish preview also passes `coalesceKey: 'finish:'+id`, so superseded previews still waiting in the queue are dropped by the worker.

A 20-step scrub (one finish request every 30 ms, each one started before the
next cancel), counted with the client's own code:

| | Worker starts |
|---|---:|
| before (HEAD `cad_worker_client.js`) | 20 |
| after | 1 |

Tests:
- `tests/cad_worker.test.mjs`:
  - a scoped cancel keeps the worker;
  - an abort affects only its own scope;
  - the watchdog terminates a stuck job;
  - the watchdog spares a long rebuild queued ahead.
- `tests/cad_worker_bootstrap.test.mjs`: the worker skips a cancelled queued job and aborts a running one.

## S1, step 1: cache keys hold only the parameters a feature reads

Every cache key used to carry the whole parameter table, so changing any
parameter missed every cached body.

`createParameterScope` (`js/core/cad_worker_runtime.js`) puts a parameter into
a feature's key only when the feature, or one before it (keys are cumulative),
reads the parameter in a string value (`"$holeR"`, `"w*2"`). It deliberately
over-includes:
- every parameter any sketch constraint or variable names is in every key, because sketch equations are document-wide;
- so is a parameter whose name is not a plain identifier;
- a parameter's expression brings in the parameters it reads;
- object keys are not matched, so a parameter named `d` is not "read" by every box.

A false match only costs a cache miss; it never returns a stale body. Overrides
are scoped the same way.

`node tools/bench_edit.mjs --runs 3`, same machine:

| plate-bosses (27 features) | before ms (recomputed) | after ms (recomputed) |
|---|---:|---:|
| edit late parameter (hole radius) | 559 (27) | 213 (15) |
| edit early parameter (plate width) | 557 (27) | 570 (27) |
| set back, undo, redo, unchanged | 189–196 (15) | 189–201 (15) |

| stacked-cuts (9 features) | before | after |
|---|---:|---:|
| edit late parameter (bore) | 175 (9) | 119 (7) |

A late edit is 2.6× faster on the 27-feature part. The 15 features still
recomputed in every step are the types the cache doesn't hold: boxes,
cylinders and the cut. Step 2 of S1 targets those, so that set back, undo and
redo reach 0.

Tests (`tests/cad_worker_geometry_keys.test.mjs`):
- a late-only parameter keeps earlier keys;
- sketch-driven, non-identifier and expression-linked parameters stay tracked;
- overrides are scoped;
- a Hebrew-named parameter read by a reference is tracked.

## S1, step 2: live bodies, primitives and booleans restored too (2026-11-27)

What step 1 left: set back, undo and redo still recomputed every feature whose
type the cache didn't hold. On the test parts those were boxes, cylinders and
cuts, 15 of 27 features. The rebuild loop checks every input with
`results.has`, so skipping inputs would have meant editing the frozen
`regenerateFeatures`. Instead the worker now keeps native bodies alive between
rebuilds and restores the inputs as well:
- **Live bodies.** The executor keeps each cacheable result's native body by geometry key, for the last 8 rebuilds and at most 1,024 bodies.
  - It hands the body straight back to the next rebuild through `cachedResults`, with no serialize/deserialize round trip.
  - A body the live cache holds is never released with its run (`releaseRun`, also passed to the interference, assembly-STEP and assembly-print paths).
  - An entry whose native shape is gone, or whose feature failed after restore, is dropped, never reused.
- **Wider types** (`js/core/worker_body_cache.js`):
  - `box`, `cylinder`, `sphere`, `subtract`, `intersect` and `boolean` are now restored too, as live bodies only. Serializing a primitive costs more than building it, and a serialized round trip of a non-union boolean changes OCCT's surface sharing, which downstream fillets depend on.
  - The five expensive types (shell, draft, union, fillet, chamfer) are still also persisted.

`node tools/bench_edit.mjs --runs 3`:

| plate-bosses (27 features) | baseline | step 1 | step 2 |
|---|---:|---:|---:|
| unchanged rebuild | 196 ms (15) | 201 ms (15) | **24 ms (0)** |
| edit late parameter | 559 ms (27) | 213 ms (15) | **116 ms (2)** |
| set back | 191 ms (15) | 199 ms (15) | **24 ms (0)** |
| edit early parameter | 557 ms (27) | 570 ms (27) | 593 ms (27) |
| undo | 193 ms (15) | 196 ms (15) | **22 ms (0)** |
| redo | 189 ms (15) | 189 ms (15) | **23 ms (0)** |

| stacked-cuts (9 features) | baseline | step 2 |
|---|---:|---:|
| unchanged / set back / undo / redo | 121–123 ms (7) | **10–12 ms (0)** |
| edit late parameter | 175 ms (9) | **74 ms (2)** |

Undo and set back are about 8.5× faster on the larger part. An early edit
still rebuilds everything after it, as it must.

What is still not covered:
- sketch-driven `extrude`, `cut` and `revolve`, which write `resolvedExtrusions`, `boundaryUpdates` and sketch changes during the rebuild;
- holes, patterns, sweeps and lofts.

A typical sketch-based part therefore gets less of this until those features
return a replayable record.

Tests:
- `tests/feature_eval_cache.test.mjs`:
  - every step of an 8-step edit session on one warm executor equals the same document built from scratch (volume, area, face names, edge count, bindings, issues);
  - set back, undo and redo recompute 0;
  - an early head feeds a later full rebuild;
  - the live cache stays at or below its ceiling over 32 distinct edits and still answers exactly;
  - a topology request does not release live bodies.
- `tests/worker_body_cache.test.mjs` is updated for the new policy.

## S1, step 3: sketch-driven extrusions and revolves are restored too (2026-11-27)

On a restore the rebuild skips only a feature's builder; reference and sketch
resolution before it still run. Two builder types were added:
- **Revolve** writes nothing but its body, so it is restored as is.
- **Extrude** also records its resolved parameters (`resolvedExtrusions`), which later features and the editor's projection sync read.
  - The worker now stores them with the live body (`workerCacheRecord`).
  - It seeds a restoring rebuild with them, through `options.restoredExtrusions` on the one line in `regenerateFeatures` that creates the map, so the frozen function does not grow.
  - An extrusion's builder can also write an associative-boundary update for its sketch, which is not replayed. An extrusion whose sketch got any boundary update in the run is therefore not kept.

`node tools/bench_edit.mjs --runs 3 --model sketched-plate`: the editor's own canonical path, with a sketched plate, 6 bosses added by profile extrusions and 6 Extrude Cuts. That is 25 kernel features after compilation (13 authored, sketch markers not counted). Head body only, as the viewport asks.

| sketched-plate | step 2 only | step 3 |
|---|---:|---:|
| unchanged rebuild | 69 ms (13 recomputed) | **42 ms (0)** |
| edit last hole's sketch | 204 ms (14) | 204 ms (2) |
| set back | 61 ms (13) | **36 ms (0)** |
| edit plate depth (early) | 871 ms (25) | 842 ms (25) |
| undo | 76 ms (13) | **35 ms (0)** |
| redo | 72 ms (13) | **46 ms (0)** |

The late edit costs the same, because its time is the one cut boolean and the
head mesh; it now recomputes 2 features instead of 14.

Tests:
- `tests/feature_eval_cache.test.mjs`: a canonical sketch-based part through a 6-step session equals a fresh build at every step, including its resolved extrusions and boundary-update set; set back, undo and redo recompute 0.
- `tests/worker_body_cache.test.mjs`: the record rules (a copy, refused after a boundary update of its sketch, sketch taken from inputs).

## S4: sketch diagnostics, rank presolve (2026-11-27)

`solveSketch`'s report counts degrees of freedom from the rank of the
Jacobian. For a fully defined sketch with any repeated relation, it also ranks
the Jacobian again once per relation, to name the relations that add nothing.
The block split (`blockRank`) helps only when a sketch falls apart into
independent pieces. One connected sketch was a dense elimination every time.

`js/core/rank_presolve.js` takes SolidCraft's constructive elimination:
- A row with one nonzero entry pins its variable, and rank(J) = 1 + rank(J without that row and column), exactly.
- Clearing the column turns more rows into single-entry rows, so the elimination cascades from a fixed corner through horizontal, vertical and distance chains. Only what is left goes to `blockRank`.
- Only row singletons are taken. After equilibration such an entry is 1, so it is never a borderline tolerance decision.
- The nonzeros are indexed once (`pinnedRankPlan`), and every "rank without this relation" reuses the index.

Connected grid, origin fixed, every edge horizontal or vertical and
dimensioned (closed cells, so the sketch is fully defined with repeated
relations). Full report, best of 3, Node 24:

| Sketch | before | after |
|---|---:|---:|
| grid 10×10 (242 points) | 707 ms | **13.5 ms** |
| grid 10×10, every point 1 mm off before solving | 11,893 ms | **126 ms** |
| grid 14×14 (450 points) | 5,800 ms | **48 ms** |
| rank alone, grid 14×14 (842 × 450) | 195 ms | 0.6 ms |

The "before" column ran while the full test suite was loading the machine, so
the ratios are approximate.

Tests:
- `tests/rank_presolve.test.mjs`:
  - on 400 random sparse matrices with planted singleton chains and duplicate rows, the presolved rank equals the full elimination at tolerances 1e-12, 1e-9 and 1e-6;
  - at tolerance 0 the full elimination can count ~1e-17 round-off as rank, and the presolve never reports more there;
  - grids report the same rank, freedoms, redundancy, repeated relations, conflicts and status as the global (`cluster:false`) path;
  - a floating grid (nothing pinned) passes the whole matrix on.
- The existing `tests/sketch_solver_fast.test.mjs` bit-for-bit checks still pass.

Not done: a 16 ms budget for each drag frame. Measured drag solves are 4–7 ms
at 320 and 640 variables (the independent-piece benchmark). Only a large
connected sketch dragged far off its solution still takes about 100 ms. The
budget needs SolidCraft's continuation, so that a cut-short solve keeps its
branch, before it is safe to add.

## S7: planner undo, measured (2026-11-27); no change made

New probe: `node tools/perf_planner.mjs --only=planner_undo` (real GPU Chrome,
WebGPU).
- It settles the scene's first 3D build, then switches to the plan view.
- It moves 20 items one at a time, each pushing an undo entry, then undoes all 20 and redoes all 20.
- It times the entry push, the synchronous undo or redo, the time until the next painted frame, and the 3D rebuild counters.
- On the tiled scene it also records a CPU profile.

| Scene | push entry | undo | redo | undo → painted frame |
|---|---:|---:|---:|---:|
| apartment, 43 items, 18 walls | 1.8 ms | 21.9 ms | 21.3 ms | 37 ms |
| tiled ×3, 129 items, 54 walls | 2.6 ms | 41.9 ms | 40.9 ms | 140 ms |

(p50 of 20; p95 is within about 1.5× except for single slow frames.)

What this settles:
- **The JSON snapshot is not the cost: 2–3 ms per edit.** The structural sharing the plan considered would save almost nothing, so it is not done.
- **About 12 ms of a large-scene undo is `rebuildProject`:** every item's parametric definition is rebuilt (`sketchDiagnostics`, `cloneDomain`) even when only one item moved.
  - It could be reused per item, keyed by content, but `rebuildDefinition` already stringifies the whole definition for its signature, so that saves only part of it.
  - Definitions are edited in place, so an identity key would be unsafe.
  - Left for now: roughly 15% of an undo.
- **The rest of "undo → painted frame" on the large scene is the hidden 3D pane rebuilding (`rebuild3D` p50 75 ms), and only in this probe.** The probe sends no input events, so `holdRebuild` treats the user as idle. A real Ctrl+Z counts as input, and the hidden pane waits until the user is quiet, as designed.

### S4 correction: where the exact identity stops holding in floating point

The full suite caught one sketch (`tests/planchard_sketchsquare_dof.test.mjs`,
G27): with the presolve it reported "over-constrained" with 3 extra repeated
relations, where the dense path gives "fully-constrained".
- The pins were clean. What differed was the dense step on the rows that were left. The full elimination scales each row by its largest entry; when that entry lies in a removed column, the rest of the row is scaled up, and round-off under 1e-9 counted as rank.
- Fixes in `js/core/rank_presolve.js`:
  - an entry at or under tolerance × its row's largest entry is treated as zero, as the full elimination effectively does (a horizontal line's distance row carries ~1e-12 in y);
  - a pin must be over 1e-6 of its row's largest entry;
  - if a remaining row would still lose its largest entry to a removed column, that rank is taken from the whole matrix, exactly as before.

After the fix, the same grids (machine busier than in the first table):

| Sketch | before presolve | after fix |
|---|---:|---:|
| grid 10×10 | 707 ms | 30–40 ms |
| grid 14×14 | 5,800 ms | 135–141 ms |
| grid 14×14, points 1 mm off before solving | (not finished, minutes) | 431 ms |

G27 and every other solver test pass again.
