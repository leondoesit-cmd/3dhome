/* The drawing controller's annotation tools: one-pass datum dimensions, the
   hole table, control frames, datum features, surface finish, weld symbols and
   the revision table. A tool takes its picks here, asks for its values through
   the editor's own form and commits one undo step; js/cad_sheet/annotations.js
   draws what it stored. */
import { UNIT_FACTORS, sheetFrame } from "../cad_sheet.js";
import { boundsCorner, viewHoles } from "../core/drawing_hole_table.js";
import { cornerPoints, planDatumDimensions } from "../core/drawing_datum_dims.js";
import { addRevision, nextRevision, removeRevision, revisionRows, revisionTable, revisionTableItems, updateRevision } from "../core/drawing_revision_table.js";
import { resolveDimAnchor } from "../cad_sheet/dims.js";
import {
  FINISH_LAYS, FINISH_PROCESSES, GDT_CHARACTERISTICS, GDT_MODIFIERS, WELD_CONTOURS, WELD_TYPES, nextDatumLetter,
  validateControlFrame, validateDatumFeature, validateSurfaceFinish, validateWeldSymbol,
} from "../core/drawing_symbols.js";
import { formatTolerance, leaderWitness } from "../cad_sheet/annotations.js";
import { annotationText as T } from "../drawing_annotation_strings.js";

const KIND_OF = { gdt: "gdt", datumfeature: "datum", surfacefinish: "finish", weldsymbol: "weld" };
const VALIDATE = { gdt: validateControlFrame, datum: validateDatumFeature, finish: validateSurfaceFinish, weld: validateWeldSymbol };
const MOST_DIMENSIONS = 60;
const uid = (prefix) => prefix + Math.random().toString(36).slice(2, 9);
const choices = (values, prefix) => values.map((value) => ({ value, label: T(prefix + value) }));
const today = () => { const d = new Date(), two = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()); };

/* ---- what is under the pointer ------------------------------------------- */

/** The nearest drawn edge or rim of a view, as a leader target: bound to the
 * named edge when topology knows it, a plain view point otherwise. */
export function leaderTargetAt(place, sheetPoint, reach, index) {
  const p = place.toModel(sheetPoint);
  if (!p) return null;
  let best = null;
  const offer = (u, v, extra) => { const distance = Math.hypot(u - p.u, v - p.v) * place.k; if (distance <= reach && (!best || distance < best.distance - 1e-9)) best = { u, v, distance, ...extra }; };
  for (const { a, b } of place.projection?.visible || []) {
    const du = b.u - a.u, dv = b.v - a.v, length = du * du + dv * dv;
    const t = length ? Math.max(0, Math.min(1, ((p.u - a.u) * du + (p.v - a.v) * dv) / length)) : 0;
    offer(a.u + du * t, a.v + dv * t);
  }
  for (const round of place.projection?.circles || []) {
    if (round.kind !== "round" || !round.visible) continue;
    const angle = Math.atan2(p.v - round.v, p.u - round.u);
    offer(round.u + Math.cos(angle) * round.radius, round.v + Math.sin(angle) * round.radius, { round, angle });
  }
  if (!best) return null;
  const on = leaderWitness(best, place.projection), plain = { u: best.u, v: best.v }, basis = place.projection?.basis, slack = Math.max(1e-6, .02 / place.k);
  const unnamed = on ? { ...plain, on } : plain;
  if (!index || !basis) return unnamed;
  for (const [pid, entry] of index) {
    if (entry.kind !== "edge") continue;
    const ref = { pid, kind: "edge" };
    if (best.round) {
      const radius = Number(entry.descriptor?.radius), centre = entry.descriptor?.curve === "circle" && Math.abs(radius - best.round.radius) <= slack && resolveDimAnchor({ ...ref, at: "centre" }, index, basis);
      if (centre && Math.hypot(centre.u - best.round.u, centre.v - best.round.v) <= slack) return { ...plain, ...ref, at: "rim", angle: best.angle };
      continue;
    }
    if (entry.descriptor?.curve === "circle") continue;
    const a = resolveDimAnchor({ ...ref, at: "a" }, index, basis), b = resolveDimAnchor({ ...ref, at: "b" }, index, basis);
    if (!a || !b) continue;
    const du = b.u - a.u, dv = b.v - a.v, length = Math.hypot(du, dv);
    if (length < 1e-7) continue;
    const t = ((best.u - a.u) * du + (best.v - a.v) * dv) / (length * length);
    if (t >= -1e-6 && t <= 1 + 1e-6 && Math.abs((best.u - a.u) * dv - (best.v - a.v) * du) / length <= slack) return { ...plain, ...ref, at: "t", t: Math.max(0, Math.min(1, t)) };
  }
  return unnamed;
}

/* Free paper on each side of a view: up to the frame, or to the first other
   view that stands in the way. */
function roomAround(place, views, frame) {
  const box = place.box, room = { below: frame.y1 - box.y - box.h, above: box.y - frame.y0, left: box.x - frame.x0, right: frame.x1 - box.x - box.w };
  for (const { id, box: b } of views) {
    if (id === place.id) continue;
    if (b.x < box.x + box.w && box.x < b.x + b.w) {
      if (b.y >= box.y + box.h) room.below = Math.min(room.below, b.y - box.y - box.h);
      if (b.y + b.h <= box.y) room.above = Math.min(room.above, box.y - b.y - b.h);
    }
    if (b.y < box.y + box.h && box.y < b.y + b.h) {
      if (b.x >= box.x + box.w) room.right = Math.min(room.right, b.x - box.x - box.w);
      if (b.x + b.w <= box.x) room.left = Math.min(room.left, box.x - b.x - b.w);
    }
  }
  return room;
}

/* ---- forms ----------------------------------------------------------------- */

const selectField = (key, label, value, list) => ({ key, label, type: "select", value: value ?? "", choices: list });
const checkField = (key, label, value) => ({ key, label, type: "boolean", value: !!value });
const textField = (key, label, value) => ({ key, label, type: "text", value: value ?? "" });

const lengthText = (value, doc) => (value ? formatTolerance(value, doc) : "");
function gdtFields(note, doc) {
  const unit = " (" + (doc.units || "mm") + ")", length = (value) => lengthText(value, doc), datum = (i) => note.datums?.[i] || {};
  return [
    selectField("characteristic", T("characteristic"), note.characteristic || "position", Object.keys(GDT_CHARACTERISTICS).map((value) => ({ value, label: T(value) }))),
    textField("tolerance", T("tolerance") + unit, length(note.tolerance)), checkField("diameter", T("diameter"), note.diameter),
    selectField("modifier", T("modifier"), note.modifier, choices(GDT_MODIFIERS, "mod_")), textField("projected", T("projected") + unit, length(note.projected)),
    ...[0, 1, 2].flatMap((i) => [textField("datum" + i, T("datum" + (i + 1)), datum(i).letter), selectField("datumMod" + i, T("datumMod"), datum(i).modifier, choices(GDT_MODIFIERS, "mod_"))]),
    textField("above", T("above"), note.above), textField("below", T("below"), note.below),
  ];
}
const parseLength = (value, doc) => { const text = String(value ?? "").trim().replace(",", "."); return text ? Number(text) / (UNIT_FACTORS[doc.units] || 10) : 0; };
/* The form shows a rounded length. One left as it was shown keeps the stored
   value: reading the rounded text back would change the tolerance. */
const keptLength = (value, stored, doc) => (stored && String(value ?? "") === lengthText(stored, doc) ? stored : parseLength(value, doc));
const gdtValue = (a, doc, note) => ({ characteristic: a.characteristic, tolerance: keptLength(a.tolerance, note.tolerance, doc), diameter: a.diameter, modifier: a.modifier, projected: keptLength(a.projected, note.projected, doc),
  datums: [0, 1, 2].map((i) => ({ letter: a["datum" + i], modifier: a["datumMod" + i] })), above: a.above, below: a.below });

const finishFields = (note) => [
  selectField("process", T("process"), note.process || "machined", choices(FINISH_PROCESSES, "proc_")), textField("roughness", T("roughness"), note.roughness ?? "Ra 1.6"),
  textField("method", T("method"), note.method), textField("allowance", T("allowance"), note.allowance),
  selectField("lay", T("lay"), note.lay, FINISH_LAYS.map((value) => ({ value, label: value ? T("lay_" + value) : T("none") }))), checkField("allAround", T("allSurfaces"), note.allAround),
];

const WELD_KEYS = ["type", "size", "length", "angle", "root", "contour", "finish"];
function weldFields(note) {
  const side = (key, label, value) => {
    const name = (word) => label + " · " + T(word);
    return [selectField(key + "type", label, value?.type ?? (key === "arrow" ? "fillet" : ""), choices(WELD_TYPES, "weld_")), textField(key + "size", name("size"), value?.size), textField(key + "length", name("length"), value?.length),
      textField(key + "angle", name("angle"), value?.angle), textField(key + "root", name("root"), value?.root), selectField(key + "contour", name("contour"), value?.contour, choices(WELD_CONTOURS, "cont_")), textField(key + "finish", name("weldFinish"), value?.finish)];
  };
  /* A new symbol offers a fillet on the arrow side. A stored one shows what it
     has: an empty side must stay empty when the form is applied unchanged. */
  const stored = (value) => (note.id ? value || { type: "" } : value);
  return [...side("arrow", T("arrowSide"), stored(note.arrow)), ...side("other", T("otherSide"), stored(note.other)),
    checkField("allAround", T("weldAround"), note.allAround), checkField("field", T("fieldWeld"), note.field), textField("tail", T("tail"), note.tail)];
}
const weldValue = (a) => ({ ...Object.fromEntries(["arrow", "other"].map((side) => [side, Object.fromEntries(WELD_KEYS.map((key) => [key, a[side + key]]))])), allAround: a.allAround, field: a.field, tail: a.tail });

const FORMS = {
  gdt: { title: "gdt", fields: gdtFields, value: gdtValue },
  datum: { title: "datumfeature", fields: (note, doc) => [textField("letter", T("letter"), note.letter || nextDatumLetter(doc.annotations))], value: (a) => ({ letter: a.letter }) },
  finish: { title: "surfacefinish", fields: finishFields, value: (a) => a },
  weld: { title: "weldsymbol", fields: weldFields, value: weldValue },
};

/* ---- the tools ------------------------------------------------------------- */

export function drawingAnnotationTools(host, state, { scene, snapAt, dimRef, bindAnchor, toScreen, pointNearBox, invalidateLayout }) {
  /* Ask until the rules of the symbol are met: a refused value comes back in
     the same form with the reason said, never as a half-made symbol. */
  async function ask(kind, note) {
    const form = FORMS[kind], doc = host.doc();
    let fields = form.fields(note, doc);
    for (;;) {
      const answer = await host.promptFields?.(T(form.title), fields, T(form.title));
      if (!answer || host.doc() !== doc) return null;
      try { return VALIDATE[kind](form.value(answer, doc, note)); }
      catch (error) {
        host.flash(T(error.code || error.message));
        fields = fields.map((field) => ({ ...field, value: answer[field.key] }));
      }
    }
  }

  function commit(label, change) {
    host.pushUndo(T(label));
    const result = change(host.doc());                     // history capture may have replaced the document
    invalidateLayout();
    host.markDirty();
    host.refresh();
    return result;
  }
  const add = (note) => commit("op_add", (doc) => { (doc.annotations ||= []).push(note); state.selection = { kind: "annotation", id: note.id }; return note; });

  function viewAt(sheetPoint, pad = 6) { return scene().views.find((place) => place.projection && pointNearBox(sheetPoint, place.box, pad)); }
  const indexOf = (place) => (host.canUseTopologyForView?.(place.view) === false || host.viewSourceForeign?.(place.view) ? null : scene().topologyIndex);

  async function datumDimensions(style, snap) {
    const place = snap.place, viewId = snap.viewId, datum = dimRef(place, snap.model);
    const answer = await host.promptFields?.(T(style === "ordinate" ? "ordinatedims" : "baselinedims"), [
      selectField("features", T("features"), "all", choices(["all", "holes", "edges"], "feat_")),
      selectField("direction", T("direction"), "both", choices(["both", "x", "y"], "dir_")),
    ], T("datumHint"));
    if (!answer) return 0;
    const live = scene().views.find((entry) => entry.id === viewId);
    if (!live?.projection) { host.flash(T("changed")); return 0; }
    const rounds = (live.projection.circles || []).filter((round) => round.kind === "round" && round.visible).map((round) => ({ u: round.u, v: round.v, radius: round.radius, kind: "centre" }));
    const points = [...(answer.features === "edges" ? [] : rounds), ...(answer.features === "holes" ? [] : cornerPoints(live.projection.visible))];
    // Leave the room the view's own dimensions already take on each side.
    const used = (type, sign) => Math.max(0, ...(host.doc().dims || []).filter((dim) => dim.viewId === viewId && dim.type === type && dim.offset * sign > 0).map((dim) => dim.offset * sign));
    const taken = { below: used("horizontal", -1), left: used("vertical", -1), above: used("horizontal", 1), right: used("vertical", 1) };
    const clear = Object.fromEntries(Object.entries(taken).map(([side, mm]) => [side, mm && mm + 2]));
    const plans = planDatumDimensions(live, datum, points, { style, direction: answer.direction, room: roomAround(live, scene().views, sheetFrame(host.doc())), clear });
    if (plans.length < (style === "ordinate" ? 2 : 1)) { host.flash(T("noFeatures")); return 0; }
    if (plans.length > MOST_DIMENSIONS) { host.flash(T("tooMany", { n: plans.length })); return 0; }
    const set = uid("o");
    const dims = plans.map(({ axis, point, offset }) => {
      const at = point.kind === "datum" ? datum : point.kind === "centre" ? bindAnchor(live, point) || { u: point.u, v: point.v } : dimRef(live, point);
      return { viewId, refs: [{ ...datum }, { ...at }], offset, ...(style === "ordinate" ? { type: "ordinate", axis, set } : { type: axis === "x" ? "horizontal" : "vertical" }) };
    });
    commit("op_dims", () => { for (const dim of dims) host.placeDim(dim); state.selection = null; });
    host.flash(T("placed", { n: dims.length }));
    return dims.length;
  }

  function placeHoleTable(draft, at) {
    const rows = viewHoles(scene().views.find((place) => place.id === draft.viewId)?.projection);
    if (!rows.length) { host.flash(T("noHoles")); return; }
    add({ id: uid("a"), kind: "holeTable", viewId: draft.viewId, origin: draft.origin, x: at.x, y: at.y });
  }

  async function placeSymbol(kind, draft, at) {
    const value = await ask(kind, {});
    if (!value) { host.refresh(); return null; }
    if (draft.viewId && !host.doc().views.some((view) => view.id === draft.viewId)) { host.flash(T("changed")); return null; }
    return add({ id: uid("a"), kind, ...value, ...(draft.leader
      ? { leader: { viewId: draft.viewId, ...draft.leader }, dx: at.x - draft.target.x, dy: at.y - draft.target.y }
      : { leader: null, x: at.x, y: at.y }) });
  }

  /** One click with an annotation tool armed. */
  function pointerDown(sheetPoint) {
    const tool = state.tool, draft = state.draft?.kind === "annotation" ? state.draft : null;
    if (draft) {
      state.draft = null;
      if (tool === "holetable") placeHoleTable(draft, sheetPoint); else placeSymbol(KIND_OF[tool], draft, sheetPoint);
      host.refresh();
      return true;
    }
    if (!KIND_OF[tool]) {
      const snap = snapAt(sheetPoint);
      if (!snap) { host.flash(host.t("drawSnapNone")); return true; }
      if (tool === "holetable") {
        const corner = boundsCorner(snap.model, snap.place.projection);
        state.draft = { kind: "annotation", viewId: snap.viewId, origin: { ...dimRef(snap.place, snap.model), ...(corner ? { corner } : {}) }, target: snap.sheet };
      } else datumDimensions(tool === "ordinatedims" ? "ordinate" : "baseline", snap);
      host.refresh();
      return true;
    }
    const place = viewAt(sheetPoint), leader = place && leaderTargetAt(place, sheetPoint, Math.max(1.5, 8 / state.zoom), indexOf(place));
    if (leader) state.draft = { kind: "annotation", viewId: place.id, leader, target: place.toSheet(leader) };
    else placeSymbol(KIND_OF[tool], {}, sheetPoint);
    host.refresh();
    return true;
  }

  function paint(c, draft) {
    const from = toScreen(draft.target), to = toScreen(state.cursor);
    c.beginPath(); c.moveTo(from.x, from.y); c.lineTo(to.x, to.y); c.stroke();
    c.setLineDash([]);
    c.fillStyle = "#e08030";
    c.fillRect(from.x - 3, from.y - 3, 6, 6);
    c.strokeRect(to.x, to.y, 12 * state.zoom, 5.6 * state.zoom);
  }

  /* ---- editing ---- */

  async function editRevisions(index) {
    const doc = host.doc(), rows = revisionRows(doc), row = rows[index], first = !revisionTable(doc);
    const initial = row || { rev: first ? doc.title?.revision || "A" : nextRevision(doc.title?.revision), description: first ? "INITIAL RELEASE" : "", date: today(), by: doc.title?.author || "" };
    let fields = [textField("rev", T("rev"), initial.rev), textField("description", T("description"), initial.description), textField("zone", T("zone"), initial.zone),
      textField("date", T("date"), initial.date), textField("by", T("by"), initial.by), ...(row ? [checkField("remove", T("revRemove"), false)] : [])];
    for (;;) {
      const { remove, ...answer } = await host.promptFields?.(T(row ? "revEdit" : "revNew"), fields, T("revHint")) || {};
      if (answer.rev === undefined || host.doc() !== doc) return false;
      try {
        // Try the change on a copy first: a refusal must not leave an undo step.
        const change = (target) => (remove ? removeRevision(target, index) : row ? updateRevision(target, index, answer) : addRevision(target, answer, uid("a")));
        change(structuredClone({ annotations: doc.annotations, title: doc.title }));
        commit("op_revision", (live) => { change(live); const table = revisionTable(live); state.selection = table ? { kind: "annotation", id: table.id } : null; });
        return true;
      } catch (error) {
        host.flash(T(error.code || error.message));
        fields = fields.map((field) => ({ ...field, value: field.key === "remove" ? remove : answer[field.key] }));
      }
    }
  }

  async function edit(id, sheetPoint) {
    const doc = host.doc(), note = (doc.annotations || []).find((entry) => entry.id === id);
    if (!note) return;
    if (note.kind === "revisionTable") {
      const at = sheetPoint ? revisionTableItems(doc)?.rowAt(sheetPoint.y) ?? -1 : -1;
      await editRevisions(at < 0 ? undefined : at);
      return;
    }
    let value;
    if (note.kind === "holeTable") {
      const answer = await host.promptFields?.(T("holetable"), [selectField("origin", T("origin"), note.origin?.pid ? "keep" : note.origin?.corner || "keep", choices(["keep", "00", "10", "01", "11"], "org_"))], T("origin"));
      if (!answer) return;
      if (answer.origin !== "keep") value = { origin: { u: 0, v: 0, corner: answer.origin } };
    } else value = await ask(note.kind, note);
    if (!value || host.doc() !== doc) return;
    commit("op_edit", (live) => { const target = live.annotations.find((entry) => entry.id === id); if (target) Object.assign(target, value); });
  }

  function remove(id) {
    commit("op_delete", (doc) => { doc.annotations = (doc.annotations || []).filter((entry) => entry.id !== id); state.selection = null; });
  }

  return { pointerDown, paint, edit, remove, editRevisions };
}

/* ---- dragging -------------------------------------------------------------- */

/** The record a layout drag moves, and which two fields it writes: a symbol
 * with a leader keeps its distance from the target, a free one its place. */
export function annotationDrag(doc, scene, id) {
  const note = (doc.annotations || []).find((entry) => entry.id === id), shown = scene.annotations.get(id);
  if (!note) return null;
  const keys = note.leader ? ["dx", "dy"] : ["x", "y"];
  const start = note.leader ? [Number(note.dx) || 0, Number(note.dy) || 0] : [shown?.at.x ?? (Number(note.x) || 0), shown?.at.y ?? (Number(note.y) || 0)];
  return { annotation: true, keys, startX: start[0], startY: start[1], raw: { [keys[0]]: note[keys[0]], [keys[1]]: note[keys[1]] } };
}

/** The document record behind a "note" drag, whichever list it lives in. */
export const draggedNote = (doc, drag) => ((drag.annotation ? doc.annotations : doc.notes) || []).find((entry) => entry.id === drag.id);
