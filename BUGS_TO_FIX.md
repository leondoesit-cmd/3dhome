# Bugs to fix (found in passing)

Bugs noticed while working on other things and NOT fixed there. One entry per
bug: where, what is wrong, how to see it, suggested fix. Tick the box when fixed.

## Open

- [x] **The assistant offered moves the app then refused** (2026-12-25) — the
  preview did not check what a piece would stand on, nor whether a new piece had
  room, so "Apply B" ended in `INVALID_ITEM_POSITION`. Preview and apply now use
  the same checks (`js/commands/item_move.js`, `js/interaction/placement_preview.js`)
  and the refusal names the piece in the way. A request of which only part fits is
  marked incomplete also when the model answers with plain JSON. The wall-snap
  test's scene had a window and a coffee table where option B goes.
- [ ] **A track lamp's lens glows less, and unevenly, on the WebGL2 fallback** —
  `tests/planner_indirect_light.browser.mjs` ("WebGL2 keeps the neighbouring wall
  stable") asks for a change over 35 when the glow is switched off and measured 23
  and 33 in two runs (2026-12-25, needs `MF_BROWSER_GPU=1`); WebGPU passes. Not
  known yet whether the picture or the moment of measuring is at fault.
- [ ] **An opposite-hand copy of a multi-colour pattern has one colour** —
  `mirrorPartBodies` (`js/core/opposite_hand_part.js`) mirrors a whole pattern as
  one kernel body and keeps the seed's row only, so copies painted one by one take
  the seed's colour. See it: pattern a body, colour one copy, make the opposite
  hand. Fix: carry each removed row's colour to the matching solid of the result.
- [x] **2D placement outline is not where the click puts the piece** —
  `js/plan2d.js` (the `S.placeType && S.previewPt` branch) draws the library
  piece as an axis-aligned rectangle at `S.previewPt`, which
  `js/interaction/plan_move.js` sets from `snapPoint`; the click
  (`pointer_down.js` → `placeFurnAt`) places at the raw pointer, snapped to
  2 cm, then turns it by `applyAutoFace` and moves it by `flushToWall`. So a
  sofa dropped near a wall previews square and centred on the snap, and lands
  turned and flush. The 3D pane now previews the real pose
  (`js/build3d_pose.js` `placementPose`); the plan could draw
  `footprint({...FURN[type], ...placementPose(type, px, pz)})` the same way.
- [x] **Pick slop is only refreshed on pointerdown** — `js/interaction.js`
  `setPickSlop` is called from `pointer_down.js` only, so the hover picks
  (`hitWall` for `S.wallProbe`, `pickErase`) keep the last press's slop: a
  mouse hover after a touch keeps the finger's 1.9× tolerance, and a finger's
  held preview in the 3D pane (moves before the press) uses the mouse's.
  Fix: call `setPickSlop(pickSlopType(e))` at the top of the plan's
  pointermove handler too (`js/interaction/plan_move.js`).
- [x] **Empty wall-palette bar left in the 3D pane** — after leaving the wall
  tool with the 3D view maximised, an empty dark bar stays where the "Wall
  types / Draw from" palette was (top of #view-3d, under the Structure chip).
  Seen in a GPU harness screenshot after `setTool("select")` with
  `S.placeType` set; cause not traced (js/plan_tools_dock.js moves the plan
  panels into the 3D pane; the palette's visibility rule may not follow).
  Not reproduced in a software-GL sweep of tools and views; css/pro_skin.css now
  hides any panel whose palette or hint is away.
- [x] **Hardcoded English in the Pro dialogs** — `js/pro_actions.js` (`openRoof`,
  the stack dialog, `reportDialog` callers). Titles, labels and buttons
  ("Roof from exterior walls", "Type", "Pitch (degrees)", "Overhang (cm)",
  "Generate roof", "Remove roof", "Stack", the roof type option names) never go
  through a translation, so a Hebrew UI shows English. Fix: a bilingual strings
  module in the style of `js/code_check_strings.js` (the i18n files are
  size-frozen), used by those dialogs.
- [x] **Hardcoded English flashes for grouping** — `js/ui/selection_actions.js`
  `groupItems` / `ungroupItems`: `flash("Items grouped")`, `flash("Items ungrouped")`.
  Also neither branch re-renders or refreshes the tree after changing `groupId`.
- [x] **Hardcoded English in the Workspace dialog** — `js/workspace.js`:
  "Add empty", "Duplicate active", "Elevation", `Wall aligned to …` flashes.
- [x] **Roof dialog measures the "cm" fields without the unit setting** —
  `js/pro_actions.js` `openRoof`: overhang is always typed in cm even when the
  plan's length unit is something else (the rest of the inspector goes through
  `writeInspectorLen` / `fmtLen`).
- [x] **Stairwell void id comes from the wrong storey's counter** —
  `js/ui/selection_actions.js` `slabFromStairs`: `stairVoidFields()` takes its
  id from `uid()`, i.e. the ACTIVE (lower) storey's `S.idc`, but the void is
  written into the storey above with `addSlabOpeningToFloor`. That id can
  collide with an id already used on the upper storey (its own counter runs
  independently). Fix: give the void an id from the target scene's `idc` (bump
  it in the stored scene) or a string id that cannot collide.
- [x] **Construction sheet ignores the stairs' catalogue variant** —
  `js/drawing_sheet.js` passes the raw item to `symbolPrims("stairs", …, it)`,
  so a legacy (undesigned) stair with the `lShape` or `curved` variant prints
  as a straight flight (plan2d.js passes `shape: vspec(it).shape`). Designed
  stairs (`configuration.stair`) are unaffected. Fix: pass
  `{ ...it, shape: stairVariantShape(it.variant) }` (js/stair_layout.js).
- [x] **Walk mode treats every stair as one straight ramp over its box** —
  `js/navigation_geometry.js` `stairSupport` interpolates height across the
  item's bounding box from front to back, so an L / U (designed or legacy)
  flight is walked as a straight slope through the landing and the empty
  corner. Fix: read the step blocks from `stairLayout(it)` and take the top of
  the block under the point.
- [x] **Room-naming prompts follow you to another storey** — "Enclosed space
  detected" prompts queued while walls close on one storey keep popping up
  after switching to another storey, where the room they name does not exist.
  Seen after copying a storey's walls and switching floors. Fix: drop the
  pending prompt queue in the floor switch path (js/floors.js `switchFloor`
  already cancels draft gestures there; js/ui_tree.js owns the queue).
- [x] **Command bar keeps the old language after a language switch** — after
  switching Hebrew → English the plan command bar's mode button still reads
  "› פקודה" until reload (the AI / Cmd labels are written once when the bar
  is built). Fix: re-label `.ps-modes` buttons in an `onLangChange` hook
  (js/pro_shell.js / js/pro_ribbon.js — find the builder by "ps-modes").
- [x] **Light-bulb fallback says "Your first plan" on a finished plan** —
  `js/coach_topics.js` `bulbTopic` falls back to `first_plan` whenever no
  topic applies, so pressing the bulb on a furnished ground floor explains how
  to draw a first room. Fix: a general "What next" topic for plans that
  already have rooms (add a door/window, furnish, open 3D, add a floor).
- [x] **Flat pattern refuses a sheet with holes or cutouts** — `sheetPlate` in
  `js/cad_sheet_hinge.js` returns null for a plate with holes or cuts, so
  `flatPattern` (`js/cad_sheet_metal.js`), its SVG and the flat DXF cannot be
  made. Fix: carry holes and through-cuts on the base face into the pattern as
  inner loops (refuse only the ones that cross a bend zone).
- [x] **3D: the axis gizmo covers the last button of the tool column** in a
  short, narrow window (seen at 808 x 606): the column at the right edge and
  the gizmo below it overlap. Fix: end the column above the gizmo, or move the
  gizmo aside when the view is lower than both need.
- [x] **CAD welcome samples opened as an empty view** — they ship with
  `parts: []` and nothing made the visible body. `js/core/sample_bodies.js`
  now writes it from the feature history when a sample opens.
- [x] **A selected row in a narrow feature tree hid its own name** behind the
  room kept for its buttons; with a mouse they now show on hover or focus only.
- [x] **English-only texts in the CAD editor**: reference arrows, "New part in
  context" and the model status line now have Hebrew too.
- [x] **A rebuild or save broke body patterns** — each copy got the kernel's
  result for the whole pattern (drawn, counted and saved once per copy), linear
  copies were put back on top of the original, copies ignored a changed depth,
  and a merged pattern lost its fused copies. Copies now follow the original
  (`js/core/layout_copies.js`) and publish their own solid
  (`publishExactBodies`). Files saved by an affected version repair themselves
  on the next rebuild, since shapes are laid out again from the original.
- [x] **Hinge plates drilled into runner screws** — in plain wardrobes too, not
  only under a slope. `drillPlan` (`js/cabinet/hardware.js` `hingeShift`) moves
  cup and plate together to the nearest free height.
- [x] **The drawn hinge could sit up to 6 cm from its drilling** after such a
  move. The layout itself now takes the clear height (`settleHinges`).
- [x] **Every ribbon tool was its own Tab stop** — a ribbon row is now one stop
  and the arrow keys, Home and End move inside it (`js/ribbon_keys.js`).
- [x] **Sample and guide names cut on the CAD start screen** — they wrap.
- [x] **10 px text in the project report** ignored the layout's text floor.
- [x] **The project guide was one long list** — stages, the chosen room and the
  rooms wanted stay in sight; the other sections are folded under "More", which
  opens by itself when one of them is open.
- [x] **`THREE.NodeBuilder: Uniform "null" not implemented`** — `clone()` copies
  `userData` through JSON, so the selection copy in the inspector preview gave the
  room light a plain `{x,y,z,w}` instead of a vector, and the next shader build
  found no type. The input now keeps a vector of its own (`createPlaceInput`).
- [x] **The first inspector preview took many seconds** — the selected piece is
  compiled and shown first; the room around it follows when its shaders are ready.
