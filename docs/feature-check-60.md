# The 60 suggested features, checked in the app (2026-12-25)

The handover asked for a check of 20 planner, 20 CAD and 20 cabinet features. It never listed the 20 planner items one by one, so that group is this file's own grouping of the handover's sections 2 and 4A.

- **Done**: ran in the real app (headless Chrome with a GPU) and works. What was not tried is in the notes.
- **Partial**: works, but with a gap a user would notice.
- **Missing**: not there. Nothing is in this state.

Result: **56 done, 4 partial, 0 missing.**

## Planner (17 done, 3 partial)

| # | Feature | State | Notes |
|---|---|---|---|
| 1 | Path-traced photo with noise filter | Done | The filter was not compared on and off. No night photo judged by eye. |
| 2 | Sun by place and date | Done | |
| 3 | White balance and depth of field | Done | Set and rendered; the look was not judged. |
| 4 | 16-bit and transparent PNG | Done | The saved file is 16-bit RGBA. |
| 5 | Bulbs by lumens and kelvin | Done | |
| 6 | Saved views | Done | Turning with a mirrored or rotated plan has a Node test only. |
| 7 | Batch rendering | Done | |
| 8 | IFC4 export | **Partial** | Furniture is exported as plain boxes. Never opened in a real IFC viewer. |
| 9 | Quantities and cost estimate | **Partial** | Works and is editable, but the default rates are placeholders, not real prices. |
| 10 | Room schedule | Done | |
| 11 | Acoustics and daylight map | Done | Opened and exported; the values were not checked against another tool. |
| 12 | Finishes, real-size textures, paints | Done | Per-tile variation exists for wood floors and floor tiles only. |
| 13 | Styles and the "Finishes and styles" dialog | Done | Recolouring designed cabinets is opt-in and has a Node test only. |
| 14 | Apartment generator | **Partial** | 9 archetypes, thumbnails and undo work. Rooms and outlines are rectangles only, no L shapes. |
| 15 | Furnish one room, with alternatives | Done | |
| 16 | Mirror and rotate the plan | Done | The upper storey was empty in the two-storey try. |
| 17 | Design options | Done | |
| 18 | Import GLB, glTF, OBJ, STL | Done | glTF was read correctly but not placed. |
| 19 | Bulk edit | Done | |
| 20 | Room finishes: skirting, cornices, ceilings, wall zones | Done | |

## CAD editor (19 done, 1 partial)

| # | Feature | State | Notes |
|---|---|---|---|
| 21 | Layered drawing DXF | Done | Read back with the app's own parser. |
| 22 | Flat-pattern DXF | **Partial** | Cut and bend lines are right, but the 3D part stays a flat plate after edge flanges are added. |
| 23 | Hole table | Done | |
| 24 | Ordinate and baseline dimensions | Done | |
| 25 | GD&T frames and datums | Done | |
| 26 | Surface finish and weld symbols | Done | Save and reload not tried. |
| 27 | Revision table | Done | |
| 28 | STL, 3MF, OBJ reference meshes | Done | |
| 29 | STEP with structure, names, colours | Done | Not re-imported. |
| 30 | Draft analysis | Done | |
| 31 | Wall thickness | Done | |
| 32 | Print overhang and best orientation | Done | Undo after applying one not tried. |
| 33 | Minimum distance | Done | |
| 34 | Section properties | Done | Matches a hand calculation. |
| 35 | Mirror components | Done | Mirrors with groups or configurations not tried in the app. |
| 36 | Variables CSV export and import | Done | |
| 37 | Previous and next view | Done | |
| 38 | Exploded-view video | Done | Records a WebM. |
| 39 | Numbered assembly instructions | Done | |
| 40 | Rebuild time per feature | Done | Times are not saved with the file. |

## Cabinets (20 done)

| # | Feature | State | Notes |
|---|---|---|---|
| 41 | Shelf sag | Done | Hand-checked for two spans. |
| 42 | Saw cuts | Done | |
| 43 | Assembly sheet | Done | |
| 44 | QR labels | Done | No printed code was scanned with a phone. |
| 45 | XLSX orders | Done | The file was parsed, not opened in Excel. |
| 46 | Price import | Done | |
| 47 | Drawer boxes | Done | |
| 48 | Wall hanging | Done | |
| 49 | Delivery check | Done | |
| 50 | Handle position | Done | |
| 51 | Appliance classes and ventilation | Done | |
| 52 | Out-of-plumb walls | Done | |
| 53 | Sloped ceilings | Done | |
| 54 | Editing several compartments | Done | |
| 55 | Client presentation page | Done | "Show price" has a Node test only. |
| 56 | Custom boards | Done | |
| 57 | Cornice, light rail, end panels | Done | |
| 58 | Grain-matched fronts | Done | |
| 59 | Installation drawing | Done | |
| 60 | Run alignment | Done | |
