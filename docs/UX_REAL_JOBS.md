# Real jobs run by hand, 2026-12-25

Run in the real app at 1440×900 (test browser), before and during the interface
redesign. Use it as the "before" record and as the work list for the new shell.

## Finished end to end
| Job | Result |
|---|---|
| Rebuild a flat from inner sizes | Rooms share walls; 420×350 inside gives 14.7 m² |
| Kitchen run to cut list and quote | 3 clicks with a door in the wall (a dead-end dialog plus 6 clicks before) |
| Plate 120×60×8 to a four-view drawing | Works; sizes typed after the drag |
| Plate 120×60×15 with two holes to a drawing, from the new task rail only (2026-12-26) | Works; no circle sketch needed |
| Classic wardrobe to checks, cut plan and quote, from the new task rail only (2026-12-26) | Works; 7 sheets, 71% yield |
| Layout check of the demo flat | 14 warnings before the fixes, 3 at the last check in the app |
| Phone: from nothing to a furnished room, one suggested step at a time (2026-12-26) | Works; 11 taps, no typing |
| Electrical, water and drainage for the demo flat (2026-12-26) | 3 clicks; leaves "27 services share the same space" and a design warning |
| Scaled plan sheet, found by typing "scale" (2026-12-26) | 1:50 sheet with title block; the print dialog itself was not checked |
| Renovation: mark a wall for demolition, before and after, plan sheet (2026-12-26) | Works; kitchen and living room join, sheet titled "Proposed" |
| Client presentation from Share, Hebrew and English (2026-12-26) | Works; a 3-page PDF with 3D picture, plan, rooms and optional rough cost |
| Wardrobe under a 35° sloped ceiling to cut plan and price (2026-12-26) | Works; doors and boards cut to the slope, 10 sheets |
| Contractor's PDF plan to a checked plan (2026-12-26) | The sheet stays underneath for checking open ends. The vector reader now picks up the hatched bathroom walls and reads the living-room wall at 20 cm. Check short returns, openings and stretches where the hatching stops. |
| STEP part in, STL out (2026-12-26) | Works |
| Measure a room on site by phone, Hebrew: size, use, door and window by their distance to the corner, sill, furniture, 3D (2026-12-26) | Works in six steps; the first 3D view shows the whole home |
| Carpenter's order for a wardrobe: materials, cut plan, quote, supplier orders (2026-12-26) | Works; hardware now reaches the supplier orders |
| Table of five parts with sizes tied to variables, assembly, parts list, drawing (2026-12-26) | Works; the top follows a changed width |
| Bookcase: one board drawn, four copies 350 mm apart, drawing with parts list (2026-12-26) | Works; the list gives name, size and count, the sheet opens at once |
| Sketch to solid by touch on a tablet, 832×1112 (2026-12-26) | Works in 6 touches; the selection row no longer covers the tasks |

## Opened only, not finished
Shopping list, clearances, code check.

## Not run
Printing on paper.

## Fixed on `ui/studio`
- Rooms share walls; walls drawn from a face stand where they were drawn.
- Room requirements and outlines use the clear size.
- Kitchen run finds wall, side, length and doors; 3D shows what is quoted.
- Layout check stops flagging seated chairs, curtains and flush cabinets.
- Model editor: a size typed after drawing goes to the shape; edge labels in the document's unit.
- A drawing sheet opened early gets its views once there is a part.
- Extrude starts at the sketch's scale and turns to show the depth; Enter accepts it.
- Start page: nothing is cleared before the choice is confirmed, and one undo brings the old plan back.
- One search for tools, parts, pieces in the home and the assistant, with everyday words in both languages.
- Phone: tasks along the foot, half-height sheets, sizes of the selected object, the start page and next steps.
- Services has its own panel; a task picked from the Drawing view returns to the plan.
- Imported PDF plan: the sheet stays under the walls, ends that touch are joined, the rest are checked one at a time.
- A door or window shows and takes its distance to both corners; a phone also takes the sill.
- A typed room size works on shared walls and asks which wall moves.
- Work that was not saved is offered back after an ordinary close, as on a phone.
- Search also finds tools of the other editors and opens them there.
- Hole Wizard: click a flat face for each hole. The sheet opens fully in view.
- Sample homes get Hebrew room names; windows, reports and money read from the right; areas in מ"ר.
- Material library, wall types and the video studio redrawn; the film shows the user's own home.
- Model editor: the feature tree is a plain list in the app's language; the sheet's actions line up.
- Placing help, forms and the survey panel no longer cover the drawing.
- Small rooms keep a readable name; held distances no longer fade it out.
- The action bar of a selection covers no room name or number; the overall size clears a door that opens out.
- STEP into an empty part can be undone; into a part with work it was already an ordinary, undoable merge.
- Extrude frames the result once when it is tiny or cut off, never after the user framed the view.
- Automatic dimensions add the thickness and one callout per group of equal holes; through-all holes say so instead of a cutter length.
- Purchase order, Quote and cut-list exports start on the open cabinet, with a switch to the whole plan.
- Shared plans: docking to a locked, textured wall works when no finish changes, and is refused before the edit otherwise.

## Still in the way
Planner
- The assistant previews “make the kitchen 30 cm wider” and “תרחיב את המטבח ב-30 סמ”. The card shows which wall moves and how neighbouring rooms change before confirmation. When sizes the user kept stand in the way, the card lists each old and new value and one button updates them and resizes the room.
- A blocked sliding door shows a red "!": select it and press the offered fix (glass panels that pass inside the frame).
