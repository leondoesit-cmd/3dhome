/* The project cost estimate: construction quantities priced at the project's
   rates, plus catalogue furniture and infrastructure converted from shekels.
   Each line is rounded to whole money and the totals add the rounded lines. */
import { wallSchedule, csvCell } from "../wall_schedule.js";
import { roomQuantities } from "./finishes.js";
import { FLOOR_FAMILIES } from "./settings.js";
import { markEstimate, quantText as q } from "../quant_strings.js";

function wallAreas(scene) {
  if (!scene.walls.length) return { new: 0, demolition: 0 };
  const copy = JSON.parse(JSON.stringify({ nodes: scene.nodes, walls: scene.walls, wallTypes: scene.wallTypes || [], openings: scene.openings || [] },
    (key, value) => typeof value === "string" && value.startsWith("data:") ? undefined : value));
  const out = { new: 0, demolition: 0 };
  for (const row of wallSchedule(copy).rows) if (row.phase in out) out[row.phase] += row.netAreaM2;
  return out;
}

/* storeys: [{ scene, rooms }] (rooms from roomFacts). priceOf(item) is the
   catalogue price in shekels (0 = unpriced); labelOf(item) its name. */
export function estimateProject({ storeys, settings, priceOf, labelOf, infra = [] }) {
  const { rates, fx } = settings;
  const sum = { wallNew: 0, wallDemolish: 0, paintLitres: 0, paintArea: 0, wallTile: 0, skirting: 0, cornice: 0, cladding: 0, dropCeiling: 0, ceilingFinish: 0, slats: 0, beams: 0, led: 0, doors: 0, windows: 0, floor: {} };
  let unresolved = 0;
  const estimatedFloors = new Set();
  let paintEstimated = false;
  const furniture = new Map();
  for (const { scene, rooms, outside = [] } of storeys) {
    const walls = wallAreas(scene);
    sum.wallNew += walls.new; sum.wallDemolish += walls.demolition;
    for (const room of rooms) {
      const qty = roomQuantities(room, settings);
      if (qty.estimated) estimatedFloors.add(qty.family);
      paintEstimated ||= qty.paintEstimated;
      if (qty.floorWithWaste == null) unresolved++;
      else sum.floor[qty.family] = (sum.floor[qty.family] || 0) + qty.floorWithWaste;
      sum.paintLitres += qty.paintLitres; sum.paintArea += qty.paintArea;
      sum.wallTile += qty.wallTileWithWaste; sum.skirting += qty.skirtingM;
      sum.cornice += qty.corniceM; sum.cladding += qty.claddingWithWaste;
      sum.dropCeiling += qty.dropCeiling; sum.ceilingFinish += qty.ceilingFinish; sum.slats += qty.slats;
      sum.beams += qty.beamsM; sum.led += qty.ledM;
    }
    const waste = 1 + settings.waste.wallTile / 100;
    for (const zone of outside) { // on a face no room looks at, such as the facade
      if (zone.trade === "tile") sum.wallTile += zone.m2 * waste;
      else if (zone.trade === "cladding") sum.cladding += zone.m2 * waste;
      else { sum.paintArea += zone.m2; sum.paintLitres += zone.m2 * settings.coats / settings.coverage; }
    }
    const newWalls = new Set(scene.walls.filter((w) => (w.phase || "new") === "new").map((w) => w.id));
    for (const o of scene.openings || []) {
      if (!newWalls.has(o.wall)) continue;
      if (o.type === "window") sum.windows += (Number(o.width) || 0) * (Number(o.height) || 0) / 10000;
      else if (o.type === "door") sum.doors++;
    }
    for (const item of scene.items || []) {
      const price = priceOf(item);
      if (!price) continue;
      const label = labelOf(item), key = label + "@" + price;
      const row = furniture.get(key) || furniture.set(key, { label, price, qty: 0 }).get(key);
      row.qty++;
    }
  }
  const lines = [];
  const add = (category, label, quantity, unit, rate, { exact, estimated } = {}) => {
    if (!(quantity > 0)) return;
    lines.push({ category, label: markEstimate(label, estimated), ...(estimated ? { estimated } : {}),
      qty: Math.round(quantity * 100) / 100, unit, rate: Math.round(rate * 100) / 100,
      cost: Math.round(exact ?? quantity * rate) });
  };
  add("walls", q("line_wallNew"), sum.wallNew, "m2", rates.wallNew);
  add("walls", q("line_wallDemolish"), sum.wallDemolish, "m2", rates.wallDemolish);
  for (const family of Object.keys(FLOOR_FAMILIES))
    add("floor", q("line_floor_" + family), sum.floor[family], "m2", rates["floor_" + family], { estimated: estimatedFloors.has(family) });
  add("paint", q("line_paint"), sum.paintLitres, "L", rates.paintLitre, { estimated: paintEstimated });
  add("paint", q("line_paintLabour"), sum.paintArea, "m2", rates.paintLabour, { estimated: paintEstimated });
  add("wallTile", q("line_wallTile"), sum.wallTile, "m2", rates.wallTile);
  add("wallTile", q("line_cladding"), sum.cladding, "m2", rates.cladding);
  add("skirting", q("line_skirting"), sum.skirting, "m", rates.skirting);
  add("skirting", q("line_cornice"), sum.cornice, "m", rates.cornice);
  add("ceiling", q("line_dropCeiling"), sum.dropCeiling, "m2", rates.dropCeiling);
  add("ceiling", q("line_ceilingFinish"), sum.ceilingFinish, "m2", rates.ceilingFinish);
  add("ceiling", q("line_slats"), sum.slats, "m2", rates.slats);
  add("ceiling", q("line_beams"), sum.beams, "m", rates.beams);
  add("ceiling", q("line_led"), sum.led, "m", rates.led);
  add("openings", q("line_door"), sum.doors, "pc", rates.door);
  add("openings", q("line_window"), sum.windows, "m2", rates.window);
  for (const row of furniture.values()) add("furniture", row.label, row.qty, "pc", row.price * fx);
  for (const row of infra) add("infra", row.label, row.qty, row.unit, row.rate * fx, { exact: row.cost * fx });
  const totals = {};
  for (const line of lines) totals[line.category] = (totals[line.category] || 0) + line.cost;
  return { lines, totals, ...(unresolved ? { unresolved } : {}), total: lines.reduce((s, line) => s + line.cost, 0), currency: settings.currency };
}

export function estimateCSV(estimate) {
  const money = " (" + estimate.currency + ")";
  const rows = [[q("colCategory"), q("colItem"), q("colQty"), q("colUnit"), q("colRate") + money, q("colTotal") + money]];
  for (const line of estimate.lines) rows.push([q("cat_" + line.category), line.label, markEstimate(line.qty, line.estimated), q("unit_" + line.unit), line.rate, line.cost]);
  rows.push(["", q("total"), "", "", "", estimate.total]);
  if (estimate.unresolved) rows.push([q("unresolvedArea")]);
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
