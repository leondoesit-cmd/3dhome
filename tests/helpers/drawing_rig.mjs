/* The drawing controller with the editor reduced to what the sheet asks of it:
   a model, an undo history of the drawing document, and the one form dialog.
   Shared by the drawing annotation, table and DXF tests. */
import { createDrawingController } from "../../js/modeler_drawing.js";
import { createSheetDoc, ensureSheetDoc } from "../../js/cad_sheet.js";
import { tessellateParts } from "../../js/core/part_tessellate.js";
import { topologyForFeature } from "../../js/core/topology.js";

export const ring = (cu, cv, radius, sides = 48) => Array.from({ length: sides }, (_, i) =>
  ({ u: cu + radius * Math.cos(i / sides * 2 * Math.PI), v: cv + radius * Math.sin(i / sides * 2 * Math.PI) }));

/* A 100 x 60 x 10 mm plate (model units are centimetres): three 10 mm holes
   and one 20 mm hole. */
export const HOLES = [{ u: 2, v: 2, r: .5 }, { u: 8, v: 2, r: .5 }, { u: 2, v: 4.5, r: .5 }, { u: 6, v: 3, r: 1 }];
export const plate = (width = 10) => ({ id: "plate", kind: "ext", axis: "z", from: 0, to: 1,
  pts: [{ u: 0, v: 0 }, { u: width, v: 0 }, { u: width, v: 6 }, { u: 0, v: 6 }],
  holes: HOLES.map((hole) => ring(hole.u, hole.v, hole.r)) });

const partTopology = (part) => topologyForFeature({ id: "feature:part:" + part.id, type: "extrude" },
  { axis: part.axis, from: part.from, to: part.to, points: part.pts });

export function drawingRig({ parts = [plate()], sheet = {} } = {}) {
  const document = { name: "Plate", parts, drawing: createSheetDoc({ views: ["front"], scale: [1, 1], units: "mm", ...sheet }) };
  const steps = [], messages = [];
  let token = 1;
  const rig = {
    document, messages,
    reply: null,                        // (title, fields) => values, set by a test
    get doc() { return document.drawing; },
    steps: () => steps.map((step) => step.label),
  };
  const host = {
    canvas: () => ({}), width: () => 900, height: () => 600, meta: () => ({}),
    doc: () => ensureSheetDoc(document),
    model: () => document,
    bodies: () => tessellateParts(document.parts),
    topology: () => document.parts.flatMap(partTopology),
    bodiesToken: () => token,
    pushUndo: (label) => steps.push({ label, snap: JSON.stringify(document.drawing) }),
    beginUndo: (label) => { rig.pending = { label, snap: JSON.stringify(document.drawing) }; },
    commitUndo: (label) => { if (rig.pending) steps.push({ label: label || rig.pending.label, snap: rig.pending.snap }); rig.pending = null; },
    cancelUndo: () => { rig.pending = null; },
    markDirty: () => {}, refresh: () => {}, editTitleBlock: () => {},
    flash: (message) => messages.push(message),
    t: (key) => key, prompt: async () => null,
    promptFields: async (title, fields) => {
      const defaults = Object.fromEntries(fields.map((field) => [field.key, field.value]));
      const values = rig.reply ? rig.reply(title, fields, defaults) : defaults;
      return values && { ...defaults, ...values };
    },
  };
  const controller = createDrawingController(host);
  rig.controller = controller;
  rig.undo = () => {
    const step = steps.pop();
    if (!step) return null;
    document.drawing = JSON.parse(step.snap);
    controller.invalidate();
    return step.label;
  };
  rig.rebuild = (next) => { document.parts = next; token += 1; controller.invalidate(); };
  rig.view = () => controller.scene().views[0];
  /** A pointer click at a paper position (mm). */
  rig.clickSheet = async (point) => {
    const { zoom, ox, oy } = controller.state;
    controller.pointerDown({ button: 0 }, point.x * zoom + ox, point.y * zoom + oy);
    await new Promise((resolve) => setImmediate(resolve));       // forms resolve in a later turn
  };
  /** A pointer click at a model-view position of the first view. */
  rig.click = (u, v) => rig.clickSheet(rig.view().toSheet({ u, v }));
  controller.fit();
  return rig;
}
