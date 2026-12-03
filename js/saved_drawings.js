/* Saved drawings are project data. They travel in workspace snapshots for
   saves, history, and multiplayer full snapshots, with no live sync messages.
   The drawing's standard is a view override. Callers own history and dirty state. */
import { S } from "./state.js";
import { draftingStandard, draftingStandardIds } from "./drafting_standards.js";
import { PHASE_VIEWS } from "./phase_view.js";
import { PAPER_SIZES } from "./sheet_print.js";

export const MAX_DRAWINGS = 50;
const AUTO = "auto";
const choiceFields = ["floorId", "phase", "furniture", "standard", "paper", "scale"];

export function drawingScaleDenominators(standard) {
  if (standard.imperial) return [48, 96, 192];
  return [...new Set(standard.scales.concat([100, 200]))].sort((a, b) => a - b);
}

const standards = draftingStandardIds().map((id) => draftingStandard(id));

function drawingChoice(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { floorId, phase, furniture, standard, paper, scale } = value;
  const profile = draftingStandard(standard);
  if (standard !== AUTO && !profile) return null;
  if (floorId !== null && (typeof floorId !== "string" || !floorId.trim())) return null;
  if (!PHASE_VIEWS.includes(phase) || typeof furniture !== "boolean") return null;
  const profiles = profile ? [profile] : standards;
  if (paper !== AUTO && (typeof paper !== "string" || !Object.hasOwn(PAPER_SIZES, paper) || !profiles.some((p) => p.papers.includes(paper)))) return null;
  if (scale !== AUTO && !profiles.some((p) => drawingScaleDenominators(p).some((d) => scale === d || scale === String(d)))) return null;
  return { floorId, phase, furniture, standard, paper, scale: String(scale) };
}

function drawingName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  return name && name.length <= 60 ? name : null;
}

export function normalizeDrawings(list) {
  const drawings = [], ids = new Set();
  if (!Array.isArray(list)) return drawings;
  for (const value of list) {
    const choice = drawingChoice(value);
    if (!choice || typeof value.id !== "string" || !/^dr-[\w-]+$/.test(value.id) || ids.has(value.id)) continue;
    const name = drawingName(value.name);
    if (!name) continue;
    ids.add(value.id);
    drawings.push({ id: value.id, name, ...choice });
    if (drawings.length === MAX_DRAWINGS) break;
  }
  return drawings;
}

function drawingsInWorkspace() {
  return S.workspace.drawings ?? [];
}

export function drawingById(id) {
  return drawingsInWorkspace().find((drawing) => drawing.id === id);
}

export function addDrawing(choice, name) {
  const options = drawingChoice(choice), title = drawingName(name), drawings = drawingsInWorkspace();
  if (!options || !title || drawings.length >= MAX_DRAWINGS) return null;
  let id;
  do {
    id = "dr-" + Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join("-");
  } while (drawingById(id));
  const drawing = { id, name: title, ...options };
  S.workspace.drawings = [...drawings, drawing];
  return drawing;
}

export function updateDrawing(id, choice) {
  const drawing = drawingById(id), options = drawingChoice(choice);
  if (!drawing || !options) return null;
  const updated = { ...drawing, ...options };
  S.workspace.drawings = drawingsInWorkspace().map((entry) => entry.id === id ? updated : entry);
  return updated;
}

export function removeDrawing(id) {
  if (!drawingById(id)) return false;
  S.workspace.drawings = drawingsInWorkspace().filter((drawing) => drawing.id !== id);
  return true;
}

export function drawingDiffers(choice, saved) {
  return choiceFields.some((field) => choice[field] !== saved[field]);
}

export function drawingOptions(drawings, floors, activeFloor, labels) {
  const here = [], elsewhere = [];
  const floorNames = new Map(floors.filter(Boolean).map((floor) => [floor.id, floor.name || labels.unnamed]));
  for (const { id, name, floorId } of drawings) {
    const onActiveFloor = floorId === activeFloor && floorNames.has(floorId);
    const label = floorId === null || onActiveFloor ? name
      : floorNames.has(floorId) ? labels.other(name, floorNames.get(floorId)) : labels.removed(name);
    (onActiveFloor ? here : elsewhere).push({ id, label });
  }
  return here.concat(elsewhere);
}
