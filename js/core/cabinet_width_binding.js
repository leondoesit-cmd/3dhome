import {findWallGap} from '../fit_cabinet.js';

const close = (a, b) => Math.abs(a - b) < 1e-6;

export function cabinetWidthBinding(name, source, clearanceCm) {
  if (!String(name).trim() || !['wall', 'niche'].includes(source?.kind) || source.id == null ||
    !Number.isFinite(clearanceCm) || clearanceCm < 0) return null;
  if (source.kind === 'niche' && (!Number.isFinite(source.along) || source.along < 0 || source.along > 1 || ![-1,1].includes(source.side))) return null;
  return {version:1, name:String(name).trim(), source:{...source}, clearanceCm};
}

export function cabinetNicheSource(wall, point) {
  const dx = wall?.b?.x - wall?.a?.x, dz = wall?.b?.z - wall?.a?.z;
  const lengthSquared = dx * dx + dz * dz;
  if (!Number.isFinite(lengthSquared) || lengthSquared < .01 || !Number.isFinite(point?.x) || !Number.isFinite(point?.z)) return null;
  const px = point.x - wall.a.x, pz = point.z - wall.a.z;
  return {kind:'niche', id:wall.id, along:Math.max(0, Math.min(1, (px * dx + pz * dz) / lengthSquared)), side:dx * pz - dz * px < 0 ? -1 : 1};
}

export function previewCabinetWidth(binding, cabinet, walls, openings = []) {
  if (!binding || binding.version !== 1 || !cabinetWidthBinding(binding.name, binding.source, binding.clearanceCm)) return {status:'invalid'};
  const source = binding.source;
  const wall = walls.find(candidate => String(candidate.id) === String(source.id));
  if (!wall) return {status:'missing-source'};
  let measurement = wall.lengthCm;
  if (source.kind === 'niche') {
    const dx = wall.b?.x - wall.a?.x, dz = wall.b?.z - wall.a?.z, length = Math.hypot(dx, dz);
    if (!Number.isFinite(length) || length <= .5) return {status:'unsupported-source'};
    const pick = {x:wall.a.x + dx * source.along, z:wall.a.z + dz * source.along};
    const side = {x:-dz / length * source.side, z:dx / length * source.side};
    const gap = findWallGap(pick, walls, openings, {wallId:wall.id, side, depth:cabinet.d, height:cabinet.h + (cabinet.cab?.elev || 0)});
    if (!gap.ok) return {status:'blocked-source', reason:gap.reason};
    measurement = gap.width;
  }
  if (!Number.isFinite(measurement)) return {status:'unsupported-source'};
  const width = measurement - binding.clearanceCm;
  const accepted = binding.appliedSourceCm;
  const sourceChanged = Number.isFinite(accepted) && !close(accepted, measurement);
  return {status: width <= 0 ? 'invalid-width' : sourceChanged ? 'source-changed' : close(width, cabinet.w) ? 'current' : 'update',
    width, measurement, previous: accepted};
}
