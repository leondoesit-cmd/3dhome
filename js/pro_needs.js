// Shared catalogue prerequisites. Keep the names independent of the current
// language so command discovery can use the same rules as the ribbon.
import { floorAbove } from "./floors.js";
import { layoutSetId } from "./group_frame.js";
import { variantList } from "./furniture.js";
import { floorRouteRequired, variantsRequired } from "./pro_dialog_strings.js";
import { floorRouteCount } from "./mep.js";

export const toolNeeds = new Map();

function need(name, bindings, fits, en, he) {
  const rule = { name, fits, en, he };
  for (const bind of bindings.split(" ")) toolNeeds.set(bind, rule);
}

const selected = kind => s => s.sel?.kind === kind && !!s.sel.ref;
const several = (kind, min) => s => s.sel?.kind === kind && s.sel.refs?.length >= min;
const wall = selected("wall");
const opening = selected("opening");
const furniture = s => selected("item")(s) || several("items", 1)(s);

need("selected wall",
  "act:conAngle act:conOffset act:conParallel act:conPerpendicular act:conCollinear act:conEqualLength act:conHorizontal act:conVertical act:lockWallDim act:squareWall act:exportWallTakeoff reveal:#w_elev pro:wallDemolish",
  wall, "Select a wall first", "בחרו תחילה קיר");
need("wall end", "act:conDist act:conPointWall pro:refdim",
  s => wall(s) && ["a", "b"].includes(s.wallEditEnd), "Select one end of a wall", "בחרו קצה של קיר");
need("two selected walls", "act:wmFillet act:wmChamfer",
  s => several("walls", 2)(s) && s.sel.refs.length === 2, "Select two adjoining walls", "בחרו שני קירות שנפגשים בפינה");
need("three selected walls", "act:wmEqualSpacing", several("walls", 3),
  "Select at least three walls", "בחרו לפחות שלושה קירות");
need("selected dimension", "act:conFlip act:conRepin", selected("con"),
  "Select a dimension first", "בחרו תחילה מידה");
need("selected corner", "act:ndPin", s => (s.sel?.kind === "node" && s.sel.ref != null) || several("nodes", 1)(s),
  "Select a wall corner first", "בחרו תחילה פינת קיר");
need("two corners", "act:ndSymmetric", s => several("nodes", 2)(s) && s.sel.refs.length === 2,
  "Select two wall corners", "בחרו שתי פינות קיר");
need("segment preview", "act:openseg", s => wall(s) && !!s.segPreview,
  "Select a wall and preview a segment", "בחרו קיר והציגו תצוגה מקדימה של המקטע");
need("hinged door", "run:flipSwing", s => opening(s) && s.sel.ref.type === "door" && !s.sel.ref.isSliding && !s.sel.ref.isPocket,
  "Select a hinged door first", "בחרו תחילה דלת ציר");
need("opening", "act:matchFloor act:makeSeamless", opening,
  "Select an opening first", "בחרו תחילה פתח");
need("stairs", "act:slabFromStairs", s => s.sel?.kind === "item" && s.sel.ref?.type === "stairs",
  "Select stairs first", "בחרו תחילה גרם מדרגות");
need("selected marker", "act:mkPlace act:mkDup", selected("marker"),
  "Select a marker first", "בחרו תחילה סמן");
need("selected room", "click:#r_floor_pick", selected("room"),
  "Select a room first", "בחרו תחילה חדר");
need("selected item", "act:faceAuto pro:stack", selected("item"),
  "Select a furniture item first", "בחרו תחילה פריט ריהוט");
need("variants", "reveal:#i_variant_box", s => selected("item")(s) && variantList(s.sel.ref.type), ...variantsRequired);
need("selection", "act:deleteSel", s => !!s.sel,
  "Select an object first", "בחרו תחילה פריט בתוכנית");
need("selected furniture", "act:rotSel90 act:dupSel", furniture,
  "Select furniture first", "בחרו תחילה פריט ריהוט");
need("several selected items", "act:alLeft act:alTop act:groupItems pro:bulkEdit", several("items", 2),
  "Select at least two items", "בחרו לפחות שני פריטים");
need("three selected items", "act:alDistX", several("items", 3),
  "Select at least three items", "בחרו לפחות שלושה פריטים");
need("group", "act:ungroupItems", s => several("items", 1)(s) && s.sel.refs.some(it => it.groupId || layoutSetId(it)),
  "Select a group first", "בחרו תחילה קבוצת פריטים");
need("floor route", "mep:floor-routes", s => floorRouteCount(s.mep), ...floorRouteRequired);
need("wall", "tool:door tool:window tool:passage tool:walloffset tool:wallbreak tool:wallbite tool:wallreverse tool:wallpaint",
  s => s.walls?.length, "Draw a wall first", "שרטטו תחילה קיר");
need("two walls", "tool:walljoin", s => s.walls?.length >= 2,
  "Draw two walls first", "שרטטו תחילה שני קירות");
need("address", "act:siteLocate", (s, doc) => ["city", "street", "search"].some(key => doc?.getElementById("site_" + key)?.value?.trim()),
  "Enter a city or street first", "הזינו תחילה עיר או רחוב");
need("location", "act:siteFootprint", s => s.site?.lat != null,
  "Choose a location first", "בחרו תחילה מיקום");
need("footprint", "act:siteImport", s => s.site?.footprint?.polygonLL?.length >= 3,
  "Fetch the building footprint first", "טענו תחילה את קווי המתאר של המבנה");

export function toolNeedMessage(bind, state, lang, doc) {
  const rule = toolNeeds.get(bind);
  if (rule && !rule.fits(state, doc)) return rule[lang];
  if (bind === "act:slabFromStairs" && !floorAbove(state.workspace))
    return lang === "he" ? "הוסיפו תחילה קומה מעל המדרגות" : "Add a floor above the stairs first";
  if (bind === "act:makeSeamless" && state.sel.ref.overlapL == null && !state.sel.ref.paired)
    return lang === "he" ? "בחרו פתח בין קירות חופפים" : "Select an opening between overlapping walls";
  return "";
}
