# Craft adoption: interface, kernel and test items (2026-11-27)

The plan is `C:\Users\liron\.claude\plans\recursive-coalescing-meerkat-of-d8c12fd5-a7e5-4617-a501-027d1dcf568f.md`. Speed items are in `docs/performance-2026-11-26.md`. One fragment per change, so parallel work does not conflict (A7).

## Interface

- **I1, timeline issue marks.** `js/core/tree_issue_marks.js`, `js/modeler_tree.js`, `js/modeler/feature_tree.js`, `js/tree_issue_strings.js`.
  - A history row is marked with its worst issue. An error (octagon) and a warning (triangle) differ by icon as well as colour.
  - A folder or section is marked with the worst issue inside it, in a hollow version of the same icon. Clicking that mark opens the folder.
  - The tooltip lists issues by severity, the issues inside, and the build time.
  - The right-click menu gains "Copy error message".
  - Build times come from the worker (`buildMs` per kernel step, added up per authoring feature). They are stored in `document.lastRebuild.buildMs`, never on feature records, so no signature or stamp changes with them.
  - Warning-only rows are no longer styled as errors.
- **I6, Shift+Space.** It steps the part-mode overlap chip (`stepPickCycle`); Space alone still opens the view selector. The chip's tip says so.
- **I8, command search; I10, Messages log; I13, welcome samples.** Done in their own sessions (see those sessions).
- **I12, token gate.** `tools/token_check.mjs` is in `npm run check`.
  - It checks 16 text and control pairs in each of the five themes.
  - It ratchets each stylesheet's count of literal colours.
  - Known misses are in `tools/token_baseline.json`, which may only shrink.
  - Finding: the field border (`--input-border` on `--input-bg`) is under 3:1 in every theme (1.6–2.6). Fixing it darkens every input outline; that is left for a decision.
  - Not done: a colour-blind palette preference.
- **I2, plain-language refusal.** A fillet or chamfer the kernel refuses for its size now says "Radius too large here · largest that fits: 6.25 mm", in the document unit (`js/finish_refusal_text.js`).

## Kernel and test methods (on OCC)

- **K1, typed kernel errors.** `js/cad_kernel/errors.js`.
  - Kinds: Invalid, Unsupported, TooLarge{largest}, NoRoom, Numerical, InvalidResult, Failed, Cancelled.
  - A refused fillet or chamfer finish bisects for the largest size that builds: at most 6 kernel tries, stopped by the job's cancel signal.
  - Kind and size cross the worker boundary.
- **K3, analytic oracle.** `tests/oracle/analytic_cases.json` holds 8 hand-worked parts (primitives, the three booleans, an offset notch, a tube); `tests/kernel_oracle.test.mjs` replays them through the worker and checks volume, centre of mass and bounding box.
- **K5.** `tests/oracle/known_failing.json` may only shrink: a listed case must still fail.
- **K6, hostile parameters.** `tests/command_hostile_params.test.mjs` runs every planner command × every documented parameter × 16 junk values.
  - Finding, fixed: `prepareCommand` threw "Non-finite JSON number" or "Undefined is not JSON" when params held NaN, Infinity or undefined, because it cloned them outside its try. They are now refused as `INVALID_PARAMS`.
- **K7, failure dumps.**
  - The worker keeps its last 5 failed requests (`failure-dumps` request, `__mfTrace.failures()` in the browser).
  - `node tools/replay_failure.mjs dump.json` replays them headless and says whether the kernel revisions changed since.
- **K4, kernel ladder.**
  - `node tools/kernel_ladder.mjs` builds the 8 oracle parts and the 3 benchmark models on fresh worker executors (best of 3).
  - It compares them with `tests/data/kernel_golden.json` (`--bless` writes it) and flags a case only when it is over 2× **and** over 0.25 s slower, or stops building.
  - It is not part of `npm test`, because timings depend on the machine.

## Agent control

- **A5, profiler for agents.**
  - The read-only tool `get_performance_trace` (start, stop, status, dump) is declared in `js/agent_runtime.js`, allowed in `server/relay.mjs` and advertised by `server/agent_mcp.mjs`.
  - Tool results are now awaited in both the bridge and the in-app agent loop, so an asynchronous read tool works. Awaiting the existing synchronous tools changes nothing for them.
- **A3, rollback on a throw: deferred.**
  - Planner actions push their own history entries (`pushHistory`), and the history API refuses a push during an active transaction (`requireNoCommandTransaction`). A generic begin/abort around `runAction` would therefore break ordinary actions.
  - It has to be adopted handler by handler. Commands that go through `js/commands/executor.js` already roll back (`ROLLBACK_FAILED` path).

## Second pass (open items)

- **I3, relative and polar entry.**
  - With a line or wall anchored, type `@30,40` (an offset from the last point) or `@50<30` (length and angle) into the length box and press Enter.
  - The entry becomes the tool's own length and angle fields, so commit, driving dimensions and undo go the usual way.
  - Each number may carry its own unit (`@3cm,40mm`). While an `@` entry is open, letters never trigger tool shortcuts.
  - The code is in `js/modeler/cursor_entry_extras.js`; it is a one-line hook in the frozen `dynKey`.
- **I11, quick measure.** A chip at the end of the CAD status line shows what the picked faces or edges measure:
  - length, area, or totals for several;
  - the radius of a single round;
  - the distance between two parallel planar faces;
  - the angle between two straight edges.

  It is read from the exact descriptors the kernel already attaches (no kernel call), and clicking it copies the text. The code is in `js/core/quick_measure.js` and `js/modeler/quick_measure_chip.js`. Status pills and the scale bar are not done.
- **I9, command help.**
  - `js/command_help.js` holds two sentences of help, in English and Hebrew, for 44 of the 112 catalog commands: sketch tools, the main features, inspection, export and assembly.
  - The help is appended to each ribbon command and tool tooltip.
  - `tests/command_help.test.mjs` checks the two-sentence shape and the tooltip length. The 68 commands without help are on `tests/data/command_help_missing.json`, which may only shrink.
- **I7, view cube.**
  - An SVG cube sits in the top right of the CAD 3D view, below the right-panel toggle. It is projected in JavaScript from the camera's own az/el, so its geometry is a pure, tested function.
  - It turns with the camera, and a face click calls the editor's own `setView`. It hides outside 3D and while the camera is locked square to a sketch plane.
  - `tests/view_cube.browser.mjs` checks in real Chrome that it appears, sits in the corner, covers no other control, turns the camera to Front on a click, follows it, and hides in 2D. The first version covered the panel toggle; the browser check caught it.
- **I12 (rest), accessible status colours.**
  - Settings › General has a "Colour-blind safe (red/green deficiency)" switch. It sets `data-palette="cvd"`, and `css/styles_19_color_vision.css` swaps only the error, warning and success tokens for Okabe-Ito-based shades, light and dark sets.
  - The token gate now checks the accessible palette in all five themes: status contrast, and error, warning and success apart by ΔE ≥ 15 under normal, protan and deutan vision (Machado 2009 simulation).
  - Measured, worst ΔE: standard palette 6.7 (8 confusable pairs, for example error/success in Mid under deuteranopia, 9.2); accessible palette 17.8.
  - The gate is 15, not 20: a red and an orange both dark enough for 3:1 on white cannot be pulled further apart, and errors and warnings also differ by icon.
- **I11 (rest), scale bar and view-effect pills.**
  - **Scale bar** (`js/modeler/scale_bar.js`): bottom left of the CAD 3D view. It shows a round length (1, 2 or 5 × 10ⁿ in the document unit) about 100 px long, exact at the view centre (`view.worldPerPixel()`).
  - **Pills** (`js/modeler/view_effect_pills.js`): top centre of the 3D view, one each for section view, transparent display and an isolated assembly component, each with an off switch.
  - The browser test checks that the bar's drawn length equals the camera scale within 2%, and that bar and pills cover no control. The first placements covered the selection-filter buttons and the top switch; the test caught both, and the bar's borders were adding 4 px until `box-sizing: border-box`.
- **I5, parallel and perpendicular inference.**
  - A line drawn within 3° (and 8 px at its end) of an existing slanted sketch line snaps parallel or square to it, keeping its length. The marker shows ∥ or ⊥, and the line gets the matching relation, which the solver keeps.
  - Horizontal and vertical stay with the existing ortho snap, so there is no double inference.
  - The code is in `js/modeler_inference.js` (`inferLineDirectionSnap`), with one call in `snapPt`.
  - Not done: hover-woken snap points and extension guides.
- **I5, extension inference.**
  - The pointer within 8 px of an existing line's continuation, beyond either end, snaps onto it. The marker shows ⋯, and the new line's end gets a `pointOnLine` relation to the old line (the solver keeps it on the infinite line).
  - On the segment itself, and just past an end, the existing curve and endpoint snaps keep priority.
  - Hover-woken snap points remain open.
- **I4, step ladder for Instant3D drags.**
  - While dragging any Instant3D arrow, moving the pointer sideways off it picks how the value snaps. Within 32 px of the arrow the drag stays free, as before. Further to the arrow's right, each 36 px band steps coarser (1, 2, 5, 10 of the document unit; 1, 5, 15, 45° for angles); to its left, finer (0.5, 0.2, 0.1). A chip at the pointer names the step.
  - The arrow's screen direction comes from projecting its two ends, so the sideways reading stays right when the arrow points nearly at the camera. A first version took it from the camera axes and missed in exactly that view.
  - The code: pure `sidewaysPixels`, `dragStepFor`, `snapDragValue` in `js/modeler_instant3d.js`; the chip is in `js/modeler/instant3d_step_label.js`.
- **I4, Push/Pull.**
  - With one flat face picked, Push/Pull (the face's context toolbar, right after Extrude, and command search) sketches on that face, copies its exact outline (associative, shared with Copy face boundary through `copyFaceBoundary`), finishes the sketch and opens Extrude with the arrow ready. Push/Pull cut opens Extrude Cut.
  - It starts at half the outline's smaller side, rounded down to 1-2-5 in the document unit. Extrude's stock 60 cm put the arrow off screen on a 2 cm part.
  - If the last rebuild is still running, it waits and takes the face again from the finished topology. Sketching on a face picked mid-rebuild left the sketch on a preliminary face name; OK then raised `missing-sketch-reference`.
  - The code is in `js/modeler/push_pull.js` (the editor side) and `push_pull_text.js` (strings and pure helpers), with two new drawn icons.
  - `tests/push_pull.browser.mjs` runs it end to end in Chrome: outline copied, sketch finished, arrow on screen, a sideways drag snapping to whole centimetres, and OK rebuilding with no errors.
  - Not changed: a plain face drag still orbits (additive rule). The worker does not choose between New, Join and Cut; the two commands are explicit.
- **Fix: sketching on a face right after OK.**
  - A face picked while the exact rebuild was still running was stored as the raw pick, not a `topology-reference`. Core rebuild only reads the latter, so the next OK failed with `missing-sketch-reference` and the feature after it broke.
  - `faceSketchAttachment` now stores the canonical reference to the displayed body even before the rebuild reports. This is the general fix; Push/Pull additionally waits for the rebuild.
  - `tests/sketch_face_pending.browser.mjs` reproduces it. It fails without the fix and passes with it.
- **I14, planner grip modes.**
  - While dragging the end of a selected wall, Tab cycles Stretch (the plain corner drag), Rotate and Move. Rotate keeps the wall's length and turns it about the far end, with a pull to 15° steps within 4°. Move slides both ends on the plan grid.
  - A chip at the pointer names the mode. Space stays pan.
  - Move also locks and broadcasts the far corner when it ends.
  - The code: `js/interaction/grip_modes.js`, with the pure math in `js/core/grip_math.js` and one-line hooks in the frozen `planMove` and `endAction` and in the planner keydown.
  - `tests/grip_modes.browser.mjs` drags a real wall end through all three modes.
- **I5, hover-woken snap points.**
  - A sketch point the pointer snaps to (end, midpoint, centre, origin) wakes, up to four, newest last. With no stronger snap, the pointer then lines up level or plumb with a woken point, shown by a dotted guide and a + on each woken point. Two woken points give their crossing.
  - Under an H/V lock only the free coordinate aligns, so a horizontal line can end straight above a corner you hovered.
  - No relation is added. Woken points whose geometry went stop guiding, and another sketch starts with none.
  - The code: `wakeSnapPoint` / `liveWokenPoints` / `inferWokenAlignment` in `js/modeler_inference.js`; drawing in `js/modeler/woken_snap_marks.js`.
- **A1, CAD commands in the capability registry.**
  - `js/modeler/cad_command_registry.js` registers all 121 catalog commands as `cad.<id>` when the ribbon is built. Each has its label, the two-sentence help, keywords, shortcut, ribbon place ("Model editor › Features › Start") and, for feature commands, the parameter schema from `core/feature_catalog.js`.
  - The agent's `search_app_tools` finds them with no new tool (checked in Chrome).
- **A2, planner action metadata.**
  - `js/ui/action_metadata.js` describes each routing Set's domain and what must be picked first.
  - The viewer read-only list moved there from `runAction`, which now reads it, so one list says which actions edit the plan.
  - `js/ui/action_registry.js` registers all 165 routed actions as `plan.<action>` at boot, labelled from their buttons; 14 have no button. A test keeps `ACTION_DOMAINS` in runAction's routing order.
- **A6, agent dry-run.**
  - The model editor's AI gains `check_parameters`: new values on one feature, tried on a COPY of the document, rebuilt by the exact kernel and measured the way Mass properties is.
  - It returns volume, size, and body and solid counts before and after; the feature's current values; and whether each `expect` ({volume, bodies, solids, size:{x,y,z}}, numbers or {min, max}) holds. Bad keys, enum values and ranges are refused from the feature catalog.
  - The agent loop now supports read-only adapter tools (`readTools` / `read`, awaited) whose full result goes back to the model.
  - In Chrome: depth 2 → 5 on a 4 × 3 plate reads 24 → 60 cm³, and the open document and history are unchanged.
  - The code: `js/modeler/agent_check_parameters.js`, `js/core/param_check.js`.
- **K2, naming corpus and the "pieces" rule.**
  - `tools/naming_corpus.mjs` builds bodies, picks edges, adds a fillet or chamfer, replays upstream edits (thicker, wider, a hole or boss inserted before, a sketch corner cut, a slot across an edge) and checks each reference by name AND by geometry: does the edge its name resolves to lie on where that edge should be?
  - Found and fixed: a slot that splits a chamfered edge gave both pieces new names. The chamfer silently skipped the edge, built on three of four, and reported nothing. Now a missing edge becomes the collinear pieces within its old extent, with a `topology-reference-split` warning, or a `topology-reference-consumed` warning when nothing is left. Presence is judged by the kernel's own lookup (`brep.subshapes`), so ids the kernel can find are untouched.
  - Recorded, not changed: after a sketch corner cut, a vertical edge named by its sketch segment (`edge:depth:7`) follows that segment's new start corner. That is a defensible intent, but the corpus counts it as one wrong binding, the baseline the deeper K2 work (OCC Modified/Generated history) has to beat.
  - `tests/naming_corpus.test.mjs` holds the baseline in `tests/data/naming_corpus.json` (right may not drop; wrong and lost may not grow) and fails with the fix reverted. The corpus runs in 7 s.
- **K2, names from OpenCascade's history.**
  - What it does: a feature rebuild's boolean, fillet and chamfer now read OpenCascade's own history (`Modified`, `IsDeleted`) before the maker is freed (`js/cad_kernel/naming_history.js`, opt-in with `{history: true}`, so interference checks don't pay for it). The record is plain data keyed by explorer ordinal, so it survives the serialized union.
  - Naming (`js/core/history_names.js`, from `extractBrepTopology`):
    - The one piece that replaced a named face or edge keeps its name.
    - The pieces of a split one are `parent~k` with `aliasOf: parent`.
    - Generated ordinals are given first, as before, so none moves. The ordinal a renamed piece would have had stays reachable (`legacyPersistentId`: the rebuild registry and `resolveBrepSubshape`), so saved references to it still resolve exactly.
    - A name whose subshape the operation deleted (a chamfered edge) is no longer bound to another subshape by geometry.
  - Resolution order for a finishing feature's edge: exact name, then history pieces (`aliasOf`, any curve), then the straight-line pieces rule, then the existing geometric fallback.
  - The corpus gained a chamfered hole rim. A later slot through the hole splits the rim into two arcs, and a notch turns it into one arc. Before this change the chamfer lost the rim (`consumed`); now it uses the arcs, flagged as a split.
  - Still open: `plate-fillet-vertical/corner-cut` (1 wrong). History cannot reach it: the corner cut edits the extrusion's sketch, and that is a new build, not an operation on the old body. The name follows sketch point 3, which the user moved.

## Final pass (2026-11-27/28): Codex codes, Claude reviews and verifies
From here on, Codex (`gpt-6.2-sol`, high) wrote the code and the fixes. Claude wrote the briefs, checked each finding and diff, and verified in Chrome on the real GPU.
- **A3, failed planner actions.**
  - `runAction` catches and reports a failure; it never navigates history.
  - 33 synchronous wall and constraint action branches run inside a checkpoint (`captureHistorySession` / `restoreHistorySession`) that restores the plan and its undo tree exactly when they throw.
  - The 13 actions that open a dialog or wait for a pick write later, so they are not wrapped.
  - `restoreHistorySession` no longer loads the tree after a failed `apply()`.
  - Sol judged the first plan (undo back to the starting position) a no-go: it could revert unrelated edits and leave a broken state redoable. The design changed accordingly.
- **Review of all earlier plan work** (three read-only Sol reviews): 45 findings, about 40 fixed with regression tests, in fix runs A–D. They include:
  - live-cache use-after-free with assemblies, and equation dependencies in cache keys;
  - a cancel that could trigger the watchdog and kill an unrelated save;
  - an abort leaking bodies;
  - presolve degrees of freedom;
  - false "No fillet fits" captions;
  - Push/Pull Cut opening Through all, and Push/Pull's stale-target race;
  - snap conflicts and the Shift lock;
  - quick measure in assemblies;
  - agent dry-run cancellation and validation;
  - saved generated edge names re-binding;
  - a consumed sole edge finishing every edge;
  - split-edge lineage and per-edge radii;
  - grip Move/Rotate with pins and locks;
  - per-action planner prerequisites.
- **S5, previews during drags.**
  - While a finish value is scrubbed, a job already running completes and shows with a "Catching up…" badge (4 intermediate previews instead of 0 in a 20-step scrub). Only the latest result enables OK.
  - Move/Copy Body has X/Y/Z arrows sized to the body. The drag moves the preview mesh with no worker message; the value is written on release (`tests/move_body_handles.browser.mjs`).
- **S6:** mass properties are memoised on the live-cache entry. A warm repeat no longer measures (BATTERYPLATE: about 1.1 s saved per request); quiet bench unchanged or slightly faster.
- **A4:** shrink-only gate on direct plan writes from panels (`tests/panel_command_writes.test.mjs`, 123 writes in 17 files). The inspector rotation field and slider now go through `item.move`, still one undo step per focused edit.
- **Mutation testing:** `tools/mutate.mjs` is zero-dependency and restores the target byte-identically. Added tests took `param_check`, `grip_math`, `split_references` and `rank_presolve` from 42–74% to 100% of non-equivalent mutants.
- **Closed as designed:** the naming corpus corner-cut row. The name follows the sketch point the user moved; history cannot reach a new sketch build.
- **Skipped, out of scope:** typed angles (`@len<deg`) as driving dimensions.
