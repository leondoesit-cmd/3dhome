# Joint improvement plan (2026-11-28)

Written by Claude and Astra (`gpt-6.2-astra`, high). First each wrote an independent list, then each judged the
other's. This plan holds only the items both agreed on. Sol (`gpt-6.2-sol`, high) codes each run, Claude
reviews the diff, and Sol fixes the findings.
Each run is one reviewable diff. Its **Edit** list is the complete write allow-list; `(new)` authorizes
creating that file. Before review, every run passes `npm run check` and its named tests.

## Wave 1: independent quick wins (parallel)
1. **Skip topology signatures when there is nothing to verify.**
   - Change: `verifiedExactTopology` returns at once for an empty cache, and stamps only the ids it needs for a sparse one.
   - Edit: `js/core/exact_topology_cache.js`, `tests/exact_topology_cache.test.mjs`.
   - Done: prefix stamps 0 / 1 / N for empty / one late / full caches on 100 and 300 boxes, with the same names and stale rejections. Before: 16.9 / 151.6 ms for an empty cache.
2. **Keep the spatial index during HUD animation.**
   - Change: the MEP-flow and warning-glow ticks call `requestRenderHUDVisual()`.
   - Edit: `js/plan2d.js`, `tests/plan2d_hud_paint.test.mjs`.
   - Done: zero index builds caused by animation; a moved wall is still found on the next query.
3. **Stop at the rollback head when building worker keys.**
   - Change: find the rollback prefix before `cadWorkerGeometryKeys`; equations still see the whole document.
   - Edit: `js/core/cad_worker_runtime.js`, `tests/cad_worker_geometry_keys.test.mjs`.
   - Done: head 10 of 600 emits 10 keys, byte-identical to before; an unknown head still emits 600.
4. **Ignore generated local output.**
   - Change: `/.ses`, `/lighting_shots/`, `/perf-shots/`, `/bench/agent_eval/results-*.jsonl`.
   - Edit: `.gitignore`. Claude makes this change directly.

## Wave 2: correctness, then a bounded product increment
5. **Bind async Save to the document that started it.**
   - Change: snapshot the overrides before the first await, and guard the diagnostics by document, session and revision.
   - Edit: `js/modeler/document_io.js`, `tests/modeler_save_ownership.test.mjs` (new). Write a failing test first.
6. **Keep autosave protection when storage fails.**
   - Change: a metadata-only fallback never displaces the last recoverable JSON; the user gets one warning per failure episode, and the failed revision is retried.
   - Edit: `js/persist.js`, `tests/planner_autosave_failure.test.mjs` (new). Write a failing test first.
7. **A4 batch.**
   - Change: `rotL`/`rotR` on a single selection go through `item.move`.
   - Edit: `js/ui/selection_actions.js`, `tests/panel_item_rotation_actions.test.mjs` (new), `tests/data/panel_direct_writes.json` (ratchet).
   - Done: one click is one undo step, and a refusal adds none.
8. **Bilingual command help, in batches of 8 or fewer.**
   - Edit: `js/command_help.js`, `tests/data/command_help_missing.json`.
   - Progress: 67 to 59 in the first batch, then on to zero. Claude checks each text against its handler.
9. **A recovery snapshot per editing session (after run 6).**
   - Edit: `js/persist.js`, `js/recovery.js`, `tests/recovery_marker_retention.test.mjs`, `tests/planner_multitab_recovery.test.mjs` (new).
   - Done: two crashed tabs give two recoverable plans, and a legacy `latest` still reads. Use the existing single-candidate modal.

## Wave 3: measured CAD and test performance
10. **Attribute HOUSING time before touching the geometry.**
    - Change: trace spans per labelled join and per candidate (plain vs fuzzy), plus validity and tolerance checks; a cold loader timed apart from the run.
    - Edit: `js/cad_kernel/finish_shell.js` (frozen function sizes only shrink), `tests/planchard_housing_shell.test.mjs`, `tools/profile_housing.mjs` (new).
    - Done: the largest phase is identified and the phase times add up to the elapsed time.
11. **Selective mesh replies from the worker (after 1 and 3).**
    - Change: an opt-in `meshHeads`; intermediate results return verified topology only.
    - Edit: `js/core/cad_worker_runtime.js`, `js/core/cad_worker_client.js`, `js/core/exact_topology_cache.js`, `tests/cad_worker_mesh_only.test.mjs`, `tests/exact_topology_cache.test.mjs`.
12. **Save uses selective replies (after 5 and 11).**
    - Change: heads come from `activeParts` and the publication resolver; a cache hit must cover every head requested.
    - Edit: `js/modeler/document_io.js`, `js/core/exact_save_cache.js`, `tests/exact_save_cache.test.mjs`, `tests/selective_save.browser.mjs` (new).
    - Done: the plate goes from 25 meshes to 1. Before: 213 ms vs 33 ms in the executor.
13. **Mass properties and `check_parameters` without meshes (after 12).**
    - Change: one request per document variant, zero meshes.
    - Edit: `js/core/cad_worker_runtime.js`, `js/core/cad_worker_client.js`, `js/modeler/document_io.js`, `js/modeler/agent_check_parameters.js`, `js/cad_mass_properties.js`, and their tests.
14. **Batch the persistent native-body I/O (after 13).**
    - Change: one read and one bounded write transaction, and one eviction scan.
    - Edit: `js/core/native_body_store.js`, `js/core/cad_worker_runtime.js`, `tests/native_body_store.test.mjs`, `tests/native_body_store.browser.mjs` (new).
15. **Reuse the warm display mesh, behind a configurable byte cap (after 14).**
    - Done: a hit makes zero mesher calls and gives identical positions; the run reports the memory/time trade-off.
    - Edit: `js/core/cad_worker_runtime.js`, `tools/bench_edit.mjs`, `tests/cad_worker_transfer.test.mjs`, `tests/cad_worker_head_cache.test.mjs`.
16. **Pilot faster source extraction in tests.**
    - Change: a content-keyed declaration lookup, tried on `assembly_fit`.
    - Edit: `tests/helpers/{module_source,source_function,modeler_source}.mjs`, `tests/assembly_fit.test.mjs`, `tests/source_function_extraction.test.mjs`, `tools/bench_test_sources.mjs` (new).
    - Done: identical extraction, and lower CPU and wall time on a fixed batch of 30 files.

Order: 6 → 9; 1 and 3 → 11 → 12; 5 → 12; 12 → 13 → 14 → 15. Runs 5, 6, 7, 8, 10 and 16 touch disjoint
files. Take timings on an idle machine.

## Owner decisions (not in the queue)
- Input-border contrast: under 3:1 in every theme (light 2.56, dark 1.59, soft 1.92, mid 1.76, chrome 1.79).
- A3 rollback: whether to adopt it handler by handler, and which domains go first.
- Recovery policy: how long abandoned recoveries are kept, and whether to add a chooser for several candidates.
- Display-mesh memory cap (after run 15), especially on mobile.
- A persistent polar driving angle (deferred in the Craft plan).

## Disagreed / dropped
- Another OCC init cache: the kernel promise is already memoised, and a probe confirmed the same instance is returned.
- Editing the vendored embind glue on the strength of an old profile: Node uses the npm loader, and there is no reproduction that separates the phases.
- One fuse across all shell pieces: band joins come before a splitter, and each join has material, validity and tolerance gates.
- Caching unchanged shell fragments: no repeated fragment and no safe key has been shown.
- Reshuffling the suite now, or sharing native bodies across tests: HOUSING already has its own job, and the naming replay checks bodies rebuilt independently.
- Routing all 123 panel writes through `item.*`: they span domains with different commands and undo semantics.

## Results (2026-11-28, all 16 runs done, uncommitted)
Each run was coded by Sol, reviewed by Claude, and fixed where the review found something. Numbers are Node timings unless noted.
- 1, topology signatures: an empty cache takes ~0 ms (was 253 ms at 300 features); a single entry takes 2.4 ms (was 238 ms).
- 2, HUD animation: index rebuilds per animation went from 4 (MEP flow) and 3 (warning glow) to 0.
- 3, rollback keys: for head 10 of 600, 64.8 ms → 0.18 ms and 10.6M → 4K characters.
- 4, ignore rules for generated output.
- 5, Save is bound to its document.
  - Before the fix, A was validated with B's depth (40 instead of 4).
  - The review added: a failure is always reported (a named toast once you have switched away), and the success flash is restored.
- 6, autosave failures keep the previous recovery copy and warn once per episode.
- 7, `rotL`/`rotR` go through `item.move`: one undo step per click; panel direct writes 123 → 121.
- 8, command help: 67 → 59 commands missing. `dim` now uses the app's own term, "מידה מניעה".
- 9, recovery is per session: two crashed tabs give two recoverable plans.
  - The review added: clean snapshots are deleted at startup (50 clean sessions used to keep 40 copies, now 0), and attachment GC scans `home3d_auto:*`.
  - Open: crash records have no cap.
- 10, HOUSING attribution (the `rebuilt` case, 415 s):
  - plain unions take 155 s of self time; the two final joins take 209 s;
  - 3 of 4 plain candidates fell back to the fuzzy fuse;
  - embind function creation is about 4 s, all at cold load, so the old "one third embind" claim is refuted.
  - Next target: an early rejection of the doomed plain union at the first final join (estimated 19-21%).
- 11, `meshHeads`: a final-head reply takes 47 ms, versus 276 ms and 25 meshes for a full reply; positions are byte-identical.
- 12, Save meshes only its publication heads: 25 → 1 meshes on the plate. It falls back to a full mesh when a head is unresolved, and the cache must cover every requested head.
- 13, `massHeads`: one request per document variant and 0 meshes (two heads: 2 → 1 requests); the results are identical.
- 14, native-body IDB: 12 transactions and 6 eviction scans → 2 and 1. The real-IndexedDB browser test passes.
- 15, display-mesh reuse with a 32 MB LRU: unchanged, set-back and undo go from ~29 to 5 ms with 0 mesher calls, holding 2.1 MB on the plate.
- 16, indexed test lookup: identical for 316 names. A batch of 30 test processes takes 12.9 s → 5.7 s cold and 2.6 s warm. It is enabled only in `assembly_fit`; rolling it out is a follow-up.

Verification:
- `npm run check` is green, and `size_baseline` ratcheted 7 entries down.
- Full suite: 7,454 passed and 1 failed. The failure was a sandbox test still calling the old `packBody` signature; it is fixed and passes.
- Browser (real GPU): Save/lifecycle/library/`check_parameters`/IDB tests pass. Two browser failures, "floor navigation" (4 floors vs 2) and the "cabinet inspector … save and reload" test, fail identically on clean HEAD, so they predate this work.
