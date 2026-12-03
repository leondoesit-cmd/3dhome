import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  booleanBrep, disposeBrep, extractBrepTopology, makeBrepExtrusion, makeBrepLoft, makeBrepPrimitive,
} from "../../js/cad_kernel.js";
import { compileKernelFeatureTree } from "../../js/core/kernel_feature_adapter.js";

export const R = 5.55625;
export const H = 3.302;
const WIDTH = 7.874;
const TOP = 4.064;
const FILLET = 1.27;
export const BATTERY = 11.176;
export const THICK = 0.254;
const HALF = WIDTH / 2;
const INNER_R = R - FILLET;


function sketchsquareUV() {
  const urc = { u: HALF - FILLET, v: TOP - FILLET };
  const ulc = { u: -(HALF - FILLET), v: TOP - FILLET };
  const lry = -Math.sqrt(INNER_R * INNER_R - (HALF - FILLET) ** 2);
  const lrc = { u: HALF - FILLET, v: lry };
  const llc = { u: -(HALF - FILLET), v: lry };
  const scale = R / INNER_R;
  const rtc = { u: lrc.u * scale, v: lrc.v * scale };
  const ltc = { u: llc.u * scale, v: llc.v * scale };
  const rtl = { u: HALF, v: lry };
  const ltl = { u: -HALF, v: lry };
  const urSide = { u: HALF, v: urc.v };
  const urTop = { u: urc.u, v: TOP };
  const ulTop = { u: ulc.u, v: TOP };
  const ulSide = { u: -HALF, v: ulc.v };
  const mid = (c, a, b) => {
    const start = Math.atan2(a.v - c.v, a.u - c.u);
    let span = Math.atan2(b.v - c.v, b.u - c.u) - start;
    while (span <= -Math.PI) span += 2 * Math.PI;
    while (span > Math.PI) span -= 2 * Math.PI;
    const angle = start + span / 2, radius = Math.hypot(a.u - c.u, a.v - c.v);
    return { u: c.u + Math.cos(angle) * radius, v: c.v + Math.sin(angle) * radius };
  };
  return [
    { type: "arc", from: ltc, mid: { u: 0, v: -R }, to: rtc, center: { u: 0, v: 0 }, radius: R },
    { type: "arc", from: rtc, mid: mid(lrc, rtc, rtl), to: rtl, center: lrc, radius: FILLET },
    { type: "line", from: rtl, to: urSide },
    { type: "arc", from: urSide, mid: mid(urc, urSide, urTop), to: urTop, center: urc, radius: FILLET },
    { type: "line", from: urTop, to: ulTop },
    { type: "arc", from: ulTop, mid: mid(ulc, ulTop, ulSide), to: ulSide, center: ulc, radius: FILLET },
    { type: "line", from: ulSide, to: ltl },
    { type: "arc", from: ltl, mid: mid(llc, ltl, ltc), to: ltc, center: llc, radius: FILLET },
  ];
}

function atZ(segment, z) {
  const point = (q) => ({ x: q.u, y: q.v, z, u: q.u, v: q.v });
  const out = { ...segment };
  for (const key of ["from", "to", "mid", "center"]) if (segment[key]) out[key] = point(segment[key]);
  return out;
}

function circleArcs(z, radius = R) {
  const point = (u, v) => ({ x: u, y: v, z, u, v });
  return [
    { type: "arc", from: point(0, -radius), mid: point(radius, 0), to: point(0, radius), center: point(0, 0), radius },
    { type: "arc", from: point(0, radius), mid: point(-radius, 0), to: point(0, -radius), center: point(0, 0), radius },
  ];
}

export async function housingBody() {
  const segments = sketchsquareUV();
  const square = segments.map((segment) => atZ(segment, -H));
  const cylinder = await makeBrepPrimitive({ type: "cylinder", r: R, h: H, axis: "z" });
  const loft = await makeBrepLoft({
    sections: [circleArcs(0).map((segment) => segment.from), square.map((segment) => segment.from)],
    sectionSegments: [circleArcs(0), square],
  });
  const battery = await makeBrepExtrusion({
    points: segments.map((segment) => segment.from),
    segments,
    from: 0,
    to: BATTERY,
    draftAngle: 1,
    frame: {
      origin: { x: 0, y: 0, z: -H },
      xAxis: { x: 1, y: 0, z: 0 },
      yAxis: { x: 0, y: 1, z: 0 },
      normal: { x: 0, y: 0, z: -1 },
    },
  });
  const lofted = await booleanBrep("union", cylinder, loft);
  const body = await booleanBrep("union", lofted, battery);
  disposeBrep(cylinder); disposeBrep(loft); disposeBrep(battery); disposeBrep(lofted);
  return body;
}

export function frontCapId(brep) {
  extractBrepTopology(brep, { ownerFeatureId: "housing" });
  const front = brep.topology.find((item) => item.kind === "face" && item.descriptor.surface === "plane"
    && Math.abs((item.descriptor.origin?.z || 0) - H) < 1e-4
    && (item.descriptor.normal?.z || 0) > 0.9);
  assert.ok(front, "front cap at z = 3.302");
  return front.persistentId;
}

export function readHousingRecord(fileName) {
  const record = JSON.parse(readFileSync(new URL("../fixtures/" + fileName, import.meta.url), "utf8"));
  return { record, compiled: compileKernelFeatureTree(record) };
}

export function freshHousingOpening(body) {
  return body.topology.find(item => item.kind === "face" && item.descriptor.surface === "plane"
    && Math.abs(item.descriptor.origin.z) < 1e-6 && item.descriptor.normal.z < -.9);
}
