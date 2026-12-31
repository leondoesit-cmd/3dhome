/* The studio layout's tasks: which job every tool of js/pro_catalog.js belongs
 * to, and which few tools a task shows first (the rest are under More).
 *
 * Data and pure functions only, so tests/studio_tasks.test.mjs can prove that
 * no tool is lost: every catalog entry lands in exactly one task. A tool's own
 * exception (`also`) wins over its group, a group over its tab.
 *
 * Two tasks are not on the rail: "view" and "project" open from the header. */
import { isCabinetItem } from "./build3d_input.js";
import { PRO_CATALOG } from "./pro_catalog.js";

export const MAX_MAIN = 8;

/* id, English, Hebrew, icon, what it takes ("Tab" or "Tab/Group"),
   the main tools in order, single tools taken from elsewhere ("Tab/Group/Tool"). */
function task(id, en, he, icon, takes, main, also) {
  return { id, name: { en, he }, icon, takes, main, also: also || [] };
}
function header(...args) { return { ...task(...args), header: true }; }

export const STUDIO_TASKS = {
  plan: [
    task("draw", "Draw", "ציור", "ph-pencil-line", ["Build", "Site & scan"],
      ["Build/Walls/Wall", "Build/Walls/Rectangle", "Build/Rooms/Room presets", "Build/Openings/Door", "Build/Openings/Window", "Build/Openings/Passage", "Build/Levels/Stairs", "Build/Levels/Add floor"]),
    task("furnish", "Furnish", "ריהוט", "ph-armchair", ["Interior/Place", "Interior/Arrange"],
      ["Build/Rooms/Furnish room", "Interior/Place/Kitchen run", "Interior/Place/Wall to wall", "Interior/Place/Product catalogues", "Interior/Place/Import 3D model"],
      ["Build/Rooms/Furnish room"]),
    task("finish", "Finish", "גמר", "ph-swatches", ["Interior/Finish"],
      ["Interior/Finish/Finishes and styles", "Interior/Finish/Floor texture", "Interior/Finish/Wall texture", "Interior/Finish/Wall finish zones", "Interior/Finish/Skirting", "Interior/Finish/Cornice", "Interior/Finish/Ceiling design", "Interior/Finish/Lights"]),
    task("services", "Services", "מערכות", "ph-plug", ["MEP"],
      ["MEP/Networks/Electrical", "MEP/Networks/Water", "MEP/Networks/Drainage", "MEP/Networks/Air con", "MEP/Networks/Gas", "MEP/Networks/Comms", "MEP/Route/Auto generate", "MEP/Panels/Smart home"]),
    task("measure", "Measure", "מידות", "ph-ruler", ["Annotate/Mark", "Annotate/Drawings", "Constrain"],
      ["Annotate/Mark/Dimension", "Annotate/Mark/Note", "Annotate/Mark/Symbols", "Annotate/Mark/Reference point", "Annotate/Drawings/Section", "Annotate/Drawings/Wall elevation", "Annotate/Drawings/Drawing 3D", "Analyze/Quantities/Area summary"],
      ["Analyze/Quantities/Area summary"]),
    task("check", "Check", "בדיקה", "ph-seal-check", ["Analyze"],
      ["Analyze/Check/Layout check", "Analyze/Check/Clearances", "Analyze/Check/Code check", "Analyze/Check/Warnings", "Analyze/Quantities/Daylight map", "Analyze/Quantities/Cost estimate", "Analyze/Quantities/Project report", "Interior/Place/Shopping list"],
      ["Interior/Place/Shopping list"]),
    task("output", "Output", "הפקה", "ph-export", ["Output/Client", "Output/Export", "View & render/Render"],
      ["Output/Client/Client presentation", "Annotate/Drawings/Print sheet", "Annotate/Drawings/Professional drawing", "View & render/Render/Photo mode", "View & render/Render/Video studio", "Output/Export/PNG 2D", "Output/Export/DXF", "Output/Export/IFC"],
      ["Annotate/Drawings/Print sheet", "Annotate/Drawings/Professional drawing", "Annotate/Drawings/Sheet SVG"]),
    header("view", "View", "תצוגה", "ph-eye", ["View & render/View", "Annotate/Style"],
      ["View & render/View/Dollhouse", "View & render/View/Walk", "View & render/View/Frame", "View & render/View/Saved views", "Annotate/Style/Layers", "Annotate/Style/Plan style", "View & render/Render/Sun & sky", "View & render/View/Part codes"],
      ["View & render/Render/Sun & sky"]),
    header("project", "Project", "פרויקט", "ph-folder", ["Output/File", "Output/Team"],
      ["Output/File/New plan", "Output/File/Open", "Output/File/Save", "Output/File/History", "Output/Team/Workspace", "Output/Team/Friends", "Output/Team/AI helper", "Output/Team/Planning guide"]),
  ],
  model: [
    task("sketch", "Sketch", "סקיצה", "ph-pencil-ruler", ["Sketch"],
      ["Sketch/Draw/New sketch", "Sketch/Draw/Line", "Sketch/Draw/Rectangle", "Sketch/Draw/Circle", "Sketch/Draw/Arc", "Sketch/Modify/Trim", "Sketch/Relations/Smart dimension", "Sketch/Relations/Finish sketch"]),
    task("features", "Features", "תכונות", "ph-cube", ["Features", "Appearance", "Toolbox/Engineering"],
      ["Features/Add/Extrude", "Features/Remove/Extrude cut", "Features/Remove/Hole wizard", "Features/Edit/Fillet", "Features/Edit/Chamfer", "Features/Edit/Shell", "Features/Bodies/Pattern", "Features/Bodies/Mirror"]),
    task("assembly", "Assembly", "הרכבה", "ph-puzzle-piece", ["Assembly", "Toolbox/Standard parts"],
      ["Assembly/Parts/Assembly", "Assembly/Parts/Components", "Assembly/Parts/Mates", "Assembly/Parts/Smart mates", "Assembly/Study/Exploded view", "Assembly/Study/Motion study", "Assembly/Study/Interference", "Assembly/Study/Isolate"]),
    task("reference", "Reference", "ייחוס", "ph-crosshair", ["Reference"],
      ["Reference/Geometry/Plane", "Reference/Geometry/Axis", "Reference/Geometry/Coordinate sys", "Reference/Geometry/Ref point", "Reference/Setup/Variables", "Reference/Setup/Standards", "Reference/Setup/Custom properties", "Reference/Setup/Rebuild"]),
    task("inspect", "Inspect", "בחינה", "ph-magnifying-glass", ["Evaluate"],
      ["Evaluate/Measure/Measure", "Evaluate/Measure/Mass props", "Evaluate/Measure/Section view", "Evaluate/Analyze/Wall thickness", "Evaluate/Analyze/Draft analysis", "Evaluate/Analyze/Minimum distance", "Evaluate/Check/Material check", "Evaluate/Check/Rebuild errors"]),
    task("drawing", "Drawing", "שרטוט", "ph-blueprint", ["Detailing"],
      ["Detailing/Sheet/Drawing", "Detailing/Sheet/Parts list", "Detailing/Sheet/Note", "Detailing/Dimensions and tables/Ordinate dimensions", "Detailing/Dimensions and tables/Hole table", "Detailing/Dimensions and tables/Revision table", "Detailing/Drawing symbols/Feature control frame", "Detailing/DXF export/Drawing DXF"]),
    task("output", "Output", "הפקה", "ph-export", ["Output"],
      ["Output/Exchange/Import STEP", "Output/Exchange/Export STEP", "Output/Exchange/Export STL", "Output/Exchange/Export 3MF", "Output/Use/Export GLB", "Output/Use/Print setup"]),
    header("view", "View", "תצוגה", "ph-eye", ["Evaluate/Display"],
      ["Evaluate/Measure/Fit view", "Evaluate/Measure/Previous view", "Evaluate/Measure/Next view", "Evaluate/Measure/Split", "Evaluate/Display/Perspective", "Evaluate/Display/See-through", "Evaluate/Display/Model edges", "Evaluate/Display/Named views"],
      ["Evaluate/Measure/Fit view", "Evaluate/Measure/Previous view", "Evaluate/Measure/Next view", "Evaluate/Measure/Split"]),
    header("project", "Project", "פרויקט", "ph-folder", ["Help", "Output/Document"],
      ["Output/Document/New part", "Output/Document/New assembly", "Output/Document/Open a file", "Output/Use/Model library", "Output/Document/Rename", "Output/Use/Save to library", "Output/Exchange/Project bundle", "Output/Use/Configurations"],
      ["Output/Use/Model library", "Output/Use/Save to library", "Output/Exchange/Project bundle", "Output/Exchange/Open bundle", "Output/Use/Configurations", "Output/Use/Branch"]),
  ],
  cab: [
    task("layout", "Layout", "מבנה", "ph-layout", ["Design"],
      ["Design/Start/Families", "Design/Start/Presets", "Design/Run/Kitchen run", "Design/Start/Blank carcass", "Design/Interior/Horizontal partition", "Design/Interior/Vertical partition", "Design/Interior/Remove partition", "Design/Run/Worktop"]),
    task("fronts", "Fronts", "חזיתות", "ph-paint-brush", ["Fit out/Finish"],
      ["Design/Edit/Fronts & look", "Design/Edit/Hardware", "Fit out/Finish/Handle position", "Fit out/Finish/Match grain", "Fit out/Finish/Cornice & end panels", "Fit out/Finish/My boards"],
      ["Design/Edit/Fronts & look", "Design/Edit/Hardware"]),
    task("fitout", "Fit-out", "התאמה", "ph-wrench", ["Fit out"],
      ["Fit out/Appliances/Appliance opening", "Fit out/Appliances/Hob cut-out", "Fit out/Site/Align the run", "Fit out/Site/Walls out of plumb", "Fit out/Site/Sloped ceiling", "Design/Edit/Several compartments"],
      ["Design/Edit/Several compartments"]),
    task("check", "Check", "בדיקה", "ph-seal-check", ["Review"],
      ["Review/Check/Checks", "Review/Check/Summary", "Review/Documents/Client page", "Review/Documents/Installation drawing"]),
    task("make", "Make", "ייצור", "ph-scissors", ["Production"],
      ["Production/Make/Cut plan & production", "Production/Quote/Quote", "Production/Export/Cut list CSV", "Production/Export/Drill map", "Production/Export/Part labels", "Production/Quote/Purchase order", "Production/Make/Production pack", "Production/Export/Send to shop"]),
    header("view", "View", "תצוגה", "ph-eye", ["View"],
      ["View/Level/Compose", "View/Level/Technical", "View/Level/Model editor"]),
    header("project", "Project", "פרויקט", "ph-folder", ["Design/My presets"],
      ["Design/My presets/Save preset", "Design/My presets/Load preset", "Design/Edit/History"], ["Design/Edit/History"]),
  ],
};

function catalogRows(editor) {
  const rows = [];
  for (const [tab, groups] of PRO_CATALOG[editor].tabs)
    for (const [group, tools] of groups)
      for (const tool of tools) rows.push({ path: `${tab}/${group}/${tool.label}`, tab, group, tool });
  return rows;
}

/* The task a tool belongs to: its own exception, then its group, then its tab. */
export function taskOf(editor, row) {
  const tasks = STUDIO_TASKS[editor];
  return tasks.find(t => t.also.includes(row.path))
    || tasks.find(t => t.takes.includes(`${row.tab}/${row.group}`))
    || tasks.find(t => t.takes.includes(row.tab)) || null;
}

const built = {};
/* Every task of an editor with its tools: main (in order) and more (by group).
   A group name two tabs share stays apart: it is keyed by tab and group. */
export function studioTasks(editor) {
  if (built[editor]) return built[editor];
  const rows = catalogRows(editor);
  built[editor] = STUDIO_TASKS[editor].map(def => {
    const own = rows.filter(row => taskOf(editor, row) === def);
    const main = def.main.map(path => own.find(row => row.path === path)).filter(Boolean);
    const more = [];
    for (const row of own) {
      if (main.includes(row)) continue;
      const key = `${row.tab}/${row.group}`;
      let group = more.find(g => g.key === key);
      if (!group) more.push(group = { key, tab: row.tab, label: row.group, tools: [] });
      group.tools.push(row.tool);
    }
    return { id: def.id, name: def.name, icon: def.icon, header: !!def.header, main: main.map(row => row.tool), more };
  });
  return built[editor];
}

/* Which task shows a tool, by its binding: the rail marks it when the tool is
   picked anywhere else (search, a shortcut, the AI). */
export function taskForBinding(editor, bind) {
  const hit = studioTasks(editor).find(t => t.main.concat(...t.more.map(g => g.tools)).some(tool => tool.bind === bind));
  return hit ? hit.id : null;
}

/* Where every tool of an editor is: "Task" for a main tool, "Task › Group" for
   the rest. `name` turns a group's label into the UI language; the AI gets the
   English place (js/modeler/ribbon_panels.js). */
export function taskPlaces(editor, lang = "en", name = String) {
  return studioTasks(editor).flatMap(task => {
    const tab = task.name[lang === "he" ? "he" : "en"];
    return [...task.main.map(tool => ({ bind: tool.bind, label: tool.label, tab, group: "" })),
      ...task.more.flatMap(group => group.tools.map(tool => ({ bind: tool.bind, label: tool.label, tab, group: name(group.label) })))];
  });
}

/* One tool's place as text; a tool listed twice is told apart by its label. */
const indexes = {};
export function toolPlace(editor, tool, lang = "en", name = String) {
  const index = indexes[editor + lang] ||= taskPlaces(editor, lang);
  const at = index.find(p => p.bind === tool.bind && p.label === tool.label) || index.find(p => p.bind === tool.bind);
  return at ? (at.group ? at.tab + " › " + name(at.group) : at.tab) : "";
}

/* The bar beside the selected object: at most five actions, then "more" (the
   right-click menu). Each is a catalog tool, so nothing here is new behaviour;
   a short label replaces a name too long for the bar. */
const act = (path, en, he, danger) => ({ path, name: en ? { en, he } : null, danger: !!danger });
const REMOVE = act("Interior/Place/Delete", null, null, true);
// The bar of a wall or an opening covers the rooms beside it, where the next
// click goes: whatever removes it waits in the bar's own menu.
const inMenu = action => ({ ...action, menu: true });
export const SELECTION_ACTIONS = {
  item: [act("Interior/Arrange/Rotate 90°", "Rotate 90°", "סיבוב 90°"), act("Interior/Place/Duplicate"), act("Interior/Place/Variants"), act("Interior/Finish/Finishes and styles", "Finish", "גמר"), REMOVE],
  cabinet: [act("Interior/Place/Design cabinet", "Design cabinet", "עיצוב הארון"), act("Interior/Arrange/Rotate 90°", "Rotate 90°", "סיבוב 90°"), act("Interior/Place/Duplicate"), act("Interior/Finish/Finishes and styles", "Finish", "גמר"), REMOVE],
  items: [act("Interior/Arrange/Rotate 90°", "Rotate 90°", "סיבוב 90°"), act("Interior/Place/Duplicate"), act("Interior/Arrange/Group"), act("Interior/Arrange/Align left"), REMOVE],
  wall: [act("Build/Openings/Door"), act("Build/Openings/Window"), act("Interior/Finish/Wall texture", "Texture", "טקסטורה"), inMenu(act("Build/Renovation/Demolish wall", "Demolish", "הריסה")), inMenu(REMOVE)],
  opening: [act("Build/Openings/Flip swing", "Flip", "היפוך"), inMenu(REMOVE)],
  room: [act("Build/Rooms/Furnish room", "Furnish", "ריהוט"), act("Interior/Finish/Room floor", "Floor", "רצפה"), act("Interior/Finish/Skirting"), act("Interior/Finish/Ceiling design", "Ceiling", "תקרה")],
  marker: [act("Annotate/Mark/Duplicate marker", "Duplicate", "שכפול"), REMOVE],
};
const resolvedActions = new Map();
let selectionRows;
/* A cabinet, wardrobe or bookcase opens in the cabinet designer first. */
export function selectionKind(sel) {
  return sel?.kind === "item" && isCabinetItem(sel.ref) ? "cabinet" : sel?.kind;
}
export function selectionActions(kind) {
  if (!SELECTION_ACTIONS[kind]) return [];
  if (!resolvedActions.has(kind)) {
    const rows = selectionRows ||= catalogRows("plan");
    resolvedActions.set(kind, SELECTION_ACTIONS[kind].map(a => ({
      ...a, tool: rows.find(row => row.path === a.path)?.tool,
    })).filter(a => a.tool));
  }
  return resolvedActions.get(kind);
}

/* The studio looks: one structure, three characters, each in light and dark.
   Soft, Mid and Chrome keep their own colours on whichever look is chosen. */
export const STUDIO_LOOKS = [
  { id: "friendly", name: { en: "Friendly home app", he: "בית ידידותי" }, theme: "light" }, // the default
  { id: "studio", name: { en: "Architect's studio", he: "סטודיו אדריכלים" }, theme: "light" },
  { id: "precision", name: { en: "Precision tool", he: "כלי מדויק" }, theme: "dark" },
];
export function studioLook(id) { return STUDIO_LOOKS.find(look => look.id === id) || STUDIO_LOOKS[0]; }
