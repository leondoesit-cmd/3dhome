/* The report's data from the live project: room facts per storey, the priced
   estimate (catalogue and infrastructure included) and the CSV files. */
import { S } from "../state.js";
import { itemPrice, flabel } from "../furniture.js";
import { productPrice } from "../catalog/placing.js";
import { mepBOM, sysLabel, nodeLabel, runLabel } from "../mep.js";
import { projectStoreys, roomFacts } from "./facts.js";
import { estimateSettings } from "./settings.js";
import { roomQuantities } from "./finishes.js";
import { estimateProject, estimateCSV } from "./estimate.js";
import { roomTitle, finishLabel, wallFinishLabel, storeyLabel } from "./labels.js";
import { csvCell } from "../wall_schedule.js";
import { fmtLen } from "../display_units.js";
import { markEstimate, quantText as q } from "../quant_strings.js";
import { finishText } from "../room_finishes_strings.js";
import { storeyFinishes } from "./room_finishes.js";

export function reportStoreys(scope = "all", state = S) {
  return projectStoreys(state).filter((s) => scope === "all" || s.active)
    .map((storey) => {
      const own = storeyFinishes(state, storey.scene);
      return { ...storey, outside: own.outside, rooms: roomFacts(storey.scene).map((room) => ({ ...room, finishes: own.rooms.get(room.key) })) };
    });
}

/* What each room's skirting, cornice, wall zones and ceiling take, one row a
   product: [storey, room or null, what, quantity, unit]. Net, without waste. */
export function finishRows(storeys) {
  const rows = [];
  for (const storey of storeys) {
    const zones = (room, list = []) => list.forEach((z) => rows.push([storey, room, finishText("z_" + z.kind) + " · " + q(z.trade === "paint" ? "extrasPaint" : z.trade === "tile" ? "cat_wallTile" : "line_cladding"), z.m2, "m2"]));
    for (const room of storey.rooms) {
      const own = room.finishes || {}, c = own.ceiling, add = (what, qty, unit) => { if (qty > 0) rows.push([storey, room, what, qty, unit]); };
      for (const [kind, tag] of [["skirting", "sk_"], ["cornice", "co_"]]) if (own[kind])
        add(finishText(kind) + " · " + finishText(tag + own[kind].profile) + " · " + fmtLen(own[kind].height, { domain: "rooms", suffix: true }), own[kind].m, "m");
      zones(room, own.zones);
      if (!c) continue;
      add(q("line_dropCeiling"), c.drop, "m2");
      add(q("line_ceilingFinish"), c.tex ? c.drop + c.panel : 0, "m2");
      add(q("line_slats"), c.slats, "m2");
      add(q("line_beams"), c.beamsM, "m");
      add(q("line_led"), c.ledM, "m");
    }
    zones(null, storey.outside);
  }
  return rows;
}

function infraRows() {
  const bom = mepBOM();
  return [
    ...bom.devices.map((g) => ({ label: sysLabel(g.sys) + " · " + nodeLabel(g.sys, g.k), qty: g.qty, unit: "pc", rate: g.price, cost: g.cost })),
    ...bom.runs.map((g) => ({ label: sysLabel(g.sys) + " · " + runLabel(g.sys, g.k), qty: g.meters, unit: "m", rate: g.ppm, cost: g.cost })),
  ];
}

export function estimateItemLabel(item) {
  const name = item.product?.name || flabel(item.type);
  if (!item.cab) return name;
  return name + " · " + q(productPrice(item) === null ? "cabinetBuild" : "cabinetShop");
}

export function currentEstimate(scope = "all", storeys = reportStoreys(scope), state = S) {
  return estimateProject({
    storeys, settings: estimateSettings(state),
    priceOf: itemPrice, labelOf: estimateItemLabel,
    infra: storeys.some((s) => s.active) ? infraRows() : [],
  });
}

const csv = (rows) => rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
const two = (n) => n == null ? q("unresolved") : Math.round(n * 100) / 100;

export function roomScheduleCSV(storeys) {
  const rows = [[q("colFloor"), q("schedNo"), q("colRoom"), q("colArea"), q("colPerimeter") + " (m)", q("colHeight") + " (m)", q("colFloorFinish"), q("colWallFinish")]];
  for (const storey of storeys) for (const room of storey.rooms) rows.push([storeyLabel(storey), room.index, roomTitle(room) + (room.reference ? " *" : ""),
    markEstimate(two(room.areaM2), room.estimated), two(room.perimeterCm / 100), two(room.heightCm / 100), finishLabel(room.floor), wallFinishLabel(room.outdoor ? "none" : room.wallFinish)]);
  return csv(rows);
}

export function quantitiesCSV(storeys, settings) {
  const rows = [[q("colFloor"), q("colRoom"), q("colNet"), q("colWithWaste"), q("colTiles"), q("colWallNet"), q("colLitres"), q("colWallTile"), q("colSkirting")]];
  for (const storey of storeys) for (const room of storey.rooms) {
    const n = roomQuantities(room, settings);
    const floor = value => markEstimate(two(value), n.estimated);
    const tiles = n.tiles == null || ["tile", "stone"].includes(n.family) ? floor(n.tiles) : "";
    rows.push([storeyLabel(storey), roomTitle(room), floor(n.floorNet), floor(n.floorWithWaste), tiles,
      two(n.wallNet), markEstimate(two(n.paintLitres), n.paintEstimated), two(n.wallTileWithWaste), two(n.skirtingM)]);
  }
  const extras = finishRows(storeys);
  if (extras.length) rows.push([], [q("colFloor"), q("colRoom"), q("colItem"), q("colQty"), q("colUnit")],
    ...extras.map(([storey, room, what, qty, unit]) => [storeyLabel(storey), room ? roomTitle(room) : finishText("faceOut"), what, two(qty), q("unit_" + unit)]));
  return csv(rows);
}

// The drawing exports load on use, not with the planner.
export async function downloadCSV(name, text) {
  try {
    const { downloadText } = await import("../exports_pro.js");
    downloadText(name, "\ufeff" + text, "text/csv;charset=utf-8");
  } catch (error) {
    console.error(error);
    const [{ flash }, { t }] = await Promise.all([import("../ui.js"), import("../i18n.js")]);
    flash(t("f_exportFail"), "error");
  }
}

export function downloadEstimateCSV(scope = "all") {
  return downloadCSV("estimate.csv", estimateCSV(currentEstimate(scope)));
}
