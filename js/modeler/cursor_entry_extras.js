/* Relative and polar entry for the line tools (after CADCraft's command line):
   with a line or wall anchored, type "@30,40" (30 along, 40 up from the last
   point) or "@50<30" (50 long at 30 degrees) into the length box and press
   Enter. The entry becomes the length and angle fields the tool already has,
   so commit, driving dimensions and undo all go the usual way. Lengths are in
   the document unit, or carry their own ("@3cm,4cm"). Pure parsing here; the
   keystroke hook is one line in dimension_entry.js's dynKey. */
import { parseSketchDimensionEntry } from "../core/sketch_dimension_entry.js";

const RELATIVE_NUMBER = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:\\s*[a-z]+)?";
const RELATIVE_PATTERN = new RegExp("^@\\s*(" + RELATIVE_NUMBER + ")\\s*,\\s*(" + RELATIVE_NUMBER + ")$", "i");
const POLAR_PATTERN = new RegExp("^@\\s*(" + RELATIVE_NUMBER + ")\\s*<\\s*([+-]?(?:\\d+\\.?\\d*|\\.\\d+))\\s*°?$", "i");

function relativeLength(text, unit) {
  const value = parseSketchDimensionEntry(String(text).trim(), { type: "distance" }, unit).value;
  return Number.isFinite(value) ? value : null;
}

// {du, dv, length, angle} in model centimetres and degrees, or null.
export function parseRelativeEntry(text, unit) {
  const source = String(text || "").trim();
  let match = source.match(RELATIVE_PATTERN);
  if (match) {
    let du, dv;
    try { du = relativeSignedLength(match[1], unit); dv = relativeSignedLength(match[2], unit); } catch (_) { return null; }
    if (du == null || dv == null || (du === 0 && dv === 0)) return null;
    return { du, dv, length: Math.hypot(du, dv), angle: Math.atan2(dv, du) * 180 / Math.PI };
  }
  match = source.match(POLAR_PATTERN);
  if (match) {
    let reach;
    try { reach = relativeLength(match[1], unit); } catch (_) { return null; }
    const angle = Number(match[2]);
    if (!(reach > 0) || !Number.isFinite(angle)) return null;
    const radians = angle * Math.PI / 180;
    return { du: reach * Math.cos(radians), dv: reach * Math.sin(radians), length: reach, angle };
  }
  return null;
}

// A signed offset: the length parser takes magnitudes, the sign is kept apart.
function relativeSignedLength(text, unit) {
  const trimmed = String(text).trim(), negative = trimmed.startsWith("-");
  const magnitude = relativeLength(trimmed.replace(/^[+-]/, ""), unit);
  return magnitude == null ? null : negative ? -magnitude : magnitude;
}

export const RELATIVE_TOOLS = new Set(["wall", "constr"]);

/* The keystroke hook. Returns true when it consumed the key. `state` is the
   editor (E), `fields` the tool's entry fields, `redraw` repaints the HUD and
   `lengthText(cm)` writes a model length back in the document unit. On Enter
   with a complete entry it fills the length and angle fields and returns false,
   so the tool's own Enter commits them. */
export function relativeEntryKey(e, state, fields, redraw, unit, lengthText) {
  if (!RELATIVE_TOOLS.has(state.tool) || !fields || !fields.some(field => field.k === "length")) return false;
  const values = state.dynInput && state.dynInput.tool === state.tool ? state.dynInput.values : null;
  const text = values ? String(values.length || "") : "";
  const relative = text.startsWith("@");
  if (e.key === "@") {
    e.preventDefault();
    state.dynInput = { tool: state.tool, field: "length", values: {} };
    fields.forEach(field => { state.dynInput.values[field.k] = ""; });
    state.dynInput.values.length = "@";
    redraw();
    return true;
  }
  if (!relative) return false;
  const last = text.slice(-1);
  if (e.key === "," || e.key === "<") {
    e.preventDefault();
    if (!/[,<]/.test(text) && /[0-9a-z.]$/i.test(text)) { values.length = text + e.key; redraw(); }
    return true;
  }
  if (e.key === "-" && /[@,<]$/.test(last)) { e.preventDefault(); values.length = text + "-"; redraw(); return true; }
  const segment = text.split(/[@,<]/).pop();
  if (e.key === ".") {                                             // one point per number, not per entry
    e.preventDefault();
    if (!segment.includes(".") && !/[a-z]/i.test(segment)) { values.length = text + "."; redraw(); }
    return true;
  }
  if (/^[a-z]$/i.test(e.key)) {                                    // a unit after a length; never a tool shortcut
    e.preventDefault();
    const suffix = (segment + e.key).match(/^[+-]?(?:\d+\.?\d*|\.\d+)\s*([a-z]+)$/i);
    if (suffix && !text.includes("<") && ["mm", "cm", "m", "in", "ft"].some(name => name.startsWith(suffix[1].toLowerCase()))) { values.length = text + e.key; redraw(); }
    else if (suffix && text.includes("<") && !text.split("<")[1].length) { /* the angle comes in degrees */ }
    return true;
  }
  if (e.key === "Tab") { e.preventDefault(); return true; }     // one box holds the whole entry
  if (e.key === "Enter") {
    const parsed = parseRelativeEntry(text, unit);
    if (!parsed) { e.preventDefault(); return true; }            // incomplete: keep typing
    values.length = lengthText(parsed.length);
    values.angle = String(Math.round(parsed.angle * 1e6) / 1e6);
    return false;                                                // the tool commits the two fields
  }
  return false;
}
