# Planner editing audit and repair handoff

**ModelForge / 3dhome, audited 2 December 2026 and verified through 3 December 2026**

This audit records tests of the Planner working tree on `planner-mobile-pbr`. The original revision used for comparisons is `06e58a48`. The fixtures below can be repeated independently of the audit chat.

## Repair results after Gemini 4 Neon review

Google's CLI ran `gemini-4-neon-high` against the 41 findings below. Its priorities were shared-edit data loss, lock bypasses and incorrect placement, followed by repeated rendering and cold preview startup. It also called out two important controls. Skipping a scene render must still allow guides to repaint, and a warmed preview cannot explain the cost of its first frame. The results here come from local tests of the working-tree repairs.

| Area | What changed | Verification |
| --- | --- | --- |
| Saves and collaboration (D1–D5) | Undo and Escape preserve independent peer changes. Ending a drag after an explicit save marks its newer pose dirty. Room and elevation moves synchronize furniture. Wall assemblies now enter history. Ordinary furniture updates skip photo reconciliation. | In two Chrome clients the table returned to x=220 and the guest chair stayed at x=576 after host Undo and reconnect, revision 3. Both exports agreed on the moved room wall, carried table and independently moved chair at x=80, 300 and 892. A 64-item move produced zero receiving-client photo reads, both peers reached revision 64, and a newly attached photo transferred with a matching SHA-256. Native browser tests also exercised recovery, wall assembly Undo/Redo and reopen. |
| Plan, Split and 3D movement (R1–R5) | Compare effective model positions before requesting rendering. Apply lightweight inspector updates during wall movement. Coalesce overlay painting independently, reuse eligible furniture meshes at drop, and keep the cached Plan base aligned through pan and zoom. | Holding the sofa against the wall across 18 pointer positions produced zero main-scene renders. Pulling away moved it 32 cm. Holding a window at its limit produced zero builds, then the reverse drag visited 60, 72, 85, 96 and 112 cm. A native overlay trace recorded 61 paints on 61 distinct frames. A normal sofa retained its mesh after release and matched a forced rebuild. |
| Inspector preview (R6) | Defer cold initialization while a drag owns the pointer. Suspend a closed drawer, show the current selection on its first visible frame and limit preview warm-up work. | At 970 px a closed drawer created zero renderers and drew zero frames. The first held drag performed zero preview starts, draws or warm-ups. Switching chair → sofa → chair produced the right first visible selection. |
| Picking and measurements (G1–G10) | Move clearance labels off small items, give floor and ceiling separate controls, share curved-wall and group measurements with the editor, honor opening and offset geometry, and preserve touch ownership and elevation mapping. | All 81 points on the test chair remained available to mouse and touch. The curved-wall gap read 45 cm and accepted 30 cm. The straight control read 175 cm. Replaying the same elevation gesture in 1, 6 and 18 events produced the same pose. Group spacing, locked pieces, displayed units, hidden depth, and post-drop support have regression coverage. |
| Large projects (S1–S10) | Index stacks per operation, batch group constraints, reuse obstacle outlines and bounds, filter expensive ray tests, and avoid repeated history, survey, cabinet and stair work. | A group fixture went from 32 constraint solves to one, retaining all 68 saved poses. One stool fixture constructed 300 obstacle outlines instead of 7,200 with equal guides. A 9,800-triangle import retained its geometry signature with the presentation-only path. These are operation-specific results. |
| Editing correctness (C1–C10) | Honor room and furniture locks, maintain carried stair cutouts and attached cable endpoints, validate corridor boundary contact, limit cabinets to local wall height, use real support outlines, and respect survey visibility and vertical separation. | On the sloped-wall fixture the cabinet top reached 158.8 cm against a 158.75 cm limit. A 3 cm outlet move carried its cable endpoints. Rejected conduit movement kept the last valid route. The survey overlay retained its visible segment when the next vertex passed behind the camera. |

**Frame pacing.** Two local trials replayed 28 moves per view in the 43-item apartment at 1460 × 940. In both trials the Plan frame interval was 8.3 ms median and 8.4 ms p90, with p99 of 16.6–16.7 ms. The 3D results varied. The first trial measured 16.6 ms median, 33.3 ms p90 and 58.4 ms p99. The final repeat measured 8.3 ms median, 8.4 ms p90 and 25.1 ms p99. Each hold produced zero draws from the warmed side preview. The final 3D trace delivered every pointermove and showed only the three DOM mutations that changed the save indicator to dirty. Slower 3D frames remain, and the cause of the original isolated 10.3-second Plan interval remains unknown.

**Behavior to preserve.** Multi-selection supports numeric translation with relative offsets intact. Saved distance constraints attach to individual pieces. Compatible simultaneous structural edits can merge by vertex. If the vertex graphs are incompatible, the received structure takes precedence. The collaboration checks below exercise independent edits, delayed acknowledgments and older history nodes.

### Large-plan performance follow-up

The follow-up measured 35 native pointer moves at 1460 × 940 on a plan with 360 chairs and one sofa, 184 walls, and 45 windows. The Plan view was zoomed to 1 px/cm. Split and perspective 3D used Balanced quality and Chrome's WebGPU backend. The values below are individual local traces.

| Case | Previous | After |
| --- | --- | --- |
| Pan a detailed 2D plan | 1,692 ms total across 35 model paints, about 48 ms per paint | 523 ms across the same 35 paints, about 15 ms per paint |
| Wall painting during that pan | 923 ms | 335 ms |
| Outside dimensions and room labels during that pan | 296 ms for dimension chains and 213 ms for labels | 0.9 ms for chains and 18.3 ms for labels |
| Plan drag with live clearances | 164 ms in the HUD and 70 measurements of the clearance scene signature | 102 ms in the HUD and 35 signature reads |
| Large Split drag | 117 ms at the 90th-percentile frame interval | 50 ms in the comparison run, with the same final item position |
| Perspective drag | 107 main renders and 300 ms in the overlay | 97 renders and 178 ms in the overlay. The measured p90 frame interval was higher on this repeat, so it does not establish a consistent 3D frame-time improvement. |

The model painter reuses world-space wall bands, wall ink, dimension chains and room areas when only the view moves. It reevaluates these after plan edits. Live measurements reject distant objects before exact geometry and vertical-span work, and the saved-constraint painter builds its scene only when a constraint needs it. An item drag can still draw every new pose. The renderer waits for the shadow update's due tick without submitting duplicate frames, then retains the normal temporal settle after release.

Cached and fresh Plan paints emitted identical path, stroke and label commands after panning, zooming and rotating, moving a wall endpoint, curving a wall, resizing a window, changing an assembly, hiding a room, adding a slab cutout and toggling dimensions. HUD pixels matched in those controls. Chrome varied a small number of edge pixels even between two fresh model paints. All six repository checks, 143 focused Node tests and 14 native Chrome editing regressions passed. The render-loop test also verified the final shadow update and all six release-settling frames.

### Picking during drags and navigation

Planner now indexes walls, corners and openings separately from furniture and markers. Moving a piece, a group, or an attached placeholder invalidates the movable-object grid. Geometry edits that affect walls still invalidate the structure grid. Pan, edge auto-pan, wheel zoom and pinch redraw the viewport while retaining both world-coordinate grids. An opening also uses its host wall's existing bounds when the structure grid rebuilds.

In native Chrome traces of 35 sofa moves on a plan with 361 items, 180 walls and 45 openings, the picking index rebuilt 35 times in Plan and 35 times in Split. With the split indexes, it rebuilt once in each view and the sofa reached the same final position. A following 35-move middle-button pan shifted the viewport by 105 px and built the wall grid once in either view. Split still spent most of its CPU time submitting and updating the 3D scene in this fixture.

Tests check that a furniture query sees the new pose before paint, the wall probe retains its records during the drag, and a changed wall is indexed immediately even when a pan is already queued. The wall-grip browser test now waits for the queued animation frames before checking each mode. Its old timer could fire before a pointer move was processed with either index. The focused suites passed 170 Node tests and seven Chrome GPU tests.

### Canvas reads and wall catalogue repairs during editing

Plan pointer moves already carry canvas coordinates. Bounds are now measured only when a touch precision contact starts and no measurement has been supplied. Wall drafting reads the active catalogue entry through the existing lookup, which repairs the catalogue when it detects a change. The 3D framing builder normalizes the wall it builds and reuses the project catalogue. It previously normalized every wall for each wall it built.

The matched native Chrome traces replayed 35 sofa moves at 1460 × 940 in the 361-item, 180-wall, 45-opening fixture described below. Split used Balanced WebGPU. Counters include any rendering that ran while the pointer sequence was in progress.

| Drag measure | Plan, before → after | Split, before → after |
| --- | ---: | ---: |
| Plan canvas bounds reads from pointer moves | 35 → 0 | 35 → 0 |
| Full wall catalogue repairs | 89 → 0 | 136 → 0 |
| Wall records visited by full repairs | 16,020 → 0 | 24,480 → 0 |
| p90 frame interval | 8.4 → 8.4 ms | 58.4 → 50.1 ms |

Both versions ended at the same sofa coordinates (276, 136). The frame intervals describe one paired run. In a separate Split trace, repeated chairs accounted for 39,775 of 74,599 main-scene submissions (53%) and 34,920 of 78,450 shadow submissions (45%). The remaining main-scene cost was predominantly structure and MEP. These counts identify where draw batching could help on this fixture.

In a separate Node comparison with 180 walls, 45 openings and a mixture of framed and legacy assemblies, building framing for every wall took 31.9 → 7.0 ms. The framing take-off took 30.1 → 4.1 ms. These are medians of seven timed trials per version after warm-up. The resulting geometry and quantity objects matched exactly. Focused tests cover repeated lookups, changes to authored wall types, legacy thickness overrides, and a replacement touch contact.

All six repository gates, 78 focused Node tests, and 43 Chrome GPU tests passed. The Chrome tests included orbit and walk tools, wall grips, saving a drag, undoing and redoing a wall assembly edit, and releasing a clamped opening in Split.

### Wall snapping during furniture drags

Capture checks now skip segments outside the furniture footprint and snap distance. Collision checks bound the whole movement from the previous pose to the current target, including crossings with a clear final footprint. The existing solver handles the remaining walls in their original order and updates the movement bounds after each push. Capture and collision share the prepared wall segments within one pointer move. Native Alt drags in Plan and Split reached the same final pose with zero calls to build wall segments.

Matched 35-move Chrome runs used the 361-item, 180-wall fixture in both Plan and Balanced Split. The sofa ended at (276, 136) in all runs.

| Work during one drag | Before | After |
| --- | ---: | ---: |
| Wall segment preparations | 14,210 | 7,105 |
| Wall-side and crossing checks | 7,799 | 78 |
| Exact footprint–wall overlap tests | 7,105 | 26 |

The instrumented profiles attributed 21.2 → 2.0 ms to wall solving in Plan and 20.4 → 1.0 ms in Split. The p90 frame intervals stayed at 8.4 ms in Plan and 66.8 ms in Split for this comparison. These native measurements cover the whole drag and each layout's rendering activity.

In a controlled Node test with 1,104 segments, 500 capture-and-collision moves took a median of 445.7 ms before and 79.9 ms after. All 500 results matched, as did 28,800 additional differential cases covering oblique walls, long moves, held and aimed faces, thin shapes and large coordinates. Regression tests exercise the extended corner of a thick oblique wall, a short crossing beside the wall's end, and sharing the wall geometry between capture and collision.

All six repository gates passed, along with 88 focused Node tests and 43 Chrome GPU tests. The native sweep covered orbit and walk tools, wall grips, and drag persistence.

### Pointer and overlay work during drags

Plan now captures the native canvas offsets during the pointer event and passes those coordinates to the next animation frame. Events without canvas-relative coordinates still use the bounds fallback. The 3D pane shares one live canvas rectangle and camera ray across picking, the grab plane, and the drag scale. Its input path only measures the pane for constraint picking when there are constraint labels to test. The 3D preview reads wall assembly defaults only for drafts that use them.

Two matched Chrome comparisons replayed 35 moves in Plan, Split, and directly on the 3D canvas. The Plan and Split moves ended at (276, 136). The 3D press used the screen projection of the sofa's center at y=60, and the piece ended at (208, 130) in both versions and both comparisons. For the 3D fixture, the camera targeted (180, 35, 120) with azimuth 1.57, polar angle 0.42 and radius 550 cm.

| Work during one drag | Before | After |
| --- | ---: | ---: |
| Plan canvas bounds reads from pointer handling | 35 | 0 |
| 3D canvas bounds reads | 105 | 35 |
| 3D camera rays constructed | 70 | 35 |
| 3D wall-default lookups during a furniture drag | 110–117 | 0 |

The Plan canvas still measures the scale card's obstruction during its HUD redraw. In the first Plan control trace Chrome attributed about 72 ms of sampled time to remeasuring the canvas in the pointer callback. The p90 frame interval stayed near 8.4 ms in Plan. Direct 3D went from 25.1 to 16.7 ms in the first comparison and from 16.7 to 8.5 ms in the repeat. Split varied from 41.7 to 66.7 ms in the first comparison and from 58.3 to 58.4 ms in the repeat.

All six repository gates, 92 focused Node tests, and 55 desktop Chrome tests passed. The desktop tests covered orbit and walk tools, grip modes, drag persistence, and room drafting and resizing.

The mobile and modifier sweep passed 17 of 18 tests. The compact toolbar offered **On wall** where the fixture expected **Edit**. A fresh run with the pre-change Planner files reproduced the same mismatch.

### Long drags and orbiting in direct 3D

The native mouse replay held a sofa through 220 pointer moves across 341 screen pixels in the full 3D view, with Balanced quality and the 361-item, 180-wall, 45-opening plan. The camera targeted (180, 35, 120) at a 730 cm radius, with azimuth 1.57 and polar angle 0.48. The horizontal offset advanced 1.55 px per move, and the vertical offset followed a 21 px sine wave. Both backends delivered all 220 pointer moves, drew 147 distinct sofa positions while the mouse was held, and reached (379, 81) from (100, 120), a displacement of about 2.8 m. A separate 150-move orbit in the same loaded scene turned the camera by about 99°.

| Direct 3D metric | WebGPU | WebGL2 |
| --- | ---: | ---: |
| Drag duration including event delivery | 6.9 s | 11.3 s |
| p90 interval between submitted scene frames during the drag | 11.0 ms | 16.7 ms |
| Longest animation-frame gap during the drag | 284 ms | 434 ms |
| p90 interval between submitted scene frames while orbiting | 8.8 ms | 15.8 ms |
| Shadow refresh passes while orbiting | 0 | 0 |

The harness sends each native event and waits for its acknowledgement before scheduling the next one, so the elapsed drag duration includes delivery overhead. These baseline measurements describe one machine. The longest frame gaps show that occasional stalls can occur even when most frames are quick.

A diagnostic replay logged a loss of pointer capture with the left button still down. The offscreen work scheduler had cleared the pointer, so the 3D renderer never saw the drag as held and repeatedly ran anti-aliasing settle frames between pointer moves. Pointer tracking now keeps the held state across capture changes while a button is down and refreshes it from subsequent native moves. A release, cancel, blur, or hidden page clears it.

A paired WebGPU replay switched only the pointer tracking code. Both versions delivered all 220 events and dropped the sofa at (379, 81). The fixed run drew 147 distinct positions, compared with 146 in the control. Main-scene renders fell from 778 to 324, and cumulative synchronous CPU time in the main scene fell from 2.65 s to 1.01 s in that pair. The control registered 716 opportunities to paint solely to settle the scene during the drag. The fixed run registered zero. The renderer still settles after release. Scene submission intervals can grow when duplicates are skipped, so the distinct poses and the number of submitted frames are reported together.

The WebGL2 replay of the fix also delivered all 220 moves, drew 147 distinct positions, and ended at (379, 81). It submitted 296 scene frames and registered zero settle-only opportunities during the hold. The longest animation-frame gaps in the fixed replays were 92 ms on WebGPU and 50 ms on WebGL2. Frame gaps varied between captures. All six repository checks, 42 focused Node tests, and five GPU Chrome regressions passed, including inspector work during native dragging and saving the final placement.

A fresh replay after the surface-finish changes again processed 220 moves and displayed 147 poses on each backend, ending at (379, 81). The longest animation-frame gaps were 33.4 ms on WebGPU and 25.0 ms on WebGL2. The submitted scene frame intervals during that replay had a p90 of 47.3 and 44.8 ms respectively. Those intervals include stretches where the drag produced the same effective position and Planner could skip a duplicate frame. The 150-move orbit had p90 scene frame intervals of 8.8 ms on both backends and did not refresh shadow maps. This replay describes the warmed local scene and does not isolate an effect of the finish changes on dragging.

### Ten-second drags with a lit floor lamp

The fixture replaces the sofa in the large drag plan with a lit 40 × 40 × 160 cm floor lamp at (100, 120). It has two shadow-casting spot beams and a third, unshadowed light. The native mouse replay sends 300 moves at 30 Hz across 10 seconds. It advances along the view with a small reversal and a vertical sine motion. Balanced 3D quality, lighting, shadows, and measurement overlays remain enabled. Split runs drag in the 3D pane with the plan also visible.

The shadow queue now refreshes the two spot beams of the dragged fixture in the same paced frame. Other lights keep their existing pacing. This avoids rendering the same lamp pose separately for each beam while keeping their shadows in step. Background Plan sprite discovery also waits for an item drag to end. The inspector preview now checks the size of its canvas in its scheduled frame, removing the synchronous preview layout reads from selection.

| Native 10-second replay | Scene renders before → after | Distinct rendered lamp poses before → after | Longest animation-frame gap after the first move before → after |
| --- | ---: | ---: | ---: |
| Full 3D, WebGPU | 535 → 462 | 179 → 181 | 41.7 → 33.3 ms |
| Full 3D, WebGL2 | 557 → 476 | 181 → 181 | 25.0 → 16.8 ms |
| Split, WebGPU | 595 → 523 | 198 → 198 | 16.6 → 16.8 ms |

All six replays delivered 300 moves. Both full-3D pairs dropped the lamp at (332, 126) and both Split runs dropped it at (358, 128). The animation-frame p90 was 8.4 ms in each replay. The biggest remaining hitches clustered around the first movement. They varied between runs and sometimes preceded the first delivered move. The full-3D control captures included 12–13 background sprite passes, and the Split control spent 68.9 ms across 12 such passes. The updated Split capture recorded zero. The paced shadow queue still draws the moving light's full spot maps when its projection changes.

The native inspector regression also verifies zero synchronous preview layout reads on selection, no preview draws during the hold, and a correct first preview after release. The Node regressions cover paired beams, the remaining shadow queue, and sprite discovery resuming after release.

With the inspector change in place, both final full-3D replays again delivered 300 movements over 10.01–10.02 seconds and dropped at (332, 126). They recorded zero background sprite passes during the hold. The longest gaps after the first move were 16.7 ms on WebGPU and 25.0 ms on WebGL2. The animation-frame gaps around the first move were 50.1 and 58.3 ms, respectively. The final verification passed all six repository checks, 60 focused Node tests, and the native inspector drag regression. Use `MF_BROWSER_GPU=1` with `node --test tests/inspector_preview_drag.browser.mjs` to rerun the inspector check. The local 10-second profiling harness is `tmp/planner-drag-hot/long-light-3d-paired.mjs`.

### Ten-second light drag recheck

The follow-up used 300 native Chrome pointer moves over 10 seconds on the same 361-item, 180-wall floor plan. The lamp remained on with both shadow-casting beams. In Split, picking up an editable item in 3D now paints its selection on the Plan overlay. Room-label changes can wait for the first actual move or release. An earlier wall, marker, or other selection can still request an immediate model repaint. A stationary Plan press in the already focused room also reuses the model canvas.

| Replay | Longest animation-frame gap after the first 500 ms | Final lamp position |
| --- | ---: | ---: |
| Plan, focused Chrome | 16.8 ms | (394, 128) |
| Split, warmed WebGPU | 16.7 ms | (368, 128) |
| Full 3D, warmed WebGPU | 16.7 ms | (340, 126) |
| Full 3D, warmed WebGL2 | 8.6 ms | (340, 126) |

Every replay delivered all 300 held movements and completed the drop. In the warmed Split comparison, the two full Plan paints around pickup and first motion became one. The remaining pass took 29.5 ms, compared with 48.3 ms for both passes combined in the control. The largest early frame gaps varied between runs, including in full 3D where the Plan canvas did not paint. With less warm-up, one Split replay had a 209 ms gap within the first second and one full-3D WebGPU replay had a 651 ms gap around pickup. A separate cold Split profile sampled a 166 ms main-thread task concentrated in the WebGPU shadow pass. These are local browser animation-frame measurements. The warmed results describe sustained movement on this fixture.

The warmed WebGPU stress replays doubled the input cadence to 600 held movements over the same 10-second path. Both delivered all held movements and ended at the same positions as the 30 Hz runs. The longest animation-frame gaps after the first 500 ms were 16.5 ms in Split and 16.7 ms in full 3D. Pickup still produced gaps of 66.8 and 200.2 ms, respectively. Set `MF_LIGHT_MOVES=600` to reproduce the higher input rate.

The native regression checks that pickup keeps the existing Plan model canvas and that the first actual move repaints it once. The inspector test also confirms that grabbing an item keeps the existing tree rows and that the preview waits until the drag ends. Seven Chrome regressions and 46 focused Node tests passed. Use `MF_BROWSER_GPU=1` with `node --test --test-concurrency=1 tests/planner_drag_persistence.browser.mjs tests/inspector_preview_drag.browser.mjs` for the short regressions. The longer timed replay is `tmp/planner-drag-hot/light-10s-verify.mjs` with `MF_LIGHT_MODE=split` or `3d`. Use `MF_LIGHT_PICKUP_CONTROL=1` to replay the previous pickup path and `MF_GL=1` to force WebGL2.

### Switching storeys in Split

The destination Plan can paint before the 3D rebuild starts. Switching with the storey tabs refreshes the sidebar once and preserves the view when the destination still overlaps the viewport. A saved storey that needs custom-model loading becomes active only when its scene can apply. Another switch can take over during that wait without writing either storey's contents under the wrong ID.

Three local Split replays switched between storeys with 361 items, 180 walls, and 45 openings each. The first destination Plan paint started 2.09–4.31 seconds after the click in the control and 0.18–2.25 seconds with the earlier Plan frame. The median fell from 2.18 to 0.53 seconds. The sidebar refreshed once per click, down from twice. The 3D scene still rebuilt synchronously after the Plan frame, so its readiness time was separate.

The staged source passed 61 focused Node tests and five Chrome storey regressions. These covered superseded and failed builder loads, viewport retention, user layers, and Undo across storeys.

### Full 3D drags across rooms in Auto Generate Large

The replay opened Planner's Auto Generate dialog, selected Large Apartment, and used the generated document with its default infrastructure. The apartment had six rooms, 18 walls, 43 items, and 75 service runs. The furniture layer was made editable and the existing door between the Living Room and Corridor was opened. The lit floor lamp started at (828, 450). The route passed through the generated doorway repeatedly and finished in the Corridor at (500, 297).

| Native Chrome in full 3D | Held pointer moves | Verified room crossings | Longest gap between changed rendered positions after the first position |
| --- | ---: | ---: | ---: |
| WebGPU, 10 seconds | 600 | 5 | 50.3 ms |
| WebGPU, 30 seconds | 1,800 | 15 | 58.5 ms |
| WebGL2, 10 seconds | 600 | 5 | 50.5 ms |

The 30-second run's longest gap between changed positions began about 14 seconds into the hold. Chrome reported zero main-thread tasks of 50 ms or longer in the three runs. The first drawn pose arrived about 170 ms after the measurement began. The longest gap was 58.5 ms in this generated apartment on the local hardware, so the reported multi-second freeze remains unverified.

The generated ceiling fixture was also dragged within its room for 30 seconds. Its longest interval at one rendered position was about 826 ms, while animation-frame callbacks stayed within 9.5 ms of each other. The repeated position occurred near a trajectory reversal when the cursor moved only a few pixels with snapping enabled. The timed harness is `tmp/planner-drag-hot/light-auto-large.mjs`. With `MF_BROWSER_GPU=1`, set `MF_AUTOGEN_CROSS=1` for the doorway route or `MF_AUTOGEN_DURATION=30000` to hold for 30 seconds.

### Full shadow refreshes during a held drag

A single refresh request can invalidate every light's map during a drag. The planner now starts a cached refresh with the dragged fixture and spreads the remaining maps across frames. It draws a missing shadow immediately and drains any remaining work on release. Live physics, door motion, and other active animation request an immediate refresh.

In a separate controlled Split replay, the first move requested a refresh of all eight shadow maps. One WebGPU control frame drew all eight in 122.6 ms of synchronous scene work. With pacing, the first frame drew the lamp's two beams in 11.5 ms and the heaviest subsequent frame in the batch took 36.2 ms. The control and paced replay dropped the lamp at (368, 128). On WebGPU and WebGL2, the settled PNG after the paced replay matched a forced full shadow refresh exactly. The 46 focused Node tests and ten Chrome regressions passed.

### Picking up a light and drawing its first move

Selecting furniture in the Plan or 3D view now applies the highlight to the existing tree rows. Geometry edits and drag completion still refresh the model and the tree, including room membership. The 3D overlay paints the new selection's measurements with the first scene frame. Pending overlay hit boxes are still refreshed before picking.

In the same large plan, matched native traces switched only the tree selection, overlay timing, and WebGL2 shadow clear. Both controls and both updated runs dropped the lamp at (150, 140). Synchronous pointer-down handling went from 128.4 to 5.2 ms on WebGL2 and from 87.4 to 4.1 ms on WebGPU. The old tree rebuild accounted for 82.2 and 56.9 ms respectively. These are measured handler times, separate from event delivery and the next frame's work.

The first regional shadow update on WebGL2 previously compiled a depth-clear quad. One matched control spent 178.4 ms compiling it, while the update used the scissored depth clear already available in the shadow pass and built no clear shader. WebGPU still uses the regional depth quad. Chrome matched partial and full shadow redraws pixel for pixel for both sun and spotlight passes on both backends. The WebGL2 outline can still compile when the first selection appears. The updated diagnostic run recorded 15.2 ms in that program and a 50 ms main-thread task on its frame.

The follow-up 10-second WebGL2 replay processed all 300 moves and dropped at (332, 126). The longest browser animation-frame gap was 33.4 ms around the first move and 16.7 ms once moving. That replay recorded zero main-thread long tasks during the hold. All six repository checks, 53 focused Node tests, and 11 native Chrome tests passed. Browser coverage included the inspector drag, both kinds of regional shadows on each backend, drag persistence, and pixel comparison against the full scene rebuild on WebGPU and WebGL2.

### Releasing furniture in Plan, Split, and 3D

An item drop now refreshes the tree once after final placement and constraint corrections. A click with no movement keeps the existing rows. Single items and groups still change rooms in the tree when their final positions cross a room boundary. The room area entries share one validation of the wall geometry per refresh. The 3D overlay paints the final measurements with the scene frame after release.

| Native lamp drop on the large plan | Synchronous release handler before → after | Tree refreshes before → after | Total time refreshing the tree before → after |
| --- | ---: | ---: | ---: |
| Full 3D, WebGPU | 169.9 → 24.5 ms | 2 → 1 | 155.1 → 17.2 ms |
| Split, WebGPU | 171.6 → 15.2 ms | 2 → 1 | 157.1 → 9.5 ms |

The control and updated replays used the same 361 items, 180 walls, and 45 openings. The lamp finished at (150, 140) in full 3D and (156, 142) in Split in both versions. The table measures the synchronous release handler on this machine. Rendering continues on its own frame. Additional unpaired baseline captures recorded release handlers around 109–110 ms, showing that the old rebuild cost varied between runs.

The native Plan regression moves a lamp and then a grouped lamp and chair between two named rooms. It verifies one refresh for each completed drop, zero for a stationary click, and the original room after Undo. The locked-rider and stair regressions still exercise post-drop constraints and stairwell cuts. All six repository checks, 64 focused Node tests, and seven native Chrome tests passed. The native suite also covered saving during a drag, keeping a final constraint correction, and preserving a peer's independent move through Undo. Use `node --test --test-name-pattern 'cross-room drops' tests/planner_drag_persistence.browser.mjs` to rerun the room membership check.

### Nearby furniture batches in Split and 3D

The Planner prepares batches of nearby opaque furniture parts that share the same material and render settings. It prepares tiles during idle time and keeps the individual pieces for selection, exports, and physics. If furniture moves or its mesh changes, the affected tile draws its original pieces until it can be rebuilt. Unaffected tiles remain batched. Batch geometry is limited to one million vertices per Planner scene.

The matched warm WebGPU comparison used Balanced Split and replayed 35 native pointer moves on the same 361-item, 180-wall fixture. Both versions ended at (276, 136).

| Measure | Original | Spatial batches |
| --- | ---: | ---: |
| Main-scene draw submissions per render | 2,017 | 1,155 |
| Draw submissions per shadow pass | 1,743 | 1,110 |
| p90 frame interval | 66.7 ms | 50.0 ms |

An instancing prototype also cut draw submissions but produced slower frames in the warmed comparison. The measurements above describe the spatially merged geometry used by the Planner. Structure and MEP accounted for about 81% of the remaining main-scene submissions in this fixture.

Direct-render image comparisons included refreshed shadows and ran in Chrome on both WebGPU and WebGL2. The two unbatched control images matched exactly on each backend. The batched image differed in four of 351,000 colour channels on WebGPU and three on WebGL2. The maximum difference was 22 levels in either comparison. Unit tests verify world bounds, ray picking, renderer-error cleanup, and fallback when a chair moves or becomes transparent. The native Split regression waits for batches in two visible tiles, moves a chair in one, and checks that the neighboring tile stays batched. Run it with `MF_BROWSER_GPU=1` and `node --test tests/planner_furniture_batches.browser.mjs`.

All six repository gates, 47 focused Node tests, and 54 Chrome GPU tests passed. The native suites covered Plan editing, orbit and walk tools, persistence, layer visibility, and the inspector.

### Hidden-ceiling draws

Fully transparent ceilings now use the shadow cameras during Planner rendering. The render wrapper restores their original layers before picking, exporting or any other scene access. Showing the ceiling or enabling its MEP x-ray view still draws the colored surface.

In a matched Balanced Split run on the 361-item, 180-wall fixture, hidden ceilings fell from 160 main-scene submissions per frame to zero. All main-scene submissions fell from 1,155 to 995 per frame. Hidden ceilings still contributed 126 submissions per shadow pass in both runs. Both versions ended the 35-move sofa drag at (276, 136), and both recorded a 50.1 ms p90 frame interval. Cutaway stubs accounted for about 60% of the remaining main-scene submissions.

Direct-render comparisons with refreshed shadows matched all 351,000 color channels on both WebGPU and WebGL2. The native ceiling regression verifies that a hidden ceiling casts a shadow, then uses the inspector checkbox to bring it back to the main pass.

### Cutaway mesh clipping

The cutaway builder now classifies each mesh using its transformed Y bounds before expanding indexed geometry. Meshes fully below the cut keep their original geometry. Meshes fully above it hide as a unit. Meshes that cross the cut still use the triangle clipper, including rotated opening frames and leaves.

In a controlled Node comparison with 180 wall groups and 1,440 indexed opening meshes, index expansions fell from 1,440 to 360. Nine timed trials after warm-up gave median clip times of 30.4 and 13.6 ms. Visibility, indices and vertex attributes matched byte for byte. In the instrumented Chrome setup, 809 of 1,064 meshes took the early exits.

All six repository gates passed, along with 53 focused Node tests and six Chrome GPU tests for ceilings, furniture batching, and drag persistence.

### Short walls in the near-side cutaway

The short walls in the Planner's near-side cutaway now share draw calls across nearby opaque meshes with matching materials and render settings. Orbiting changes the visible triangle indices in each batch. The vertex data stays cached, and the original meshes return between renders for scene tools. Materials that blend, including ghosted structure, still draw individually.

Across two matched Balanced Split runs on the 361-item fixture, short-wall submissions fell from about 594 to 433–437 per main-scene render, and all main-scene submissions fell from about 995 to 836–837. The p90 frame intervals for the 35-move sofa drag were 58.4 → 41.7 ms in the first run and 50.1 → 25.0 ms in the repeat. Both versions finished at (276, 136) in each run. These warmed local runs measure drag behavior after batches have had idle time to prepare.

Unit tests check that the same vertex buffer survives changes in short-wall visibility, that new walls join the next idle bake, and that a failed render restores the originals. The native regression changes the orbit, switches between short and hidden walls, and ghosts the structure. It checks that the visible batch follows each change. Run it with `MF_BROWSER_GPU=1` and `node --test tests/planner_cutaway_batches.browser.mjs`.

Direct-render comparisons with refreshed shadows used two camera positions on WebGPU and WebGL2. The unbatched controls matched exactly. The batched outputs differed in at most 45 of 351,000 color channels on WebGPU and 114 on WebGL2. The largest differences were 137 and 142 levels respectively.

All six repository gates passed, along with 43 focused Node tests and 46 GPU Chrome tests. The native sweep included the short-wall regression, furniture batching, ceiling visibility, orbit and walk tools, wall grips, and drag persistence.

### Cutaway batches during orbit and loading

Completed wall batches now become usable as their tiles finish preparing. Starting a drag pauses the remaining preparation. An orbit that brings new short walls into view rebuilds only the tiles they join. Changes to wall visibility rewrite an index buffer only when that batch's visible mesh list changes.

A paired camera replay on the 361-item plan used four views, including a close-up at a 520 cm orbit radius. Batch builds fell from 179 to 99 on WebGPU and from 180 to 96 on WebGL2. Index buffer updates fell from 238 to 167 and 164 respectively. Synchronous time inside the geometry bake went from 19.7 ms to 7.8 ms on WebGPU and from 17.6 ms to 9.3 ms on WebGL2. The WebGPU overview initially built 52 batches compared with 48 in the control as more walls came into view. Reuse saved the work in later views.

The final pixels, draw counts, and triangle counts matched the previous cache at all four views on both backends. The close-up submitted six cutaway draws and 104 triangles in both versions. These direct captures disabled shadows to isolate the cutaway mesh changes. All six repository checks, 53 focused Node tests, and nine GPU Chrome tests passed. The browser suite separately exercised the full renderer, including incremental rebuilds, style changes, ghosted structure, and regional shadow updates. The cache regression also verifies that an interrupted idle bake resumes, and that adding a stub keeps geometry in its neighboring tile.

### Cold 3D and repeated furniture shapes

Planner now caches the untextured geometry of repeated rounded boxes and crowned cushions. The cache is limited to 100,000 template vertices. Each mesh receives independent position, normal, UV, and parameter data so texture projection, editing, and disposal can proceed on that mesh.

Two paired foreground WebGPU runs used the 361-item, 180-wall, 45-opening plan in fresh Chrome profiles. The harness suppressed hidden 3D warm-up for both versions and measured through the end of the first synchronous scene submission.

| Cold 3D metric | Previous | With the shape cache |
| --- | ---: | ---: |
| Open 3D to first completed scene submission, first pair | 4.32 s | 2.80 s |
| Open 3D to first completed scene submission, repeat | 4.45 s | 3.50 s |
| Synchronous scene rebuild work, first pair | 3.11 s | 1.61 s |
| Synchronous scene rebuild work, repeat | 3.15 s | 2.60 s |

The baseline profile attributed about 842 ms of sampled CPU time to rounded-box UV generation alone. Texture completions still triggered scene rebuilds, and the faster repeat had four builds in the observation window compared with two in its control. The measured times describe this fixture and the local renderer.

All six repository checks, 29 focused Node tests and seven GPU Chrome tests passed. The furniture contract checks the rounded buffers against a fresh vendor geometry and verifies that mutating or disposing one cushion leaves later copies intact. Browser coverage included background 3D startup, saved door poses, native dragging, and incremental rebuild pixels on WebGPU and WebGL2.

### Late furniture textures and generated bump maps

Planner records which texture data was missing when it built each item. Completed image loads, PBR material sets, and generated bump maps can now invalidate their own dependencies. Furniture-only updates use the per-item path. Temporary meshes used to measure furniture height have their own dependency scope. A bitmap completion still waits for the end of an active furniture drag.

In two WebGPU comparisons, a 361-item fixture released one held furniture bitmap while a different bitmap was still pending for 359 other pieces. The control treated the completion as an unkeyed notification. It rebuilt the structure and 360 item groups. The targeted path rebuilt one group and updated its material. Synchronous refresh time went from 570 ms to 5.9 ms in the first comparison and from 457 ms to 7.7 ms in the reverse-order repeat.

The GPU regression uses separate embedded chair textures and a wall texture. It checks the synchronous export path, the next-frame update, the generated bump map, and the later wall-material update. Unrelated furniture stays in the cache throughout.

All six repository checks, 52 focused Node tests, and nine GPU Chrome tests passed. The broader browser sweep covered cabinet edits and compared incremental and full rebuild pixels on WebGPU and WebGL2.

### Late floor, ceiling, lawn, and roof finishes

When these finish assets arrive independently, the 3D view replaces the fallback materials on the existing surfaces and recalculates reflected light. Geometry, UV coordinates, and opaque shadow casters stay in place. The inspector preview refreshes its own material references. Ghosted structure, x-ray floors, and transmitted shadows still use the full rebuild when their textures need it.

Two paired native WebGPU traces used the 361-item, 180-wall, 45-opening plan. The harness held the wood floor color map until the scene had drawn, then released it separately from the other assets. The previous path replaced all 81 floor meshes. The material update retained all 81 and their vertex buffers. Synchronous CPU work was 57.4 → 12.0 ms in the first pair and 684.4 → 11.1 ms in the reverse-order repeat. The full-rebuild times varied substantially. In two additional pairs with ordinary asset timing, both versions rebuilt twice and reached the first completed scene submission in 2.56–2.65 s. Those traces did not show a cold startup speedup from this change.

Native Chrome on WebGPU and WebGL2 confirmed that each of the four finishes became ready with its original mesh and geometry intact and selected the same PBR finish as a subsequent full rebuild. The regression is in `tests/planner_texture_refresh.browser.mjs`. All six repository checks, 49 focused Node tests, and 13 native Chrome tests passed. Browser coverage included initial loading, the inspector during a drag, drag persistence, and independent full-rebuild fidelity on both backends.

### Late wall finishes in 3D and cutaway

Late custom bitmaps and PBR finishes on opaque straight walls now replace the fallback material on the existing meshes. The update retains the geometry, existing wall fades, and opaque shadow copies. Short-wall tiles using the old material resume drawing their original meshes immediately and prepare replacement batches during idle time. Other tiles retain their batches. Glass, x-ray and ghosted walls, and transmitted shadows keep the full-rebuild path when a finish requires it.

Two paired WebGPU runs used the same plan with 180 walls, 361 items, and 45 openings. The harness held the limewash color map until the scene was open. Releasing it replaced all 180 wall geometries in the control. The updated path retained all 180. Synchronous update work fell from 541.1 to 15.9 ms in the first pair and from 536.8 to 15.5 ms in the reverse-order repeat. These times cover the CPU scene update. The next draw can still spend time compiling the new material and uploading its maps. One optimized trace recorded a 339.4 ms synchronous scene draw after the update.

The Chrome regression exercised a real PBR finish on short walls, shadow copies, and faded walls on both hardware backends. It checked that faded walls kept their opacity during loading and kept the new finish when they returned to full visibility. The Node regression verified that switching a short-wall finish replaces the affected tile's batch and retains a neighboring tile's geometry. All six repository checks and 74 focused Node tests passed. The native sweep had one WebGL2 capture stability failure in the existing full-rebuild comparison. That same comparison passed on an isolated rerun.

### Shadow work from saved open doors

Loading a plan with open doors built their leaves in the closed position. While the leaves caught up to the saved position, every frame could refresh all eight shadow maps. A scene rebuild could repeat the same work. Straight and curved walls now build doors in their saved position. Rebuilds carry forward the motion of an existing door, and live toggles ease using elapsed time, so the animation keeps its pace when the renderer is busy. The final animation step still refreshes its shadows.

Native Chrome traces used 35 sofa moves on a plan with 361 items, 180 walls and 45 openings, with doors saved open and Split in Balanced quality. The earlier trace performed 216 shadow passes across 27 scene renders, eight per render. The updated trace performed 39 across 32 renders, about 1.2 per render. Shadow draw submissions fell from 333,941 to 67,362 and synchronous CPU time in the shadow passes from 2.59 s to 0.92 s. Both runs finished at the same sofa coordinates (276, 136). These are individual WebGPU traces on one fixture. They measure work avoided by restoring saved door poses. An explicit door toggle can still request full shadow updates while its leaves move.

### Sun shadows during furniture drags

During a furniture move, the Planner now projects the combined bounds of the old and new poses into the sun's existing shadow map. It clears the corresponding depth rectangle and redraws the casters that intersect that part of the light's view. The rest of the map is reused. A changed light pose or projection, a new shadow target, a full scene update, or a region that would cover most of the map uses the full shadow pass.

A paired Balanced Split trace used the same 361 items, 180 walls, 45 openings and 35 native sofa moves described below. Both versions rendered 51 main scene frames and ended at (276, 136). The control disabled only the regional sun pass.

| Sun shadow work per update | Full map | Regional |
| --- | ---: | ---: |
| Geometry draw submissions, mean | 1,397 | 34 |
| Synchronous CPU time in the shadow geometry pass, mean | 15.4 ms | 2.1 ms |
| Shadow-map texels refreshed | 4,194,304 | 1,364–1,680 |

The WebGPU regional path also submits one depth-clear quad per update. The WebGL2 fallback uses the shadow pass's scissored depth clear. The p90 frame interval in the paired WebGPU trace was 41.7 ms for the control and 41.6 ms after the change. Two window-light passes and the main scene still accounted for most of the synchronous rendering cost.

The native regression checks that a move changes the visible shadow, preserves a stationary object's shadow outside the updated region, and matches a forced full redraw pixel for pixel on WebGPU and WebGL2. Moving the sun triggers a full redraw. Run it with `MF_BROWSER_GPU=1` and `node --test tests/planner_planar_shadow.browser.mjs`.

All six repository checks, 37 focused Node tests and 10 GPU Chrome tests passed. The browser sweep also covered the saved pose after a drag, incremental rebuild fidelity, nearby furniture batches and hidden ceilings.

### Window-light shadows during furniture drags

Window lights and indoor spotlights now use the same regional depth redraw as the sun. Their perspective cameras project the old and new furniture bounds into the map. The cropped projection changes the area drawn while preserving the original depth calculation. The Planner redraws the full map when the box reaches the light's near plane or when the light's position, direction, or cone angle changes.

Two paired Balanced Split traces reused the 361-item, 180-wall, 45-opening plan and 35 native sofa moves. The control used full spotlight maps with the same regional sun pass. The second pair ran in reverse order. All four runs finished at (276, 136).

| Metric | Full spotlight maps | Regional spotlight maps |
| --- | ---: | ---: |
| Mean geometry submissions for both window lights, first pair | 1,718 | 88 |
| Mean geometry submissions for both window lights, repeat | 1,718 | 87 |
| Mean synchronous CPU time for both window-light geometry passes, first pair | 23.6 ms | 3.4 ms |
| Mean synchronous CPU time for both window-light geometry passes, repeat | 21.9 ms | 4.6 ms |
| p90 frame interval, first pair | 50.0 ms | 33.4 ms |
| p90 frame interval, repeat | 50.1 ms | 33.4 ms |

Each window map is 512 × 512. The regional redraws touched 190–5,184 texels per map and included one depth-clear quad per map. The paired runs count work per refresh because the renderer can skip or delay a refresh while the input sequence is in flight. The optimized runs produced 53 and 46 main-scene frames, compared with 36 and 40 for the controls. These local traces measure this plan and hardware.

All six repository gates, 67 focused Node tests, and 14 GPU Chrome tests passed. The native shadow tests used Planner's filter and matched full redraws pixel for pixel on WebGPU and WebGL2. They also confirmed full redraws after a light moved or a spotlight's cone angle changed. The sweep covered day, dusk, and night lighting, incremental rebuilds, drag persistence, ceiling visibility and furniture batches. The renderer's source check now follows the drag state cached by the animation loop.

The main-scene pass averaged 836 draws and 11.0–11.6 ms of synchronous CPU time per frame after the change. Cutaway wall stubs accounted for 392–393 draws per frame, the largest single group.

A separate cutaway probe found 48 active batches during the drag. A temporary experiment that accepted two same-material meshes per batch and doubled the tile width from 840 cm to 1,680 cm produced 789 main-scene draws per frame, compared with 837 using the current grouping. All runs reached the same final sofa position. Direct renders at two camera positions differed from the unbatched controls in at most 51 of 351,000 color channels on WebGPU and 198 on WebGL2. Edge fidelity and culling remain open for this candidate.

### Canvas visibility during 3D editing

The 3D render loop now uses the canvas's existing resize observer when it reports a visible size. Maximized Plan still hides the pane immediately. A previously hidden pane checks its bounds on demand so it can render pending edits as soon as it opens. Before the observer's first notification, the bounds check also covers startup.

A paired run of the same 35-move Split fixture restored the old canvas query for the control. The render loop went from 85 `getClientRects()` calls to zero, and both runs finished at (276, 136). The control CPU profile attributed about 56.5 ms to those calls. Other parts of the Planner may still need layout queries for their own controls and overlays.

To repeat the stress trace, use a 10 × 10 node grid at 420 cm spacing with walls between adjacent nodes and an opening on every fourth wall. Alternate doors saved open and windows. Place 360 chairs outside the first few rooms and a 150 × 70 cm sofa at (100, 120). In a 1460 × 940 viewport, use Split at 1 px/cm with Balanced quality. Send 35 native pointer moves in 5 px horizontal steps with vertical offsets cycling from 0 to 15 px. Count shadow passes per visible scene render and canvas bounds calls attributed to `plannerCanvasHidden`. The browser regression listed below exercises the saved and live door poses and the visible-canvas layout reads on desktop and phone.

Native checks also covered hidden-pane catch-up and preview refresh after edits. The dusk regression now pauses an actual idle compile, interrupts it with an orbit move, then lets a new idle run warm the star field. With the site backdrop visible, Chrome reached dusk and night without building a synchronous render pipeline during the transition.

The lighting comparison passed on WebGPU and WebGL2 at 13:00, 17:30 and 22:00. The fixture counts active shadow sources by positive intensity and waits for the shadow update to reach the renderer. Repeated per-light control captures matched exactly. Each comparison with the light loop differed in at most two of 1,802,688 image channels, by one level per channel. The test allows a one-level difference in at most 0.01% of channels.

### Wall-join lookup reuse in Plan and 3D

The straight-wall builder, sampled-wall builder, cutaway shadow copies and scene framing now share one wall-joint lookup per synchronous 3D rebuild. Plan shares the same geometry lookup within its passes for wall fills, presentation outlines, dimensions and bounds. A new pass reads the current wall and opening lists, so a wall move, floor change or opening reassignment immediately changes the lookup. The wall mesh cache also indexes openings by host while retaining document order in its geometry keys.

The paired Chrome fixture used a 10 × 10 node grid at 420 cm spacing, with 180 walls and 45 openings. It included curved walls, mixed wall heights and widths, doors saved open and a 125 cm cutaway. Split ran in Balanced quality on WebGPU. These local medians cover five synchronous rebuilds per 3D case and seven synchronous repaints per Plan case.

| Case | Previous | After |
| --- | ---: | ---: |
| Split, complete wall rebuild | 166.4 ms | 153.7 ms |
| Split, wall edit with mesh reuse | 130.1 ms | 112.9 ms |
| Split cutaway, complete wall rebuild | 300.5 ms | 253.2 ms |
| Split cutaway, wall edit with mesh reuse | 259.6 ms | 225.5 ms |
| Technical Plan, changed wall / pan | 24.2 / 8.2 ms | 21.6 / 6.8 ms |
| Presentation Plan, changed wall / pan | 22.9 / 12.2 ms | 19.7 / 10.0 ms |

In the full cutaway rebuild, joint index construction visited 1,008,360 wall records and 207,990 opening records before the change. Afterward it visited 180 wall records and 45 opening records. The fixture's four 3D cases matched geometry fingerprints covering transforms, positions, normals, UVs, indices and shadow flags. In the same Chrome session, the technical Plan issued the same 2,769 captured canvas commands with either lookup, and presentation issued the same 2,990. Captured edge pixels varied between repeated control paints as well as between versions. The native incremental 3D fixture passed its exact geometry and rendered-pixel comparisons on WebGPU and WebGL2.

All six repository gates and 243 focused Node tests passed. The regression for wall cache keys verifies interleaved openings across two neighboring hosts, including a string host ID.

### Idle frames and cutaway orbiting

The render loop now checks the shader warm-up key after it submits a frame, using that frame's light list and render context. A hidden or settled scene can stay idle without rebuilding that key on every display tick. During cutaway orbiting, near-wall tests use the thickness already resolved by the wall builder. A pending structural edit still resolves the current assembly. Stubs that finish fading in the same frame share their wall-joint lookup, and newly built stubs can use the scene rebuild's lookup.

The paired WebGPU trace used 112 walls, 37 openings and 120 furnishings. A three-second idle interval in Plan went from 359 warm-up key checks to zero, with zero 3D draws in either run. During the first 36-step cutaway orbit, synchronous time in the near-wall update fell from 39.5 ms to 6.9 ms. A repeat after the stubs were cached fell from 33.1 ms to 5.0 ms, with repeated thickness calculations falling from 4,032 to zero. These figures are local CPU measurements of the named routines.

A separate first-orbit replay matched the cut-wall set at all 36 camera positions and matched the final geometry of 50 visible stubs containing 327 meshes. Wall-joint index builds in that replay fell from 53 to 10. All six repository gates, 89 focused Node tests, and nine GPU-enabled Chrome regressions passed. Coverage includes pending wall assembly edits, shader warm-up after an interruption, the inspector after a plan-only edit, and the visible and hidden rebuild paths.

### Planner startup follow-up

Cabinet Designer buttons and commands are available when Planner opens. The designer and its production modules load when invoked. The map pickers share a single lazy load of the vendored Leaflet JavaScript and stylesheet. The site picker can be canceled while the assets are loading, and both picks use the same assets on subsequent opens.

Three paired runs used fresh Chrome profiles, the same working tree, and the local benchmark server. The control restored the eager module imports and Leaflet tags. Request and byte totals include the first three seconds of background work after the initial usable frame. The timings are medians.

| Metric | Eager startup | On-demand startup |
| --- | ---: | ---: |
| JavaScript requests | 562 | 522 |
| Decoded JavaScript | 11,835,471 bytes | 11,049,902 bytes |
| DOMContentLoaded | 500 ms | 467 ms |
| First usable frame in the harness | 1,108 ms | 1,089 ms |

The request and byte reductions matched on all three pairs. The timing samples overlap. The local server disables compression and caching, so its decoded sizes do not estimate production network delivery. To repeat the current measurement, run `node tools/perf_harness.mjs --only=boot --out tmp/planner-startup.json` three times. The harness now expands Chrome's Resource Timing buffer before navigation so the totals include the full module graph.

All six repository gates and 67 focused Node tests passed. Chrome verified the first use of the cabinet inspector button, a cabinet command, the editor switcher, and the furniture library button. It also verified that either map picker can open first and that reopening uses one copy of the assets. The cabinet slider passed after the test was changed to observe the work it queues, even when the renderer drains the queue in the next frame. Three broader browser failures reproduced with the eager control. The cabinet follow-up below resolves the mesh rebuild and explains the canvas mismatch. The phone Ask panel's bottom edge remains outside these fixes.

### Cold startup and feature imports

Planner wall constraints and parametric rebuilds now import the numerical sketch routines directly. CAD tools still use the existing sketch module entry point for document and history operations. Construction sheets, drawing downloads, survey exchange files and survey reports load their rendering and serialization modules when invoked. The survey picker opens directly from its button, and the report requests its window before loading the report module.

In three fresh Chrome profiles per version, the uncompressed local harness observed 524 → 501 JavaScript requests and 11,057,145 → 10,744,475 decoded JavaScript bytes. These totals include the first three seconds of background work. The final local medians were 1,022 ms before and 977 ms after for the first usable frame. An earlier comparison of the same startup changes varied around one second, so the local timings are less consistent than the request and byte counts. The harness's stale paint-request anchors were updated when it failed to boot against the split paint module.

An interleaved comparison in six additional Chrome profiles added 30 ms of latency and limited transfer to 1.5 MiB/s. The control restored the previous eager imports on the same local, uncompressed test server. The median first usable Plan frame moved from 8.21 s to 7.99 s, and all three paired runs improved. The profile measured only JavaScript completed before that frame and recorded 522 → 499 requests. Actual hosted transfer depends on compression, cache and connection speed.

The original and split numerical solvers returned identical reports and sketch data in matched 320- and 640-variable solves with diagnostics enabled and disabled. Median solve-time differences were below 0.12 ms on those fixtures. The 162 focused Node tests and 16 Chrome regressions passed. Chrome opened a construction sheet export from a cold Planner, exported and reimported a survey, generated its report, and exercised Project and Convert Entities in the CAD editor.

### Cabinet editing and texture loads

A GPU Chrome trace showed four completed texture loads changing the cabinet's global texture revision even though it had rendered with all its textures. The next door adjustment replaced all 58 of its geometries. Cabinet meshes now track whether their build used a fallback texture. A texture event triggers a refresh for such a cabinet, and unrelated texture loads leave the ready preview alone. Once an explicit custom finish is ready, moving its doors can retain its meshes too. Changing a finish, editing the cabinet definition, or crossing a motion threshold that adds or removes a part still uses a fresh build.

Two paired local replays called the Planner's normal item update path for 20 cabinet opening steps and interleaved four synthetic texture events. The previous code replaced the cabinet four times and disposed of 232 geometries per run. The repaired code replaced the cabinet zero times and disposed of zero geometries, with the same final geometry as a fresh build. Time inside the item update path was 66.7–74.2 ms before and 10.1–11.4 ms after. These timings cover only the item updates on this fixture.

All six repository gates, 29 focused Node tests, and all five cabinet browser tests passed. The browser tests cover the cabinet render in Planner, preview pixels and bounds, opening gestures, preset geometry, and a custom finish that arrives after the first build. For the 2D test, two fresh GPU paints also differed by a few antialiased edge pixels. The exact 2D pixel comparison now uses software rasterization in Chrome. The 3D comparisons still use the GPU.

### Cached furniture spans during editing

The cabinet opening slider cleared the shared cache of measured furniture heights on every input event. On a detailed plan, subsequent dimension, stacking, presentation and cutaway queries could rebuild geometry for pieces that had not moved. The slider now invalidates the edited cabinet's span key. Cabinet design changes invalidate cabinet spans, including linked pieces and neighboring units in a run. The Planner's variant, dimension, and manual product-size controls also scope their invalidations to the affected furniture type or cabinet types.

A Chrome fixture warmed 48 distinct furnishings around one cabinet, then ran 12 slider steps in each of Plan, Split and 3D. On the normal render path, geometry builds for other furnishings fell from 54 to 7 in Plan, 49 to 0 in Split, and 60 to 0 in 3D. The trace still recorded vertical-span builds for the cabinet itself.

A controlled replay also read the other furniture spans after every step to measure the cost of recovering missing heights. Each view previously made 576 queries that missed the cache and rebuilt furniture to recover those heights. After the fix, all 576 queries in each view hit the cache and returned the same heights. Time spent in those explicit span queries fell from 2.1–2.6 s per view to under 1 ms. Those timings cover span lookup and reconstruction.

All six repository gates, 124 focused Node tests, and 10 Chrome browser tests passed. The cabinet regression checks both the edited cabinet's height recomputation and retention of an unrelated sofa's span across opening and authoring. It also checks that a runtime opening adjustment retains a differently sized cabinet's span and that a design edit invalidates it. Direct browser checks exercised changing to a taller bed variant, accepting a 180 cm width, and applying a manually entered product height.

### Height measurements from the 3D scene

The first 3D build now records an item's vertical span from the meshes it already generated before mounting or merging them, when the cutaway or a mount needs the span. When a cabinet opening changes only pivots, the planner evaluates the existing mesh bounds relative to the furniture root. It keeps the height and clearance calculations in the same local frame used by a fresh build.

In two local Chrome comparisons with 49 new furnishings and an empty span cache, the first cutaway build stopped making about 49 additional furniture builds solely to measure height. The synchronous scene build took 532–539 ms before and 386–392 ms after on this fixture. A separate 12-step cabinet replay recorded 12 duplicate height probes in both Split and 3D before the fix and zero in both after. The Plan replay, with presentation style on, went from eight to two. Plan can still ask for a span before background 3D processes the edit.

A GPU regression compared scene-derived spans and mounting positions with fresh geometry for a cabinet with a lift door, a ceiling-mounted pendant, and a standing sofa. It checked the cutaway rules, one initial build per item, and continued cabinet mesh reuse after the lift door opened. All six repository gates, 122 focused Node tests, and 10 Chrome GPU tests passed.

### Follow-up review of the repair code

Gemini reviewed a second packet containing the Planner repair diff and the new shared-history implementation. Its counterexamples were checked against the full source and the relevant runtime. Some depended on code outside the packet.

- **Saving immediately before release.** An accepted drag can still change on pointerup when a saved clearance settles. The explicit save now retains the serialized state for that gesture and compares it when the gesture ends. Both native controls passed. An unchanged release stayed clean, and a changed final position became dirty with no additional pointermove. Rejected electrical-route moves now return before committing history.
- **Delayed replies and shared Undo.** A two-browser relay regression deliberately delayed the guest's chair move to x=600. The host moved the chair to 550 while the guest edited a separate table. After the authoritative reply, Undo of the table left both clients at table 220, chair 600. Undo of the guest's chair move restored the host's 550 on both clients. The test compared both peers' revisions at each Undo. Extra controls cover edits from a different floor, multiple moves of an opening or slab, carried riders, and an opening or corner changed while a room drag is in progress. Escape already suppressed publication for an unfinished gesture. The repair also makes the parametric runtime rebuild from the merged geometry. [Two-client regression](../tests/planner_shared_undo.browser.mjs) and [history controls](../tests/shared_plan_history.test.mjs).
- **Picking and stale clearances.** Removing a room designation without moving a piece could leave the displayed clearance at 205 cm while the numerical editor offered 260 cm. The clearance cache now tracks the extra scene inputs. A test for changing only the room's wall height already passed before that correction.
- **Group constraints and stairs.** The pointer reaches the canvas when a locked group member prevents a numeric edit. Compatible saved constraints survive a rigid group edit and a subsequent solve. An incompatible edit leaves the group's poses and constraints intact. Upper-floor cutouts follow the final constrained position of selected, dependent and carried stairs.
- **Large shared selections.** A 300-piece delayed-acknowledgment fixture checked that the first move and two other contested positions retained the host's authoritative ordering. Outstanding moves are retained until acknowledgment or a connection reset. Rejoining the same room requests an authoritative snapshot.
- **Preview readiness and model reuse.** A queued selection collapsed to two pixels produced zero draws. After reopening and injecting a failed first draw, the preview recovered and framed the correct item. At release an unselected rider with changed geometry now matches a fresh build. In a separate texture-loading control, six chair materials picked up the newly decoded bitmap and matched freshly built materials.
- **Guides after a camera update.** A native WebGPU control deliberately scheduled the overlay first and then moved the camera. After the scene rendered, the survey-line pixel at (363, 184) cleared and the pixel at (87, 184) became opaque. The final HUD paint used the displayed camera pose.
- **Placement ghost.** In the default translucent 3D preview, select-tool furniture reached all three pointer targets at plan coordinates (250, 220), (300, 180) and (360, 200). The volume update schedules its own main-scene render when its geometry changes.
- **Final shadows in Performance quality.** A native Split drag moved a chair from x=220 to 274 with the shadow-casting roof option enabled. The direct renderer updated the shadow map at x=274 and the queue finished empty. The test captured 28 scene frames with post-processing off.
- **Room layout worker.** Integration testing caught a regression outside the original drag fixtures. Importing two seating tables through the furniture-orientation module pulled renderer and model-building code into the layout worker. After Undo, a third furnishing preview could remain at “Checking layout…” in English and Hebrew. Sharing the tables from the pure placement resolver brought the worker's static import graph from 133 modules to 30 (31 at the original revision). Both language fixtures and the entrance-fit control passed with their original timeouts. [Worker dependency guard](../tests/lazy_boot_contract.test.mjs).

### Repository-wide browser sweep

The initial headless sweep completed with 473 passes, 30 failures, one cancellation and 224 skips. It ran while the repair work was in progress. The targeted checks on the final tree are the verification for the issues fixed here.

| Initial failures | Result of follow-up |
| --- | --- |
| Room fit, furniture layouts in English and Hebrew, and checklist draft | The worker dependency regression was fixed. The original layout controls passed after the fix. The English workflow still exceeded its 7.5-second wait once under concurrent load and passed in isolation. The checklist also passed on the repaired tree and the original revision, producing the requested 181.25 × 202.75 cm room and restoring the former scene with Undo. |
| Storey tabs and floor navigation | Both revisions counted two accessory buttons as floor tabs in these fixtures. Actual floor addition and Undo were correct. Both revisions briefly hid the floor strip during 3D → Split before it reappeared. |
| Agent kitchen placement and wall-tool kitchen example | Both failures reproduced against the original revision. The agent fixture returned a successful batch with only the “keep” poses. The wall-tool example detected two rooms, where the fixture requires at least three. |
| Cabinet width and modeler cabinet width | Both assertions failed the same way on the original revision and the repaired tree. Cabinet production exports passed on isolated reruns on both revisions and failed intermittently during the sweep. |
| CAD parameter check | Both revisions timed out headless and passed with a native GPU, measuring a change from 24 to 60 cm³ while preserving the document. |
| Room display unit fixture | The original and repaired fixtures both read 350 cm when calling the guide edit directly. The public metre selector displayed 3.5 m, accepted 3.4125 m as 341.25 cm and restored 350 cm on Undo. |
| Mobile toolbar and narrow CAD layout | Both revisions offered “On wall” where the mobile fixture expects “Edit”. Both had the same 36 × 11 px overlap between the CAD view controls and selection filters. Mobile selection identity and desktop editor boot passed on both revisions in isolated comparisons. |
| CAD sketch, assembly and responsive forms | The typed rectangle produced the same 8 cm width on both revisions, and both failed the assembly mate-disclosure assertion. The model editor drawer and responsive feature-flow fixtures also failed against the original revision. Gear creation, gear options and gear relation fixtures passed when rerun on the repaired tree. |

The final 15-case GPU bundle passed 14 on its first run. The walking control recorded no progress during its fixed 600 ms input window under concurrent load. On a separate GPU run all seven survey and walking cases passed. The dedicated drag, preview, save, elevation and collaboration cases all passed in the final bundle.

### Node verification

All six `npm run check` gates passed. The final 66-file Planner-domain run passed 674 of 674 tests. This includes placement, survey, shared history, picking, support stacks and wall-plane editing. A fresh run of modified Planner Node fixtures passed 265 of 265. These runs overlap. The local relay, MCP process, backup, transport, and Windows junction cases passed in focused reruns with normal host access. All 15 CAD performance tests passed with GPU-enabled Chrome.

The earlier aggregate Node sweep finished with 7,496 passes, 62 failures, two cancellations and three skips. Its log includes failures from isolated harnesses that were subsequently updated and from host-access cases that passed on separate reruns. The latest verification for the door and visibility changes covers all six repository gates and 59 focused Node tests. A clean repository-wide rerun remains open.

### Reproduction commands

Use Node 24+ and a Chrome installation with a working GPU for the 3D checks. From the repository root, run the following in PowerShell. The individual files contain the fixtures and assertions.

```powershell
npm run check
node --test tests/shared_plan_history.test.mjs tests/plan_sync_structure.test.mjs tests/stack_locked_riders.test.mjs
node --test tests/planner_shared_undo.browser.mjs tests/layout_tools.browser.mjs
$env:MF_BROWSER_GPU = '1'
node --test --test-concurrency=1 tests/planner_background_3d.browser.mjs tests/planner_dusk_prewarm.browser.mjs tests/planner_light_loop_fidelity.browser.mjs
node --test tests/planner_scene_clone_cost.browser.mjs
node --test --test-concurrency=1 tests/planner_incremental_fidelity.browser.mjs tests/planner_style_resolution.browser.mjs
node --test --test-concurrency=1 tests/planner_lazy_tools.browser.mjs tests/survey_workflow.browser.mjs tests/convert_entities_countertop.browser.mjs
node tools/perf_harness.mjs --only=boot --out tmp/planner-startup.json
node --test --test-concurrency=1 tests/planner_drag_persistence.browser.mjs tests/planner_distance_edits.browser.mjs tests/planner_elevation_stack.browser.mjs tests/inspector_preview_drag.browser.mjs tests/survey_gpu.browser.mjs
```

## Original audit and comparison trials

The editing stalls reproduced in Plan, Split, and the perspective 3D editor. **Start with the work triggered by each move and by release.** In the furnished demo apartment, the warmed side preview drew zero frames during eight sofa drags. In 3D, pauses remained when the preview was suspended. The preview does contribute work when first opened, when it repaints after release, and even when its drawer is fully offscreen.

| Observed interaction | Current behavior | Browser trial and result |
| --- | --- | --- |
| Push a sofa against a wall in 3D | 18 pointer positions across 23.4 pixels, unchanged sofa, 124 main-scene renders | Skip the scene request when the model is unchanged. Zero renders during that interval. Pulling away moved the sofa 32 cm and reproduced every recorded pose and guide. |
| Push a window against the end of its wall in Split | 15 further movements at the same window station rebuilt the house 15 times, taking 125.5 ms | Compare the clamped station before invalidating 3D. Zero rebuilds while held. All five subsequent changes still rebuilt and the window ended at the same station. |
| Drag a selected wall endpoint 24 times | Inspector refreshes accumulated 473 ms in Plan and 432 ms in Split | Updating the live length and angle, then refreshing on release, took 3.2 and 3.6 ms respectively. Final inspector values matched. |
| Release a selection of 32 chairs | 32 constraint passes, 1,152 scene reads, 107 ms | One pass, 36 reads, 11 ms. All 68 item poses and saved constraints matched, including a dependent chair that moved 31 cm. |
| Undo in a shared plan after another person moves a different item | The host reverted the guest's independent edit. Saving and reconnecting could propagate the rollback. | An operation-scoped inverse preserved both users' intended changes in the independent-edit case. Treat this as a release-priority data integrity issue. |

The original audit used disposable browser sessions or isolated benchmarks for the comparisons below. The repair section above describes subsequent changes in the working tree. Retain these fixtures when checking another revision.

## How to verify and work through the report

1. Follow the repository's `AGENTS.md`. Use Node 24+, run `npm start`, and open `http://localhost:8765`. The built-in apartment contains 43 items in the tested fixture. “Plan” means the 2D canvas, “Split” means the 2D canvas and main 3D pane together, and “3D” means editing directly in the perspective canvas. The inspector preview is a separate renderer.
2. Begin with **D1–D3** for data integrity and **R1–R4** for the reported stutter. Make each family a separate patch. If an issue already passes, record the revision, fixture and result. Preserve unrelated working-tree edits.
3. For interactive tests, use actual mouse, touch, or keyboard input. The repository provides [a Chrome harness](../tools/browser_harness.mjs). For a mouse hover, send a move with zero buttons and omit the left-button field. For rendering comparisons use a GPU-capable browser, log the renderer backend, and compare the same scene, camera, viewport, and quality setting.
4. Record pointer press, movement, release, and the next settled frame separately. Count actual scene renders, inspector draws, full rebuilds and constraint passes. Count `requestAnimationFrame` intervals separately from CPU time inside a function. Compare item poses, rider poses, editable labels, actual displayed pixels where relevant, Undo/Redo, and saved/reopened data.
5. After each patch run its focused tests and `npm run check`. Before merging the repair series, run the full repository gates and the relevant GPU browser scenarios. The full CI suite was not run for this report-only change.

**Reading the evidence.** Numbers refer to local fixtures. A cumulative 125 ms across 15 moves is different from one 125 ms frame. A frame interval measures browser scheduling and can include other work. One Plan trace contained an isolated 10.3-second interval whose cause was not established. Report new timing distributions on the target hardware. Counts and outcome equivalence are the more portable acceptance criteria.

## D. Protect saves and shared edits

| ID | Reproduce and observe | Fix direction and acceptance |
| --- | --- | --- |
| **D1 · Undo and Escape can discard another user's work** | Open one disposable plan in two Chrome profiles using the local relay. Host moves a table from x=220 to 250. Guest then moves a different chair from x=520 to 576. Host Undo restores the chair to 520 locally as well as undoing the table. Both clients can show revision 2 with different geometry. Saving and rejoining reproduced the rollback on the guest. In a separate run, Escape during the host's unfinished drag also removed the concurrent chair edit on the host. | Apply the local gesture's inverse or rebase its undo state over incoming independent operations. After Undo or Escape, both clients and a reopened file must show table 220, chair 576. Separately define and test same-object conflicts. Start in [history](../js/history.js) and [plan synchronization](../js/plan_sync.js). |
| **D2 · Save during a drag can mark an older position clean** | Drag a chair, press Ctrl+S at x=336 without releasing, continue to x=420, then release. The current scene showed 420. Quicksave and IndexedDB still contained 336 while the document reported clean. A separate test found that a host receiving only a guest edit retained the previous saved/recovery state without showing dirty. | Track edits after the saved revision, including the tail of an active gesture and accepted remote mutations. Verify explicit save, recovery after idle, normal release, and Escape. Reopening a document reported clean must reproduce its displayed coordinates. See [history](../js/history.js) and [recovery](../js/recovery.js). |
| **D3 · Room transforms and elevation edits diverge between peers** | Move a furnished room 80 cm. Both clients can receive the moved walls while only the host moves the carried furniture. In a second test, the guest moved an outside chair 32 cm before the host released the room. The host showed the changed walls and the guest retained the original walls. Moving a table in front elevation also changed only the host. | Synchronize carried item transforms, preserve pending local structure when unrelated incoming item operations arrive, and broadcast elevation changes. In the combined room trial both exports agreed on x=80 for the wall, 300 for the inside table, and 892 for the outside chair. Verify with two real clients and a reconnect. See [plan synchronization](../js/plan_sync.js), [room movement](../js/interaction/plan_move.js), and [gesture release](../js/interaction/pointer_up.js). |
| **D4 · Saving a wall assembly can bypass history and dirty state** | On a clean saved project, rename the generic assembly in the wall-assembly dialog and choose Save assemblies. The working name changed, the saved copy retained the original, and Ctrl+Z had no effect. | Commit the assembly change through document history. Verify dirty state after editing, Undo/Redo, Save, and reopening. Start in [planner UI](../js/ui.js) at the assembly-save handler. |
| **D5 · Group moves reread survey photos on the receiving client** | With two authenticated local sessions, attach six distinct PNGs of about 184 KB each and move 64 selected pieces. The guest reread 384 IndexedDB photo records, returning 94,232,320 data-URL characters. A related run with 1,500 survey points recomputed the structural signature 64 times. | Trigger photo reconciliation when references change and keep unrelated item operations off the structural-signature path. The trial made zero photo reads for the move, kept all 64 positions and the revision equal, and subsequently transferred a newly added photo with matching SHA-256. See [plan sync](../js/plan_sync.js) and [survey photo sync](../js/survey_photo_sync.js). |

## R. Remove unnecessary work from editing

### R1 · Request a 3D scene render only when a move changes its contents

In the perspective editor, place a 128 × 64 cm sofa at (300, 38) against a 12 cm wall along z=0. Use Balanced quality. Keep holding the mouse and push toward the wall across 18 distinct positions, then pull away 32 cm. The sofa remained at z=38 during the push. The main scene rendered 124 times. A guard on the item-move path eliminated those renders and preserved all 26 recorded poses, scene-object positions, and guide hit boxes, including the pull to z=70.

A separate test moved the mouse with **no button down** across three pieces in the built-in apartment. The 21 moves triggered 59 scene renders in one run and 140 in another. Leaving the scene idle preserved the same hover targets, hit boxes and the actual 836 × 727 composited screenshot. Hovering with the wall tool still rendered its preview, and clicking still selected the sofa. Preserve tool previews, changes of selection, pending model updates, camera movement, shadows and live animations. Inspect [the perspective input dispatcher](../js/planner_3d.js), especially `send`, and [the render loop](../js/view3d/render_loop.js).

### R2 · Compare the opening's final station before rebuilding the house

Create a 520 × 400 cm room with 12 cm walls. On its first wall add a 100 cm window at station 80, sill 92, height 115. In the 2D pane of Split, drag left until the station clamps to 50. Continue moving left, then reverse. The recorded stations on reversal were **60, 72, 85, 96, 112**. While held at 50, the current editor rebuilt the entire 3D scene on each of 15 movements. The trial produced the identical sequence with zero held rebuilds, then five rebuilds on the five genuine movements. Check the opening branch in [plan movement](../js/interaction/plan_move.js), near line 618. Compare the clamped value before marking dirty. Also check no-op history entries, constraints, Undo and release broadcasts.

To count rebuilds without changing the checkout, open Chrome DevTools → Sources → `js/view3d/items_layers.js`. Set a conditional breakpoint on the first executable line inside `rebuild3D` with `console.count('rebuild3D'), false`. In Split, hold the window at station 50 until the view settles, then move farther left in 15 small steps about 65 ms apart. Count new console entries during those steps. Reverse direction before releasing to verify that real changes still rebuild the scene.

### R3 · Consolidate overlay drawing and remove a repeated DOM query

A 28-move sofa drag called the 3D placement-overlay painter from the immediate input handler, the 2D post-paint callback, and the main 3D frame. The first two contributed **56 extra paints and 307 ms** in a matched run. Drawing the overlay from the main frame during this gesture preserved all 28 item poses and guide hit boxes. The 90th-percentile frame interval stayed near 25 ms in that comparison. Keep immediate hit feedback and verify tool, survey, camera and Split-pane behavior before extending this to other gestures.

The same code repeatedly asks the whole document whether the body has any of three game classes. On a matched sofa path, the current check ran 316 times and took 188 ms. Testing the body element directly took 3.1 ms for 320 calls. All eight game-class combinations, the recorded poses and guide hit boxes matched. Start at `gameActive`, `send`, `onAfterRender`, and `paintPlanner3D` in [the 3D planner](../js/planner_3d.js).

### R4 · Retain unchanged geometry after drops, nudges and direct-render frames

- **Sofa release.** Two warm drops in the furnished apartment performed separate full-house rebuilds of 103 and 78 ms. An incremental transform matched the forced rebuild on 397 visible meshes and Undo. Keep structural, visibility, physics, texture-completion, and changed-bounds fallbacks. Inspect [the drop finalizer](../js/view3d/items_layers.js) and [pointer release](../js/interaction/pointer_up.js).
- **Keyboard repeat.** Hold Right for 16 key events. The sofa moved 32 cm and rebuilt the house 16 times, taking 392 ms in rebuilds. Queueing transforms for the moved pieces and riders yielded zero full rebuilds. The 258 visible furniture meshes matched a forced rebuild in the control.
- **Performance quality.** A 2 cm chair nudge rendered seven times. Six renders were temporal settling frames even though this preset disables post-processing. A trial produced the same full-resolution 351 × 250 image after one render in each direction. Balanced quality retained its six settling frames. Count redraw reasons in [the main loop](../js/view3d/render_loop.js) and preserve queued shadow work.

### R5 · Keep inspector and plan-canvas updates local to the movement

| Scenario | Observed work | Verification target |
| --- | --- | --- |
| Drag a wall endpoint with the inspector open | 24 moves repeatedly rebuilt the properties panel. Cumulative time was 473 ms in Plan and 432 ms in Split. One call took about 53 ms. | Update live length and angle during the drag. Refresh the complete panel once on release. Compare all final fields and both live values. See [planner UI](../js/ui.js). |
| Drag or rotate furniture | A chair movement trace generated hundreds of redundant DOM writes. Rotating a table with a rider through 90° produced 37 full plan paints and 106 ms of painting. A trial produced one full paint and 7.5 ms. | Check the table, its rider, rotation, final paint and Undo. See [plan painting](../js/plan2d.js) and [interaction](../js/interaction.js). |
| Edge-pan or wheel-zoom with the mouse held | The viewport origin or scale changed while the base canvas retained the same pixel hash until release. The overlay continued moving. A replay could also lose the held Alt modifier. | Invalidate the cached base when the viewport transform changes, including during a drag. Compare visible background motion in Plan and Split and verify the modifier remains effective. |
| Drag with 420 chairs outside the view | Three stages of a 12-step gesture drew 1,262 furniture glyphs. Culling reduced this to two. Twelve keyboard nudges drew 5,052 glyphs versus 12. | Test rotated plans and border cases. Isolated furniture-layer hashes matched at 0°, 37° and 90°. Full-scene readbacks varied between consecutive renders. |

### R6 · Profile the side preview separately

Eight warm sofa drags in Plan and perspective 3D drew **zero** frames in the side preview during the hold. In 3D, the 90th-percentile frame interval was 33–42 ms across enabled and suspended runs. A separate warm release spent 28 ms drawing the side preview, including about 16.5 ms scanning shader variants.

Cold selection has a different failure mode. In the 43-piece apartment one cold preview signaled ready at 3.27 s and first drew at 11.12 s. At a 970 px viewport, a fully offscreen inspector drawer still drew and started shader warm-up. A visibility-aware trial deferred work until the drawer opened. Across seven furniture previews with structure hidden, 738 of 1,260 ray–mesh intersection tests examined hidden geometry. Pruning invisible ancestor branches left 522 tests, the exact same visible occluders, and reduced the measured work from 25.2 to 15.4 ms.

**Acceptance.** Test cold selection, a warm drag, release, a closed narrow drawer, reopening, and switching selections during initialization. Mark ready after the first successful draw. Ensure visible occluders and camera framing agree. Inspect `canvasDisplayed`, `fitSelection`, `paint`, and `previewOccluders` in [the inspector preview](../js/inspector_preview.js).

## G. Geometry, picking and measurements that can make a drag appear stuck

| ID | Reproduction and impact | Suggested repair and regression check |
| --- | --- | --- |
| **G1 · A label can cover an entire chair** | In Plan and Split, select a 48 × 45 cm chair at 0.65 px/cm. The clearance label intercepted all 81 sampled interior points. Real center drags with mouse and touch left the chair still. | Place the control outside small footprints and keep a reachable edit target. The trial moved the chair 24 cm and still opened the original 184.9 cm clearance. See [plan overlays](../js/plan2d/overlays.js) and [distance hit boxes](../js/distance_pills.js). |
| **G2 · Floor and ceiling share the wrong click target** | Put a chair 35 cm above the floor. Clicking the floor segment of the combined label opened the 149.9 cm ceiling gap. Entering 45 moved the bottom to about 139.94 cm. | Register a hit box for each displayed value. The trial opened 35 and left the chair 45 cm above the floor. Verify both segments with touch and mouse. |
| **G3 · A curved wall is measured as a straight chord** | In a 520 × 400 cm room, use a 10 cm wall from (0,0) to (520,0) with `geometry: {type: "arc", bulge: -0.5}`. Place a 48 × 40 cm chair at (260,200), rotation 0. The wall centerline reaches z=130. The inner face is 45 cm from the chair. Plan and 3D both showed 175 cm and clicking opened no editor. The straight control showed 175 and allowed entry of 30. A separate numeric move crossed a curved interior partition that a straight partition correctly blocked. | Measure the physical curved face and share its reference with numeric editing and swept collision checks. Verify both sides, curves with either bulge sign, legal moves and wall crossing. Start in [live measurements](../js/measure.js), [keep-scene construction](../js/item_keep_plan.js), and [the distance solver](../js/item_keep.js). |
| **G4 · The number editor can move the wrong geometry** | In 3D a group label showed 135 cm and opened as 364. Entering 100 collapsed the gap between two pieces from 259 to 5 cm. In another fixture, typing 20 cm of ceiling clearance over a 200 cm wardrobe put its top at 300 in a room with a 240 cm ceiling. | Use the same group footprint, room-specific ceiling and axis for rendering and editing. Require identical displayed/opened values, preserved group offsets and an attainable result. See [group geometry](../js/group_frame.js) and [numeric placement](../js/item_keep_edit.js). |
| **G5 · A numeric move can leave a plant attached in midair** | Place a 30 cm plant on a 75 cm table with 60 cm depth. A horizontal numeric edit moved it 104 cm from the table center. The saved object still had the table as its host and elevation 75. Moving the table 39 cm pulled the plant along. Reproduced in Plan and 3D. | Reevaluate support after a horizontal numeric move and update the persisted host. Calling [the existing support refresh](../js/stack.js) put it on the floor and it stayed still when the table moved. |
| **G6 · Lamp hit tolerance can win over the object under the pointer** | In narrow Split at 970 px, 59 of 99 points on the demo sofa selected lamps. A center drag moved a lamp 48 cm while the sofa stayed still. Some chosen lamps were 1.28 m away. In a controlled Split scene, pointing at a chair under a ceiling light also set the hover item to the light while a click at the same pixel selected the chair. | Give actual footprints precedence over expanded fallback targets in Plan. In perspective, reuse the visible surface hit for hover. Verify lamp-center selection and empty-floor slop remain usable. See [pick tests](../js/interaction/hit_test.js) and [hover handling](../js/interaction/plan_move.js). |
| **G7 · Touch can leave the next four drags stuck** | Begin dragging a chair in 3D, add a second finger, release both, then try four single-finger drags. The stale first-pointer state kept interpreting them as a pinch. Switching views recovered. Separately, dragging a selected group by touch could orbit the camera, and a long press on a chair could open a room menu far from the finger. | Clear the abandoned pointer state when gesture ownership changes. Test a canceled gesture, the very next single-finger drag, pinch navigation, group dragging, and the menu's target and screen anchor. See [3D planner input](../js/planner_3d.js). |
| **G8 · Wall collision ignores some actual openings and wall offsets** | A 48 cm chair stopped at a 160 × 220 cm open passage. In a 40 cm thick offset wall fixture, an item placed flush could jump 20 cm sideways when dragged 2 cm parallel to the wall. | Feed physical wall bands and traversable openings into the collision solver. A trial passed the open doorway and still blocked a 36 cm passage or a 250 cm tall object under a 220 cm head. See [wall segment construction](../js/item_orient.js) and [wall collision](../js/item_wall_snap.js). |
| **G9 · Elevation movement depends on input frequency** | Replay the same 64 px front-elevation drag with 1, 6 and 18 moves. The model moved 15, 53 and 144 cm. A separate Shift+Up group nudge moved hidden depth by 10 cm while both selected heights stayed unchanged. Elevation dragging a supported table could leave its plant behind. | Freeze the elevation mapping for the gesture and reuse group/rider transform rules. The fixed-mapping trial moved 15 cm at all three event rates. Verify single items, groups, supports, peer propagation and Undo. Start in [elevation](../js/elevation.js) and [plan movement](../js/interaction/plan_move.js). |
| **G10 · Units differ between the label and editor** | Set furniture units to inches. A 364 cm gap appeared as “364” in Plan, “143.3 in” in 3D, and 143.3 in the numeric editor. | Use the same domain-aware formatter for the Plan label. Compare both views and the editor after changing units. |

## S. Scaling findings and expensive projects

The counts below identify work that grows with scene size. Timings are cumulative over the stated fixture unless a median or individual build is specified.

| ID and fixture | Current → trial | What to preserve |
| --- | --- | --- |
| **S1 · Stack and group lookup.** 905 items, 162 selected | 296,840 scanned records → 909 per movement. Median measured routine 8.3 → 0.8 ms. Another 501-item stack fixture made 31,375 ID comparisons in a lookup. | Build a lookup for the active operation and invalidate on membership changes. Compare two-level riders, locked stationary items, relative offsets and Undo. [Stack logic](../js/stack.js) |
| **S2 · Group release constraints.** 32 selected chairs, 35 unrelated saved distances, one live dependent | 32 solves and 1,152 scene reads → one solve and 36 reads. 107 → 11 ms. An independent 22-piece fixture reduced scene lookups from 903 to 22. | Batch affected roots after final placement. Verify saved references, stale references, locked pieces, Alt behavior, and dependent movement. [Release](../js/interaction/pointer_up.js) and [constraint adapter](../js/item_keep_plan.js) |
| **S3 · Live clearance outlines.** Drag a chair through 12 positions with 300 round stools | 7,224 outline constructions → 324 when unchanged stools were reused. Measurement time 64 → 27 ms in Plan and 87 → 35 ms in Split. A separate conservative distance filter reduced 7,212 constructions to 60 in a fixture with near, overhead and range-boundary obstacles. | Compare every guide at every position, including when the nearest overhead object changes. Invalidate on pose, dimensions, outline and visibility. [Measurements](../js/measure.js) and [outlines](../js/item_outline.js) |
| **S4 · Imported geometry.** Registered 9,800-triangle furniture model | One model build took 930 ms; the comparison build took 4 ms. Loading the fixture took 2.66 → 0.37 s. A separate translation test using a synthetic 131,841-vertex stress mesh reduced 25 precise bounds scans to one, 376 → 14 ms. | Compare vertex positions, normals, triangles, materials, transforms and exact world bounds. Include rotation, deformation and child changes as controls. [Model decorations](../js/modeler/viewport_decorations.js) and [precise bounds](../js/core/precise_bounds_cache.js) |
| **S5 · Ray tests during 3D dragging.** Selected or faded high-detail item under the pointer | For the registered 9,800-triangle model, 17 wall probes took 97 → 5 ms when the moving mesh was excluded before intersection. Filtering a faded imported model gave 60 → 3 ms in a separate trial. | Verify every wall hit and final pose. Ordinary visible furniture in front of the wall must still block the ray. [Drag probe](../js/view3d/drag_probe.js) |
| **S6 · First move in a project with imported definitions.** Seven registered meshes, 3.2 MB project | Three history serializations on the first chair movement accumulated 50.4 ms. One snapshot took 23 ms in the comparison. | Keep the original pre-gesture document and the imported definitions intact through Undo/Redo. Compare serialized definitions by hash. [History](../js/history.js) |
| **S7 · Survey overlay.** Move furniture with 1,500 survey points | Across 16 moves the measured overlay paths took 736 → 226 ms when duplicate drawing and repeated survey feature searches were removed. The 1,500 handles and complete overlay alpha hash matched. With 240 normalized contours, eight paints also cloned 23,040 points solely to check handle eligibility. | Separate read-only eligibility from validation of an actual edit. Recheck lock and role changes live. [Overlay](../js/planner_3d.js) and [survey vertex checks](../js/survey_vertex.js) |
| **S8 · Cabinet neighbors.** Slide a wall cabinet past one neighbor with 400 unrelated pieces | 10,025 outline calculations → 25 over 25 movements. The measured routine took 111 → 24 ms. | Filter conservatively before building outlines; compare all positions, guides, dimensions and Undo/Redo. [Wall-plane movement](../js/interaction/wall_plane_drag.js) |
| **S9 · Curved walls.** Isolated Node benchmark, 32 arcs and four straight walls | Across 48 segment builds, 18.8 → 3.7 ms by reusing the resolved curve for its samples. The original performed 498 additional curve resolutions per build. All 470 output segments matched. | Preserve orientation, wall thickness, offsets and collision results. This is a routine-level benchmark. [Segment construction](../js/item_orient.js) |
| **S10 · Electrical and multi-floor work.** Repeated rejected conduit moves; moving one staircase in nine storeys | In the conduit fixture, 16 3D replacements took 234 ms; the trial made four in 78 ms with the same final vertex data. Stair updates cloned eight inactive floor records where one was affected. | Gate unchanged geometry and update only floors whose openings change. Compare cable vertices, floor contents and Undo. [Stair synchronization](../js/stair_floors.js) |

## C. Additional correctness and functionality findings

| ID | Observed behavior | Regression scenario for the repair |
| --- | --- | --- |
| **C1 · Locked room rotation** | The inspector's 15° rotation changed a locked room. Rotating its unlocked neighbor also deformed the shared wall of a separately locked room, changing its area from 11.2 to about 11.01 m². | Protect affected locked geometry. Assert unchanged shared endpoints and room area, and that an unlocked control still rotates. [Room transforms](../js/interaction/layout_drag.js) |
| **C2 · Furniture lock bypass** | A numeric clearance edit moved a table 264 cm when its normal drag was disallowed by the layer or work set, in Plan and 3D. Double-clicking a wardrobe on a locked furniture layer in 3D could convert it to a cabinet system just by opening the designer. | Route edits through the same permission check as dragging. Compare the serialized object before and after opening or canceling the designer. [Layer rules](../js/layers.js), [distance editor](../js/item_keep_edit.js), [3D interaction](../js/planner_3d.js) |
| **C3 · Detached stairwell** | Move an entire room by 100 cm. Its stair moved from x=200 to 300 while the upper-floor cutout stayed at 200, including after Redo. Dragging the stair individually kept the cutout aligned. | Reuse stair synchronization for carried stairs. Assert matching floor geometry after release, Undo, Redo and reopen. [Room movement](../js/interaction/plan_move.js), [stair floors](../js/stair_floors.js) |
| **C4 · Disconnected automatic corridor** | Dragging an L-shaped room produced a 120 × 170 cm corridor where the destination wall was actually 240 cm away. The extra room, three walls and single doorway survived Redo. | Verify contact with the actual boundary edges at both ends before committing. Preserve the rectangular-room control that correctly creates a corridor with two passages. [Corridor routing](../js/corridor_route.js) |
| **C5 · Sloped-wall cabinet clearance** | Slide a cabinet along a declining wall. Its top stayed at 246.9 cm where the wall over its footprint fell to 158.75 cm, an overhang of 88.15 cm. | Use the minimum available height across the footprint. The local-height trial limited the top to about 158.8 cm and retained Undo/Redo. [Wall-plane drag](../js/interaction/wall_plane_drag.js) |
| **C6 · Outlets snap to themselves and cables can stay behind** | Sixteen 3 cm outlet movements in Split produced a 45 cm hold followed by a 48 cm jump. Moving a linked outlet 120 cm could leave the cable endpoint behind while still showing it connected. In another fixture, moving a conduit toward a doorway sent it 115 cm backward to an older position. | Exclude the moving outlet from its own snap candidates, propagate endpoint ownership, and retain the last valid conduit placement. Check live geometry, connection status and Undo. Start in the [MEP module](../js/mep.js). |
| **C7 · Survey point wins a furniture drag** | With Survey off and Furniture active, a survey point behind a selected cabinet captured the drag. The point moved over 208 cm and the cabinet stayed still. With Survey on, a separate test showed a line still visible after hiding Structure. | Respect active pick rank and effective visibility in both 3D hit testing and painting. Verify a visible, intentionally editable survey point can still move. [3D planner](../js/planner_3d.js) |
| **C8 · A survey line disappears near the camera** | A visible 352 px segment vanished when a third point behind the camera was appended to the same polyline. Its midpoint changed from the survey line color to transparent. | Clip segments individually against the camera frustum. The trial restored the fully visible span and drew the crossing span up to the viewport edge. A wholly behind-camera line remained invisible. [3D overlay path projection](../js/planner_3d.js) |
| **C9 · Design Checks flags physically separated objects** | The actual Validate tab reported one warning and one error for a plant sitting on a table and a transom 25 cm above a door. The opening-placement command accepted the transom and rejected the same opening at overlapping height. | Use vertical spans with plan footprints, preserve valid support contact and still flag real intersections. Verify both the validator output and the visible tab. [Design validator](../js/validator.js), [opening placement](../js/commands/opening_place.js), [workspace UI](../js/workspace.js) |
| **C10 · Footprint and support disagree** | The support search could accept a plant in empty space outside the usable outline of a round tabletop; off-table or hidden-host cases could jump 75 cm. | Add an edge-of-circle fixture with one point just inside and one just outside. Check support, elevation and saved host after placement, drag and host visibility changes. [Stacking](../js/stack.js), [furniture outlines](../js/item_outline.js) |

**Minimal C9 fixture.** Use a straight wall at least 400 cm long and 280 cm high. Add a 90 cm door at station 300 spanning heights 0–200, and an 80 cm transom at the same station spanning 225–260. Place a 110 × 60 × 75 table at (175,225) with ID 90. Place a 30 × 30 × 65 plant at the same center with `on: 90` and `elev: 75`. Open **Project workspace → Validate**. Preserve the positive control by lowering the proposed transom to sill 90, height 75. The placement command should reject that overlap.

## Repair sequence and acceptance record

| Order | Work package | Evidence required before closing |
| --- | --- | --- |
| 1 | Shared history, recovery, and room operation boundaries (D1–D4) | Two-client before/after exports, revisions, reconnect and persisted data. Include simultaneous independent edits. |
| 2 | Normal drag, hover, drop and inspector work (R1–R6) | Reproduce in a small room and the built-in apartment. Compare actual render and rebuild counts, complete motion/guide traces, and input-to-next-frame distributions. Include cold, warm, collapsed and visible preview cases. |
| 3 | Picking, locks, numerical placement and structural geometry (G1–G10, C1–C7) | Native mouse, touch and keyboard controls as appropriate. Verify visible label → opened field → physical geometry → saved/reopened result. Run independent controls on straight walls, unlocked objects and legal placements. |
| 4 | Large documents and secondary diagnostics (D5, S1–S10, C8–C10) | Scale scene size, vary near/far/hidden objects, compare work counts and output equivalence. Exercise attachment addition as well as ordinary item movement. |

Useful existing test entry points include [shared structure](../tests/plan_sync_structure.test.mjs), [resynchronization](../tests/plan_sync_resync.test.mjs), [gesture history](../tests/history_gesture_session.test.mjs), [multi-tab recovery](../tests/planner_multitab_recovery.test.mjs), [3D item reuse](../tests/planner_item_reuse.test.mjs), [distance pill hit testing](../tests/distance_pills.test.mjs), [numeric placement](../tests/item_keep_plan.test.mjs), [wall snapping](../tests/item_wall_snap.test.mjs), [stacking](../tests/stacking.test.mjs), [stair floors](../tests/stair_floors.test.mjs), and [survey photo sync](../tests/survey_photo_sync.test.mjs). These are starting points; several failures require a real browser or two connected clients.

**For independent verification.** Run the repair controls first, then replay the original fixtures for the areas you are reviewing. Compare the same visible geometry, saved data, or peer revision alongside each performance result. Record the revision, view, fixture and test command when a result differs.
