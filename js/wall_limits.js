// All thicknesses are in cm. Only the main layer can absorb a resize.
import { ensureWallTypes, wallLayers } from "./wall_types.js";

export const WALL_MIN_THICKNESS = 2;
export const WALL_MAX_THICKNESS = 60;

function catalogue(state) {
  const copy = { walls: [], wallTypes: structuredClone(state.wallTypes || []) };
  ensureWallTypes(copy);
  return copy;
}

function layerLimits(layers) {
  const main = layers.find(layer => layer.main) || layers[0];
  const fixed = layers.filter(layer => layer !== main)
    .map(({ material, role, thickness }) => ({ material, role, thickness }));
  const others = fixed.reduce((sum, layer) => sum + layer.thickness, 0);
  const core = { material: main.material, min: 0.1 };
  return { min: Math.max(WALL_MIN_THICKNESS, others + core.min), max: WALL_MAX_THICKNESS, core, fixed };
}

export function typeThicknessLimits(type) {
  return type?.layers?.length ? layerLimits(type.layers) : { min: WALL_MIN_THICKNESS, max: WALL_MAX_THICKNESS };
}

export function wallThicknessLimits(wall, state, typeId) {
  const copy = catalogue(state);
  const target = typeId === undefined ? { ...wall, layers: structuredClone(wall.layers) } : {
    wallTypeId: typeId, layersReversed: wall.layersReversed,
  };
  if (typeId !== undefined && !copy.wallTypes.some(type => type.id === typeId)) return null;
  return layerLimits(wallLayers(target, copy));
}

export function thinnerTypes(state, thickness) {
  return catalogue(state).wallTypes.filter(type => {
    const { min, max } = layerLimits(type.layers);
    return thickness >= min && thickness <= max;
  });
}

// Keep override layers in authored order, even on a flipped wall.
export function resizeWallLayers(wall, state, thickness) {
  const layers = wallLayers(wall, state).map(layer => ({ ...layer }));
  if (wall.layersReversed) layers.reverse();
  const main = layers.find(layer => layer.main) || layers[0];
  const limits = layerLimits(layers);
  const fixed = limits.fixed.reduce((sum, layer) => sum + layer.thickness, 0);
  main.thickness = Math.max(limits.core.min, thickness - fixed);
  wall.layers = layers;
  return wall;
}

// Materializers receive a resolved spec, including any explicit draw choice.
// Without layers that add up to it, a wall's own thickness is lost to its type's.
export function applyDefaultLayers(wall, state, given = false) {
  const own = given && !wall.layers && { typeId: wall.wallTypeId, thickness: wall.thickness };
  const limits = own && wallThicknessLimits({}, state, own.typeId);
  const spec = limits && own.thickness >= limits.min && own.thickness <= limits.max ? own : Object.values(state.wallDefaults || {}).find(value =>
    value?.typeId === wall.wallTypeId && value.thickness === wall.thickness);
  if (!spec || wall.layers) return;
  const copy = catalogue(state);
  const type = copy.wallTypes.find(t => t.id === spec.typeId);
  if (type && type.thickness !== spec.thickness) {
    resizeWallLayers(wall, copy, spec.thickness);
    wall.thickness = spec.thickness;
  }
}

export function wallDefault(state, kind) {
  const spec = state.wallDefaults?.[kind];
  if (!spec || !Number.isFinite(spec.thickness) || !spec.typeId) return null;
  const limits = wallThicknessLimits({}, state, spec.typeId);
  return limits && spec.thickness >= limits.min && spec.thickness <= limits.max ? spec : null;
}
