/* The presentation owns these floor copies: its plans and tables never touch
   the live document. */
import { cloneDomain } from "./core/schema.js";
import { projectStoreys, roomFacts, sceneRooms, solidWalls } from "./quant/facts.js";
import { hideRoomContents } from "./geometry.js";
import { phaseHiddenWalls } from "./phase_view.js";
import { S } from "./state.js";
import { isLayerHidden } from "./layers.js";
import { itemUserVis } from "./user_layers.js";
import { itemCategory } from "./item_categories.js";
import { cameraViews } from "./camera_views.js";
import { normalizeBlueprintReference } from "./blueprint_trace.js";

function clientFloor(state, storey) {
  const source = storey.scene;
  const scene = cloneDomain({
    nodes: source.nodes, walls: source.walls, wallTypes: source.wallTypes, openings: source.openings,
    items: source.items, roomMeta: source.roomMeta, slabOpenings: source.slabOpenings,
    floorTex: source.floorTex, wallColor: source.wallColor,
  });
  scene.walls = solidWalls(scene);
  const hidden = hideRoomContents(scene, sceneRooms(scene));
  phaseHiddenWalls(scene.walls, state.phaseView, hidden.walls);
  const furniture = state.layers?.furniture;
  const parentHidden = state === S ? isLayerHidden("furniture") : furniture?.vis === "hide";
  const off = new Set((state.workspace.userLayers || []).filter(l => l.vis === "hide").map(l => l.id));
  scene.items = parentHidden ? [] : scene.items.filter(it => {
    if (!it || hidden.items[it.id]) return false;
    if (state === S) return itemUserVis(it) !== "hide";
    return !off.has(it.ulayer) && furniture?.sub?.[itemCategory(it)]?.vis !== "hide";
  });
  scene.walls = scene.walls.filter(w => !hidden.walls[w.id]);
  const ids = new Set(scene.walls.map(w => w.id));
  scene.openings = scene.openings.filter(o => ids.has(o.wall));
  const rooms = roomFacts(scene).filter(r => !scene.roomMeta?.[r.key]?.hidden);
  const stored = state.workspace.floors?.find(f => f?.id === storey.id)?.scene;
  const sheet = normalizeBlueprintReference(storey.active ? state.blueprintTrace : stored?.blueprintTrace);
  return { ...storey, scene, rooms, sheet, turn: (state.planRot || 0) * Math.PI / 180 };
}

/* The selection, found again by id: a visit to another floor replaces the objects. */
export function heldSelection(state) {
  const sel = state.sel;
  if (!sel) return () => null;
  const lists = { item: "items", wall: "walls", opening: "openings" }, id = sel.ref?.id;
  return () => {
    const list = state[lists[sel.kind]];
    if (!list || list.includes(sel.ref)) return sel;
    const ref = list.find(o => o && o.id === id);
    return ref ? { ...sel, ref } : null;
  };
}

export function clientSnapshot(state) {
  const floors = projectStoreys(state).map(storey => clientFloor(state, storey));
  const views = cameraViews(state.workspace);
  return { floors, views };
}

export async function capturePictures(snapshot, gone, plan, pictures) {
  const shots = { hero: null, plans: [], pictures: [] };
  for (const floor of snapshot.floors) {
    if (gone()) return null;
    const src = await plan(floor);
    if (src) shots.plans.push({ floor, src });
  }
  if (gone()) return null;
  await pictures(snapshot, shots, gone);
  return gone() ? null : shots;
}
