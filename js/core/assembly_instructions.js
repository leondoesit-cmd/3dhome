/* Numbered assembly instructions: the saved step list and every edit on it.
   `assembly.instructions = { steps: [{ id, parts: [occurrence key], text }] }`.
   A step stores which occurrences it adds. Numbers, names, quantities and
   balloon items are read from the assembly each time, by the same BOM pass the
   drawing uses, so they cannot drift from it. A step with no text of its own
   gets a generated sentence in the reader's language. */
import { explodeTargets } from "../cad_exploded_view.js";
import { flattenAssembly } from "./assembly_structure.js";
import { assemblyDrawingBOM, occurrenceBOMKey } from "./assembly_drawing_bom.js";

export const occurrenceKey = path => path.map(String).join("/");

/** Every part a reader can see, in tree order, with its BOM row. */
export function instructionParts(assembly) {
  const bom = assemblyDrawingBOM(assembly, assembly?.drawingSettings?.bomScope), rows = new Map(bom.rows.map(row => [String(row.item), row]));
  return flattenAssembly(assembly, { visibleOnly: true }).flatMap(leaf => {
    const item = bom.itemByPath.get(occurrenceBOMKey(leaf.path));
    if (item === undefined) return [];
    const row = rows.get(String(item));
    return [{ key: occurrenceKey(leaf.path), item: String(item), name: row?.name || leaf.component.name || leaf.component.modelKey || "", partNumber: row?.partNumber || "", leaf }];
  });
}

const under = (key, owner) => key === owner || key.startsWith(owner + "/");

/* Taking apart in reverse is putting together: what no explode step moves comes
   first, then the explode steps from the last to the first. A part that moves
   in several steps is in place only after the earliest of them. */
function groupsFromExplode(parts, view) {
  const left = new Set(parts.map(part => part.key)), groups = [];
  for (const step of view.steps) {
    const owners = step.components.map(id => Array.isArray(id) ? occurrenceKey(id) : String(id));
    const moved = parts.filter(part => left.has(part.key) && owners.some(owner => under(part.key, owner))).map(part => part.key);
    moved.forEach(key => left.delete(key));
    if (moved.length) groups.unshift(moved);
  }
  if (left.size) groups.unshift([...left]);
  return groups;
}

/* One step for each top-level component; equal ones in a row (four screws) share it. */
function groupsFromTree(parts) {
  const groups = [];
  let owner = null, content = "";
  for (let i = 0; i < parts.length;) {
    owner = String(parts[i].leaf.path[0]);
    let end = i;
    while (end < parts.length && String(parts[end].leaf.path[0]) === owner) end++;
    const own = parts.slice(i, end), signature = own.map(part => part.item).join("|");
    if (signature === content && groups.length > 1) groups.at(-1).push(...own.map(part => part.key));
    else groups.push(own.map(part => part.key));
    content = signature;
    i = end;
  }
  return groups;
}

export function draftInstructions(assembly, source, newId) {
  const parts = instructionParts(assembly), view = explodedViewOf(assembly);
  const groups = source === "explode" && view ? groupsFromExplode(parts, view) : groupsFromTree(parts);
  return { steps: groups.map(keys => ({ id: newId(), parts: keys, text: "" })) };
}

/** The exploded view whose directions the pictures use. */
export function explodedViewOf(assembly) {
  const views = (assembly?.explodedViews || []).filter(view => view.steps?.length);
  return views.find(view => view.id === assembly.activeExplodedView) || views[0] || null;
}

/* The saved steps against the assembly as it is now. Parts that were deleted or
   hidden drop out of the picture and the list; parts no step mentions are
   reported so the reader can add them. Nothing is written back. */
export function resolveInstructions(assembly) {
  const parts = instructionParts(assembly), byKey = new Map(parts.map(part => [part.key, part])), used = new Set();
  const steps = (assembly?.instructions?.steps || []).map((step, index) => {
    const own = [];
    let missing = 0;
    for (const key of step.parts || []) {
      const part = byKey.get(String(key));
      if (!part) missing++;
      else if (!used.has(part.key)) { used.add(part.key); own.push(part); }
    }
    return { id: step.id, number: index + 1, text: String(step.text || ""), parts: own, rows: countRows(own), missing };
  });
  return { steps, unused: parts.filter(part => !used.has(part.key)), total: parts.length };
}

const itemOrder = (a, b) => {
  const left = a.item.split(".").map(Number), right = b.item.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] ?? -1) !== (right[i] ?? -1)) return (left[i] ?? -1) - (right[i] ?? -1);
  return 0;
};
export function countRows(parts) {
  const rows = new Map();
  for (const part of parts) {
    if (!rows.has(part.item)) rows.set(part.item, { item: part.item, name: part.name, partNumber: part.partNumber, quantity: 0 });
    rows.get(part.item).quantity++;
  }
  return [...rows.values()].sort(itemOrder);
}

/* Edits return a new step list, or null when there is nothing to do, so a
   refused click leaves no undo step behind. */
const at = (steps, id) => steps.findIndex(step => step.id === id);

export function moveStep(steps, id, by) {
  const from = at(steps, id), to = from + by;
  if (from < 0 || to < 0 || to >= steps.length || !by) return null;
  const out = steps.slice();
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** Joins a step into the one before it; both texts stay. */
export function mergeStep(steps, id) {
  const index = at(steps, id);
  if (index < 1) return null;
  const first = steps[index - 1], second = steps[index];
  const joined = { ...first, parts: first.parts.concat(second.parts), text: [first.text, second.text].filter(Boolean).join("\n") };
  return [...steps.slice(0, index - 1), joined, ...steps.slice(index + 1)];
}

/** Moves the chosen parts of a step to a new step right after it. */
export function splitStep(steps, id, keys, newId) {
  const index = at(steps, id), chosen = new Set(keys);
  if (index < 0) return null;
  const moved = steps[index].parts.filter(key => chosen.has(key)), kept = steps[index].parts.filter(key => !chosen.has(key));
  if (!moved.length || !kept.length) return null;
  return [...steps.slice(0, index), { ...steps[index], parts: kept }, { id: newId(), parts: moved, text: "" }, ...steps.slice(index + 1)];
}

export function setStepText(steps, id, text) {
  const index = at(steps, id), next = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (index < 0 || (steps[index].text || "") === next) return null;
  return steps.map((step, i) => i === index ? { ...step, text: next } : step);
}

/** A step of its own for parts no step mentions. */
export const addStep = (steps, keys, newId) => keys.length ? steps.concat({ id: newId(), parts: keys.slice(), text: "" }) : null;

/** Removes a step; its parts show up as unused until another step takes them. */
export const removeStep = (steps, id) => at(steps, id) < 0 ? null : steps.filter(step => step.id !== id);

/** How far each part stands off in the picture of the step that adds it. */
export function instructionOffsets(assembly) {
  const view = explodedViewOf(assembly), out = new Map();
  if (!view) return out;
  for (const target of explodeTargets({ ...assembly })) for (const step of view.steps) {
    if (!step.components.some(id => (Array.isArray(id) ? occurrenceKey(id) : String(id)) === target.key)) continue;
    const sum = out.get(target.key) || { x: 0, y: 0, z: 0 };
    out.set(target.key, { x: sum.x + step.direction.x, y: sum.y + step.direction.y, z: sum.z + step.direction.z });
  }
  return out;
}
/** Sums the offsets of a part and of the sub-assemblies that hold it. */
export function offsetOf(offsets, key) {
  const sum = { x: 0, y: 0, z: 0 };
  for (const [owner, value] of offsets) if (under(key, owner)) { sum.x += value.x; sum.y += value.y; sum.z += value.z; }
  return sum;
}
