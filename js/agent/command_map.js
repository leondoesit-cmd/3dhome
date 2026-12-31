/* Every command of the app as a decision record: when to choose it, what it
   needs, what it changes, how risky it is, who runs it and what to do when it
   fails. A model reads the records (commandMap), asks for the best fits to a
   sentence (chooseCommand), or takes them as a schema (decisionSchema) and as
   labelled examples (decisionExamples). Data and arithmetic only: no app state,
   no DOM; the caller passes the state it wants judged. */
import enUI from "../i18n/en_ui2.js";
import { PRO_HE, proTools } from "../pro_catalog.js";
import { toolPlace } from "../studio_tasks.js";
import { canEditPlan } from "../state.js";
import { PLANNER_COMMAND_PARAMETERS, plannerCommandManifest } from "../commands/index.js";
import { requestResize } from "./request_resize.js";

/* What choosing a command can do, from harmless to final. `confirm`: the user
   answers before it happens. */
export const EFFECTS = Object.freeze({
  read: { risk: 0, confirm: false, about: "only reads" },
  view: { risk: 0, confirm: false, about: "changes what is shown, never the project" },
  panel: { risk: 0, confirm: false, about: "opens a panel or dialog" },
  mode: { risk: 1, confirm: false, about: "starts a tool; the user draws with it" },
  export: { risk: 1, confirm: false, about: "saves or prints a file on this device" },
  edit: { risk: 2, confirm: true, about: "changes the project; one Undo takes it back" },
  import: { risk: 2, confirm: true, about: "brings a file into the project" },
  remove: { risk: 3, confirm: true, about: "deletes or replaces work" },
  share: { risk: 3, confirm: true, about: "reaches other people or services" },
});

const NEEDS = {
  editable: { ask: "The project is open for viewing only. Can you open it for editing?", ok: (s) => s.editable },
  wall: { ask: "There is no wall yet. Shall I draw one first?", ok: (s) => s.counts.walls > 0 },
  item: { ask: "There is no furniture yet. What should I place first?", ok: (s) => s.counts.items > 0 },
  room: { ask: "There is no closed room yet. Shall I create one first?", ok: (s) => s.counts.rooms == null || s.counts.rooms > 0 },
  "selected item": { ask: "Which piece do you mean? Select it on the plan.", ok: (s) => /^items?$/.test(s.selection?.kind || "") },
  "several selected items": { ask: "Select two or more pieces first.", ok: (s) => s.selection?.kind === "items" && (s.selection.ids || []).length > 1 },
  "selected wall": { ask: "Which wall do you mean? Select it on the plan.", ok: (s) => /^walls?$/.test(s.selection?.kind || "") },
  selection: { ask: "What should this apply to? Select it on the plan.", ok: (s) => !!s.selection },
  "model editor": { ask: "This works in the model editor. Shall I say how to open it?", ok: (s) => s.editor === "model" },
  "cabinet designer": { ask: "This works in the cabinet designer. Shall I say how to open it?", ok: (s) => s.editor === "cab" },
};

/* Where a required value comes from, so a model looks it up and does not guess. */
const SOURCES = {
  roomKey: { tool: "query_objects", args: { kind: "rooms" }, ask: "Which room?" },
  wallId: { tool: "query_objects", args: { kind: "walls" }, ask: "Which wall?" },
  itemId: { tool: "query_objects", args: { kind: "items" }, ask: "Which piece?" },
  sourceIds: { tool: "query_objects", args: { kind: "items" }, ask: "Which pieces should be copied?" },
  productId: { tool: "search_products", ask: "Which product?" },
  type: { tool: "search_catalog", ask: "What kind of piece?" },
  "opening.place/type": { choices: ["door", "window", "passage"], ask: "A door, a window or a passage?" },
  preset: { choices: ["bedroom", "bathroom", "kitchen", "living", "corridor"], ask: "Which kind of room?" },
  s: { from: "the length of the wall in query_objects; its middle when the user names no place", ask: "Where along the wall?" },
  x: { from: "spatial in get_project_summary, in cm", ask: "Where should it stand?" },
  z: { from: "spatial in get_project_summary, in cm", ask: "Where should it stand?" },
  from: { from: "the user, or the corners in get_project_summary, in cm", ask: "Where does it start?" },
  to: { from: "the user, or the corners in get_project_summary, in cm", ask: "Where does it end?" },
};

/* What to do about each refusal: fix the parameters, choose another command,
   ask the user, or stop. */
const FAILURES = {
  fix: {
    PREVIEW_INVALIDATED: "Read the plan again and prepare a fresh preview.",
    ROOM_NOT_FOUND: "Read the rooms and use an existing room ID.", INVALID_ROOM_SIDE: "Use left or right for width, top or bottom for depth.",
    INVALID_ROOM_SIZE: "Supply a positive clear size or one signed change per axis.", RESIZE_UNCHANGED: "The room already has this size.",
    RESIZE_COLLAPSED: "Try a smaller change.", RESIZE_BLOCKED: "Check the room boundary and choose another side.",
    RESIZE_AMBIGUOUS: "Choose a measurable span with a straight wall at one end.",
    RESIZE_ITEM_BLOCKED: "Identify the piece that cannot follow the wall.", RESIZE_ITEM_OUTSIDE: "Identify the piece that would leave the room.",
    RESIZE_ITEM_IN_WALL: "Identify the piece in the wall's path.", RESIZE_ITEM_IN_DOORWAY: "Identify the piece that would stand in the doorway.", RESIZE_ITEM_OVERLAP: "Identify the pieces that would overlap.",
    INVALID_ITEM_POSITION: "Use a free spot inside a room: read the room bounds first.", ITEM_TYPE_NOT_FOUND: "Take the type from search_catalog.", PRODUCT_NOT_FOUND: "Find the product with search_products first.", ITEM_NOT_REPLACEABLE: "A designed cabinet or a staircase is changed in its own editor: choose another piece.", INVALID_ITEM_TYPE: "Take the type from search_catalog.",
    INVALID_ITEM_DIMENSIONS: "Leave the size out to use the catalogue size.", INVALID_ITEM_SOURCE: "Take the ids from query_objects.", ITEM_SOURCE_NOT_FOUND: "The piece is gone: read the items again.",
    HOST_WALL_NOT_FOUND: "Read the walls again and use an id from there.", INVALID_HOST_WALL: "Choose a full wall, not a divider or a railing.", INVALID_OPENING_TYPE: "Use door, window or passage.", INVALID_OPENING_VALUE: "Sizes are in cm and above zero.",
    OPENING_OUT_OF_BOUNDS: "Move it away from the end of the wall, or make it narrower.", OPENING_OVERLAP: "Move it along the wall, clear of the other opening.", INVALID_ROOM_BOUNDS: "Give two opposite corners in cm.", ROOM_TOO_SMALL: enUI.rect_small.replace("{limit}", "20 cm"),
    INVALID_WALL_POINT: "Points are {x, z} in cm.", ZERO_LENGTH_WALL: "The two ends must differ.", INVALID_WALL_VALUE: "Sizes are in cm and above zero.", UNKNOWN_PRESET: "Use a room preset id.", INVALID_ROOM_ORIGIN: "Give the room centre in cm.",
    ROOM_WALL_CROSSED: enUI.rect_crossed, ROOM_GAP_TOO_SMALL: enUI.rect_gap,
    ROOM_WALL_OVERLAP: enUI.rect_overlap, ROOM_FACE_MISMATCH: enUI.rect_faces + " " + enUI.rect_retry,
    OPENING_BLOCKED: enUI.rect_join_opening + " " + enUI.rect_retry,
    ROOM_OVERLAPS: "Choose a clear place beside the plan.", ROOM_SIZE_CHANGED: "Check the inside size after alignment with the shared wall.", ROOM_EXISTS: "Walls already stand on all four sides: use that room.", PLACEMENT_GEOMETRY_CHANGED: "The plan changed meanwhile: read it again and prepare a new preview.", ACTIVE_FLOOR_CHANGED: "Another floor is open now: read it again and prepare a new preview." },
  ask: { RESIZE_PINNED: "A corner is pinned. Which other side should move?", RESIZE_HELD: "Identify the kept size and walls. For an offer, tell the user every kept size that would change, including old and new values. Ask permission before using its side and holdUpdates.",
    RESIZE_REQUIRED: "The change would break a required size. What size should I try?", OPENING_BLOCKED: "The opening would be blocked. Which other wall should move?",
    AMBIGUOUS_TARGET: "Which wall do you mean?", AMBIGUOUS_ITEM_TARGET: "Which piece do you mean?", ITEM_LOCKED: "The piece is locked. Unlock it?", HOST_WALL_LOCKED: "The wall is locked. Unlock it?",
    SPLIT_RELATION: "This would split a wall whose size follows a relation. Release that relation or choose another location?",
    ROOM_RECT_HELD: enUI.rect_held,
    ROOM_LOCKED: "The room or a wall it would change is locked. Unlock it or choose another location?",
    locked: "The destination layer or category is locked. Unlock it?" },
  stop: { PERMISSION_DENIED: "This project is open for viewing only.", PLACEMENT_SERVICE_UNAVAILABLE: "The planner is not ready: wait a moment and try again.", ITEM_CREATE_FAILED: "Report it and stop.", ITEM_DUPLICATE_FAILED: "Report it and stop.",
    ROOM_WALL_FAILED: "Report it and stop.", ROOM_STAMP_FAILED: "Report it and stop.", WALL_MATERIALIZATION_FAILED: "Report it and stop." },
};
export function failureStep(code) {
  for (const next of ["fix", "ask", "stop"]) if (FAILURES[next][code]) return { code, next, say: FAILURES[next][code] };
  return { code, next: "stop", say: "Report the refusal to the user and stop." };
}

/* The commands an agent prepares itself. verbs + things say when to choose. */
const PLACE = "add place put insert set הוסף הוסיפי הניח שים מקם", DRAW = "draw build create make צייר בנה צור";
const COMMANDS = {
  "wall.draw": { title: ["Draw a wall", "ציור קיר"], effect: "edit", needs: ["editable"], verbs: DRAW + " add הוסף", things: "wall partition קיר מחיצה", not: "for a whole room use room.create", examples: ["draw a wall 4 m long", "צייר קיר באורך 3 מטר"] },
  "room.resize": { title: ["Resize a room", "שינוי גודל חדר"], effect: "edit", needs: ["editable", "room"], verbs: "resize widen shrink lengthen enlarge wider longer תרחיב תקטין תגדיל תאריך", things: "room kitchen bedroom bathroom living corridor חדר מטבח שינה סלון אמבטיה מסדרון", not: "for a new room use room.create", examples: ["make the kitchen 30 cm wider", "תרחיב את המטבח ב-30 סמ"] },
  "room.create": { title: ["Create a room of given corners", "יצירת חדר לפי פינות"], effect: "edit", needs: ["editable"], verbs: DRAW + " add הוסף", things: "room rectangle חדר מלבן", not: "for a ready-made bedroom or bathroom use room.stamp", examples: ["create a room 4 by 3 m", "צור חדר של 4 על 3"] },
  "room.stamp": { title: ["Place a ready-made room", "הנחת חדר מוכן"], effect: "edit", needs: ["editable"], verbs: PLACE + " " + DRAW, things: "bedroom bathroom kitchen corridor living preset ready-made מוכן שינה רחצה מטבח מסדרון סלון", not: "for free sizes by corners use room.create", user: true, examples: ["add a bedroom", "הוסף חדר רחצה מוכן"] },
  "opening.place": { title: ["Place a door, window or passage", "הנחת דלת, חלון או מעבר"], effect: "edit", needs: ["editable", "wall"], verbs: PLACE + " cut open פתח", things: "door window passage opening doorway דלת חלון מעבר פתח", not: "to change an opening that exists, the user selects it and edits it in the inspector", examples: ["put a window in the north wall", "הוסף דלת לקיר"] },
  "item.place": { title: ["Place furniture", "הנחת רהיט"], effect: "edit", needs: ["editable"], verbs: PLACE, things: "furniture piece item רהיט פריט", catalog: true, not: "to move a piece that is already there use item.move or item.snap", examples: ["add a sofa to the living room", "שים מיטה בחדר השינה"] },
  "item.duplicate": { title: ["Copy furniture", "שכפול רהיט"], effect: "edit", needs: ["editable", "item"], verbs: "copy duplicate clone repeat שכפל העתק", things: "furniture piece item chair selected רהיט פריט", catalog: true, not: "for a new kind of piece use item.place", examples: ["duplicate the chair", "שכפל את הכיסא"] },
  "item.move": { title: ["Move furniture by a distance or to a point", "הזזת רהיט במרחק או לנקודה"], effect: "edit", needs: ["editable", "item"], verbs: "move shift slide push drag rotate turn הזז העבר סובב", things: "furniture piece item cm left right רהיט פריט שמאלה ימינה", catalog: true, not: "to put it against a wall or beside a piece use item.snap", examples: ["move the table 30 cm left", "הזז את השולחן 30 ס״מ"] },
  "item.replace": { title: ["Replace a piece with a real product", "החלפת רהיט במוצר אמיתי"], effect: "edit", needs: ["editable", "item"], verbs: "replace swap exchange substitute החלף החליפי להחליף", things: "product catalogue catalog real buy piece item furniture מוצר קטלוג אמיתי רהיט פריט", catalog: true, not: "to add one more piece use item.place", examples: ["replace the sofa with a real product", "החלף את הספה במוצר מהקטלוג"] },
  "item.snap": { title: ["Set furniture against a wall, beside a piece, or facing a side", "הצמדת רהיט לקיר, ליד רהיט או בכיוון"], effect: "edit", needs: ["editable", "item"], verbs: "snap align attach push face stand move put הצמד יישר קרב הפנה", things: "against beside next wall facing room flush ליד קיר צמוד מול פונה", catalog: true, not: "for a distance in cm use item.move", tool: "preview_item_snap",
    params: { required: ["itemId"], properties: { itemId: "existing item id", wall: "left | right | top | bottom", beside: "{ itemId, side: left | right | above | below }", face: "keep | into-room | both | west | east | north | south" } }, examples: ["put the sofa against the wall", "הצמד את הארון לקיר"] },
};

const words = (s) => new Set(String(s).split(/\s+/).filter(Boolean));
/* Catalogue bindings by what they do. Anything not named here counts as an edit,
   so a new tool is never taken for a harmless one. */
const BINDS = [
  ["remove", words("act:deleteSel tool:erase act:newPlan act:load act:importjson act:clearCache mcmd:updatemirror mcmd:removecomponentpattern cab:act:blank cab:tool:erase")],
  ["share", words("act:friends act:workspace reveal:#smartHomePanel cab:act:shop pro:cabSend nestgo:#nzPo cab:act:client")],
  ["import", words("pro:modelImport act:uploadFloorTex act:uploadWallTex act:siteFootprint act:siteImport act:roomScan act:importBlueprintTrace act:importBlueprint pro:dxfImport pro:pdfPlanImport mcmd:variablesimport mcmd:bundlein mcmd:stepin mcmd:meshin mcmd:refmeshes")],
  ["export", words("act:save act:exportCost act:exportWallTakeoff act:exportWallSchedule pro:dxf pro:ifc pro:planSvg pro:schedules pro:sheetPrint pro:sheetSvg act:exportjson act:exportgltf act:png2d act:png3d mcmd:variablesexport mcmd:drawingdxf mcmd:flatdxf mcmd:exportglb mcmd:bundle mcmd:stepout mcmd:igesout mcmd:stlout mcmd:3mfout mcmd:amfout mcmd:explodevideo mclick:#mdSave cab:act:save cab:act:png cab:act:install nestgo:#nzQuoteDoc nestgo:#nzCsv nestgo:#nzDxf nestgo:#nzDrill nestgo:#nzPng nestgo:#nzManufacturingJson")],
  ["view", words("tool:select act:dollhouse act:viewDollhouse act:viewPlan act:view3d act:viewSplit act:frame act:walk pro:partCodes act:togglePlanStyle act:toggleToolNames act:drawing3d act:physics mcmd:select mcmd:prevview mcmd:nextview mclick:#mdModeSplit mcmd:section mcmd:isolate mcmd:explode mcmd:finishpreview cab:mode:2d cab:mode:3d cab:mode:split cab:level:composition cab:level:technical cab:level:advanced mep:layer:wall mep:layer:ceiling mep:layer:floor mep:floor-routes mep:angle-snap mcmd:motion")],
  ["read", words("act:prodSize act:similarProducts pro:areaSummary pro:projectReport pro:daylightMap pro:clearances pro:layoutCheck pro:codeCheck pro:history mcmd:measure mcmd:mass mcmd:distance mcmd:sectionprops mcmd:draftcheck mcmd:thickness mcmd:overhang meng:check mclick:#mdDiagJump mcmd:rebuildreport mcmd:interference mcmd:insertioncheck mcmd:fitcheck mcmd:tolerancestack mcmd:cutterreach mcmd:stocksize mcmd:layeranalysis mcmd:messages mcmd:standards mcmd:bom cab:tab:checks cab:tab:bom")],
  ["panel", words("act:openFinishes act:openTextureGallery act:wallTypeEditor act:photo act:edit3d act:agent run:cameraViews run:plannerTutorial pro:designOptions pro:planTransform pro:catalogs pro:shoppingList pro:bulkEdit act:autoGenerate act:cutPlan cab:act:nest mclick:#mdLib mcmd:equations mcmd:customprops mcmd:printsetup mcmd:fffslice mcmd:config pro:section pro:proDrawing pro:symbols click:#surveyBtn click:#videoStudioBtn click:#r_floor_pick lib:lighting mep:fixtures act:siteLocate act:sitePick mcmd:components mcmd:assemblyinstructions")],
];
const PREFIX = { tool: "mode", left: "panel", reveal: "panel", nest: "panel", "cab:tab": "panel", "cab:go": "panel", "cab:tool": "mode", "mep:sys": "mode" };
export function bindEffect(bind) {
  for (const [effect, set] of BINDS) if (set.has(bind)) return effect;
  const parts = bind.split(":");
  return PREFIX[parts[0] + ":" + parts[1]] || PREFIX[parts[0]] || "edit";
}
const BIND_NEEDS = [
  ["selected item", words("act:dupSel pro:stack act:faceAuto act:rotSel90 act:rotR act:makeSeamless reveal:#i_variant_box")],
  ["several selected items", words("act:alLeft act:alTop act:alDistX act:groupItems pro:bulkEdit")],
  ["selected wall", words("act:lockWallDim act:squareWall act:wmFillet act:wmChamfer act:wmEqualSpacing reveal:#w_elev tool:walloffset tool:wallreverse run:flipSwing")],
  ["selection", words("act:deleteSel act:ungroupItems act:lockStruct")],
  ["wall", words("tool:door tool:window tool:passage act:openseg tool:walljoin tool:wallbreak tool:wallbite tool:wallpaint pro:section")],
  ["room", words("run:furnishRoom run:autoArrange pro:skirting pro:cornice pro:ceilingDesign pro:wallZones act:matchFloor pro:daylightMap run:addcorr")],
];
function bindNeeds(tool, effect) {
  const needs = tool.editor === "model" ? ["model editor"] : tool.editor === "cab" ? ["cabinet designer"] : [];
  if (["edit", "remove", "import", "mode"].includes(effect)) needs.unshift("editable");
  if (tool.editor === "plan") for (const [need, set] of BIND_NEEDS) if (set.has(tool.bind)) needs.push(need);
  return needs;
}
/* catalogue tools that do by hand what a model command does by itself */
const SAME_AS = { "tool:wall": "wall.draw", "tool:rect": "room.create", "tool:roomstamp": "room.stamp", "reveal:#plan-room-palette": "room.stamp", "tool:door": "opening.place", "tool:window": "opening.place", "tool:passage": "opening.place", "left:library": "item.place", "act:dupSel": "item.duplicate", "act:similarProducts": "item.replace", "act:faceAuto": "item.snap" };

let map = null;
export function commandMap() {
  if (map) return map;
  const manifest = Object.fromEntries(plannerCommandManifest().map((c) => [c.id, c])), out = [];
  for (const [id, c] of Object.entries(COMMANDS)) {
    const params = c.params || PLANNER_COMMAND_PARAMETERS[id], tool = c.tool || "preview_model_command";
    out.push({
      id, title: { en: c.title[0], he: c.title[1] }, editor: "plan",
      runBy: c.user ? "user" : "agent", run: c.user ? { how: toolPlace("plan", { bind: "tool:roomstamp", label: "Room stamp" }) + " › Room stamp" } : { tool, args: c.tool ? {} : { commandId: id } },
      when: { verbs: [...words(c.verbs)], things: [...words(c.things)], catalog: !!c.catalog, notFor: c.not, examples: c.examples },
      needs: c.needs, effect: c.effect, ...EFFECTS[c.effect], reversible: true,
      params: params.properties, required: params.required.map((name) => ({ name, ...(SOURCES[id + "/" + name] || SOURCES[name] || { ask: "What is the " + name + "?" }) })),
      failures: (manifest[id === "item.snap" ? "item.move" : id].failureCodes || []).map(failureStep),
    });
  }
  const seen = new Map();
  for (const tool of proTools()) {
    const id = tool.editor + "/" + tool.bind, path = [toolPlace(tool.editor, tool), tool.label].filter(Boolean).join(" › ");
    if (seen.has(id)) { seen.get(id).run.also = [...(seen.get(id).run.also || []), path]; continue; }
    const effect = bindEffect(tool.bind);
    const record = {
      id, title: { en: tool.label, he: PRO_HE[tool.label] || tool.label }, editor: tool.editor,
      runBy: "user", run: { how: path, ...(tool.key ? { key: tool.key } : {}) },
      when: { verbs: [], things: [tool.group, tool.tab, PRO_HE[tool.group] || "", PRO_HE[tool.tab] || "", ...(tool.aliases || [])].filter(Boolean) },
      needs: bindNeeds(tool, effect), effect, ...EFFECTS[effect], reversible: ["edit", "import"].includes(effect) ? true : effect === "remove" ? tool.bind === "act:deleteSel" || tool.bind === "tool:erase" : null,
      ...(tool.editor === "plan" && SAME_AS[tool.bind] ? { agentCommand: SAME_AS[tool.bind] } : {}),
    };
    seen.set(id, record);
    out.push(record);
  }
  map = Object.freeze(out);
  return map;
}

/* ---- choosing ---- */
const STOP = words("a an the to of in on at for with and or my me i please can you want would like this that it is into from by some new cm m take show את של על עם אני רוצה לי בבקשה זה הזה הזאת אל או גם");
const SAME = Object.fromEntries([["couch", "sofa"], ["shift", "move"], ["remove", "delete"], ["erase", "delete"], ["paint", "colour"], ["color", "colour"], ["picture", "photo"], ["image", "photo"], ["render", "photo"], ["measure", "dimension"], ["price", "cost"], ["cupboard", "cabinet"], ["mirror", "mirror"], ["flip", "mirror"], ["מחק", "מחיקה"], ["תמונה", "צילום"], ["מחיר", "עלות"]]);
export function tokens(sentence) {
  const out = [];
  for (let w of String(sentence || "").toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u)) {
    if (!w || STOP.has(w) || /^\d+$/.test(w)) continue;
    if (/^[a-z]+$/.test(w)) w = w.length > 4 ? w.replace(/(ies)$/, "y").replace(/([^aeious])s$/, "$1").replace(/([a-z]{3})ing$/, "$1") : w;
    out.push(SAME[w] || w);
  }
  return out;
}
/* Hebrew glues "the, to, in, and, from" to the word: הקיר, לקיר, בקיר */
const forms = (w) => (/^[א-ת]/.test(w) && w.length > 3 ? [w, w.slice(1), ...(w.length > 4 ? [w.slice(2)] : [])] : [w]);
const near = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) < 3);

let index = null;
function searchIndex() {
  if (index) return index;
  const rows = commandMap().map((r) => ({
    record: r,
    label: tokens(r.title.en + " " + r.title.he), verbs: tokens(r.when.verbs.join(" ")), things: tokens(r.when.things.join(" ")),
  }));
  const df = new Map();
  rows.forEach((row) => new Set([...row.label, ...row.verbs, ...row.things]).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
  index = { rows, weight: (w) => { let n = 0; for (const f of forms(w)) n = Math.max(n, df.get(f) || 0); return Math.log(1 + rows.length / (1 + n)); } };
  return index;
}

function stateOf(state = {}) {
  const c = state.counts || {};
  return { editable: canEditPlan(state.workspace ? state : { ...state, workspace: { role: state.role } }), editor: state.editor || (state.domain === "planner" ? "plan" : state.domain) || "plan", selection: state.selection || null,
    counts: { walls: c.walls ?? Infinity, items: c.items ?? Infinity, rooms: c.rooms } };
}
export function unmetNeeds(record, state) {
  const s = stateOf(state);
  return record.needs.filter((need) => !NEEDS[need].ok(s)).map((need) => ({ need, ask: NEEDS[need].ask }));
}

/** The commands that fit a sentence, best first, and what to do next.
 *  o = { state (get_project_summary), pieces: furniture names, params: what is known, limit }
 *  decision: "act"     run candidates[0] with its tool
 *            "guide"   only the user can run it: say where it is
 *            "ask"     put `question` to the user (options: the close candidates)
 *            "blocked" its needs are not met: `question` says what is missing
 *            "unclear" nothing fits */
export function chooseCommand(request, o = {}) {
  const { rows, weight } = searchIndex(), asked = tokens(request), editor = stateOf(o.state).editor;
  if (!asked.length) return { decision: "unclear", question: "What would you like to do?", candidates: [] };
  const pieces = tokens((o.pieces || []).join(" ")), total = asked.reduce((sum, w) => sum + weight(w), 0);
  const isPiece = asked.map((w) => forms(w).some((f) => pieces.includes(f)));
  const resize = editor === "plan" && requestResize(request, o.rooms);
  const scored = rows.map(({ record, label, verbs, things }) => {
    if (resize && record.id === "room.resize") return { record, score: 1.5 };
    let got = 0, verb = false, thing = false;
    asked.forEach((w, i) => {
      const hit = (list) => forms(w).some((f) => list.some((x) => near(f, x)));
      const inLabel = hit(label), inVerbs = hit(verbs), inThings = hit(things) || (record.when.catalog && isPiece[i]);
      verb ||= inVerbs; thing ||= inThings || (inLabel && !inVerbs);
      got += weight(w) * (inLabel ? 1 : inThings ? 0.85 : inVerbs ? 0.8 : 0);
    });
    let score = got / total;
    if (record.runBy === "agent" || record.when.verbs.length) score = verb && thing ? score + 0.35 : score * 0.45;
    else score *= 0.6 + 0.4 * Math.min(1, asked.length / Math.max(1, label.length)); // all of a long name beats a part of it
    // "a sofa to the living room": the piece is the object, the room only says where
    if (record.id.startsWith("room.") && isPiece.includes(true)) score *= 0.6;
    if (record.editor !== editor) score *= 0.8;
    return { record, score };
  }).filter((x) => x.score > 0.2).sort((a, b) => b.score - a.score);
  if (!scored.length) return { decision: "unclear", question: "I did not find a command for that. What should change in the plan?", candidates: [] };
  const top = scored[0], limit = Math.max(1, Math.min(20, o.limit || 5));
  const candidates = scored.slice(0, limit).map(({ record, score }) => brief(record, score, o));
  const best = candidates[0], confidence = Math.min(1, top.score);
  const rivals = scored.filter((x) => x !== top && x.score > top.score * 0.93 && x.record.agentCommand !== top.record.id && x.record.id !== top.record.agentCommand && x.record.title.en !== top.record.title.en);
  const base = { confidence: Math.round(confidence * 100) / 100, candidates };
  if (confidence < 0.3) return { decision: "unclear", question: "I did not find a clear command for that. What should change in the plan?", ...base };
  if (best.blockedBy.length) return { decision: "blocked", question: best.blockedBy[0].ask, ...base };
  if (rivals.length && confidence < 0.95) return { decision: "ask", question: "Which of these do you mean?", options: [best.title.en, ...rivals.slice(0, 3).map((x) => x.record.title.en)], ...base };
  if (confidence < 0.4) return { decision: "ask", question: "Do you mean “" + best.title.en + "”?", options: candidates.slice(0, 3).map((c) => c.title.en), ...base };
  return { decision: best.runBy === "agent" ? "act" : "guide", ...base };
}
function brief(record, score, o) {
  const known = o.params || {};
  return { id: record.id, title: record.title, score: Math.round(score * 100) / 100, runBy: record.runBy, run: record.run, effect: record.effect, risk: record.risk, confirm: record.confirm,
    ...(record.agentCommand ? { agentCommand: record.agentCommand } : {}), blockedBy: o.state ? unmetNeeds(record, o.state) : [],
    missing: (record.required || []).filter((p) => known[p.name] === undefined) };
}

/** The map, filtered and paged. */
export function listCommandMap(o = {}) {
  const wanted = tokens(o.query), limit = Math.max(1, Math.min(200, Number(o.limit) || 40)), offset = Math.max(0, Number(o.offset) || 0);
  const all = commandMap().filter((r) => (!o.id || r.id === o.id) && (!o.editor || r.editor === o.editor) && (!o.effect || r.effect === o.effect) && (!o.runBy || r.runBy === o.runBy) &&
    (!wanted.length || wanted.every((w) => forms(w).some((f) => tokens([r.id, r.title.en, r.title.he, ...r.when.verbs, ...r.when.things].join(" ")).some((x) => near(f, x))))));
  const commands = all.slice(offset, offset + limit).map((r) => (o.state ? { ...r, blockedBy: unmetNeeds(r, o.state) } : r));
  return { ok: true, commands, total: all.length, nextOffset: offset + limit < all.length ? offset + limit : null, effects: EFFECTS };
}

/** What a decision model must answer: one command (or none), how sure it is,
 *  and what is still missing. format: "json" | "mcp" | "openai" | "anthropic". */
export function decisionSchema(format = "json", o = {}) {
  const ids = commandMap().filter((r) => (!o.editor || r.editor === o.editor) && (!o.runBy || r.runBy === o.runBy)).map((r) => r.id);
  const schema = {
    type: "object", required: ["command", "decision", "confidence"], additionalProperties: false,
    properties: {
      command: { type: ["string", "null"], enum: [...ids, null], description: "The command that does what the user asked, or null." },
      decision: { type: "string", enum: ["act", "guide", "ask", "blocked", "unclear"], description: "act: prepare it. guide: only the user can run it. ask: something is missing or two commands fit. blocked: its needs are not met. unclear: nothing fits." },
      confidence: { type: "number", minimum: 0, maximum: 1 },
      params: { type: "object", description: "Known parameters of the command, lengths in cm." },
      missing: { type: "array", items: { type: "string" }, description: "Required parameters still unknown." },
      question: { type: "string", description: "The one short question to ask, for ask and blocked." },
    },
  };
  const name = "decide_command", description = "Choose the ModelForge command for the user's request.";
  if (format === "mcp") return { name, description, inputSchema: schema };
  if (format === "openai") return { type: "function", function: { name, description, parameters: schema } };
  if (format === "anthropic") return { name, description, input_schema: schema };
  return schema;
}

/** Labelled sentences for training or testing a chooser: { text, lang, command, decision, effect }. */
export function decisionExamples() {
  const out = [], add = (r, lang, text, decision) => { if (text) out.push({ text, lang, command: r.id, decision, effect: r.effect, risk: r.risk }); };
  for (const r of commandMap()) {
    const decision = r.runBy === "agent" ? "act" : "guide";
    (r.when.examples || []).forEach((text) => add(r, /[א-ת]/.test(text) ? "he" : "en", text, decision));
    if (!r.when.verbs.length) { add(r, "en", r.title.en, decision); if (r.title.he !== r.title.en) add(r, "he", r.title.he, decision); }
  }
  return out;
}
