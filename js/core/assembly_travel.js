import {createFrameResolver, cross, dot, norm, planarDirection, axisAngleMatrix, apply, mul, rad, rotationOf, setRotation} from '../cad_mate_model.js';
import {solveAssemblyMates} from '../cad_mate_solver.js';
import {captureRotationLimitZero, rotationLimitMeasure} from '../cad_rotation_limit_mate.js';
import {createMateTrial} from './assembly_context.js';
import {ASSEMBLY_ORIGIN_ID, assemblyOriginComponent} from './assembly_structure.js';

const axes = ['x', 'y', 'z'];
const shift = (point, axis, distance) => Object.fromEntries(axes.map(key => [key, (point[key] || 0) + axis[key] * distance]));

function transformAlong(transform, guide, amount) {
  if (guide.kind === 'linear') return {...transform, ...shift(transform, guide.axis, amount)};
  const spin = axisAngleMatrix(guide.axis, rad(amount));
  const offset = Object.fromEntries(axes.map(key => [key, (transform[key] || 0) - guide.pivot[key]]));
  const rotated = apply(spin, offset);
  const next = {...transform, ...Object.fromEntries(axes.map(key => [key, guide.pivot[key] + rotated[key]]))};
  setRotation(next, mul(spin, rotationOf(transform)));
  return next;
}

export function trialGuidePose(assembly, componentId, guide, amount) {
  if (!Number.isFinite(amount)) return null;
  const trial = createMateTrial(assembly);
  const component = trial.components.find(item => item.id === componentId && !item.grounded);
  if (!component) return null;
  component.transform = transformAlong(component.transform || {}, guide, Math.max(guide.min, Math.min(guide.max, amount)));
  const solved = solveAssemblyMates(trial, {fixedComponentIds: [componentId, guide.anchorId]});
  return solved.ok && solved.settled ? trial : null;
}

function coaxisGuide(one, two) {
  if (one.kind !== two.kind || Math.abs(dot(one.axis, two.axis)) < .9999) return false;
  if (one.kind === 'linear') return true;
  const offset = Object.fromEntries(axes.map(key => [key, one.pivot[key] - two.pivot[key]]));
  const radial = cross(one.axis, offset);
  return Math.hypot(radial.x, radial.y, radial.z) < .001;
}

export function mateMotionGuides(assembly, componentId) {
  const selected = assembly.components.find(component => component.id === componentId && !component.grounded);
  if (!selected) return [];
  const components = new Map(assembly.components.map(component => [component.id, component]));
  components.set(ASSEMBLY_ORIGIN_ID, assemblyOriginComponent());
  const resolve = createFrameResolver({issues: [], rebindings: []});
  const guides = [];
  for (const source of assembly.topologyMates || []) {
    if (source.suppressed || !['limit', 'rotationlimit', 'concentric'].includes(source.type)) continue;
    const isB = source.b?.componentId === componentId;
    if (!isB && source.a?.componentId !== componentId) continue;
    const a = components.get(source.a.componentId), b = components.get(source.b.componentId);
    if (!a || !b || a === b) continue;
    const fa = resolve({...source.a}, a, source.id, false), fb = resolve({...source.b}, b, source.id, false);
    if (!fa?.origin || !fb?.origin) continue;
    const direction = source.type === 'limit' ? planarDirection(fa) : fa.axis;
    if (!direction || !Math.hypot(direction.x, direction.y, direction.z)) continue;
    const side = isB ? 1 : -1;
    const axis = norm(direction);
    const guide = {id: source.id, anchorId: isB ? a.id : b.id, pivot: fa.origin, axis: shift({}, axis, side)};
    if (source.type === 'limit') {
      const current = dot(Object.fromEntries(axes.map(key => [key, fb.origin[key] - fa.origin[key]])), axis);
      if (Number.isFinite(source.min) && Number.isFinite(source.max)) guides.push({...guide, kind: 'linear', min: source.min - current, max: source.max - current});
    } else if (source.type === 'rotationlimit') {
      if (Number.isFinite(source.driveAngle)) continue;
      const mate = {...source};
      captureRotationLimitZero(mate, fa, fb, a, b);
      const current = rotationLimitMeasure(mate, fa, fb, a, b)?.angleDegrees;
      if (Number.isFinite(current)) guides.push({...guide, kind: 'rotary', axis: shift({}, axis, side * (source.reverse ? -1 : 1)), min: mate.angleMin - current, max: mate.angleMax - current});
    } else {
      guides.push({...guide, kind: 'linear', min: -Infinity, max: Infinity}, {...guide, kind: 'rotary', min: -Infinity, max: Infinity});
    }
  }
  // A bearing can have its axial or roll freedom locked by the other mates.
  // Prefer explicit stops around the same axis, and ask the solver to verify each guide.
  return guides.filter((guide, index) => !guides.some((other, i) => i !== index && coaxisGuide(guide, other) &&
    (other.max - other.min < guide.max - guide.min || other.max - other.min === guide.max - guide.min && i < index))).map(guide => {
    const clamped = {...guide};
    for (const other of guides) {
      if (!coaxisGuide(guide, other)) continue;
      const aligned = dot(guide.axis, other.axis) >= 0;
      clamped.min = Math.max(clamped.min, aligned ? other.min : -other.max);
      clamped.max = Math.min(clamped.max, aligned ? other.max : -other.min);
    }
    return clamped;
  }).filter(guide => {
    if (guide.min >= guide.max) return false;
    const probe = guide.kind === 'rotary' ? .5 : .01;
    return [Math.min(guide.max, probe), Math.max(guide.min, -probe)].some(amount => Math.abs(amount) > 1e-5 && trialGuidePose(assembly, componentId, guide, amount));
  });
}

export function translatedBounds(bounds, delta, fraction = 1) {
  return Object.fromEntries(axes.flatMap(axis => [0, 1].map(end => [axis + end, bounds[axis + end] + delta[axis] * fraction])));
}

export function overlapBounds(a, b, touching = false) {
  const overlap = Object.fromEntries(axes.flatMap(axis => [[axis + '0', Math.max(a[axis + '0'], b[axis + '0'])],
    [axis + '1', Math.min(a[axis + '1'], b[axis + '1'])]]));
  return axes.every(axis => touching ? overlap[axis + '1'] + 1e-9 >= overlap[axis + '0'] : overlap[axis + '1'] - overlap[axis + '0'] > 1e-7) ? overlap : null;
}

export function firstInsertionContact(moving, stationary, delta, options = {}) {
  let hit = null;
  let possible = null;
  for (const a of moving) for (const b of stationary) {
    let enter = -Infinity, exit = Infinity;
    for (const axis of axes) {
      const d = delta[axis], low = b.bounds[axis + '0'] - a.bounds[axis + '1'], high = b.bounds[axis + '1'] - a.bounds[axis + '0'];
      if (d === 0) {
        if (low >= -1e-9 || high <= 1e-9) exit = -Infinity;
      } else {
        enter = Math.max(enter, Math.min(low / d, high / d));
        exit = Math.min(exit, Math.max(low / d, high / d));
      }
    }
    const fraction = Math.max(0, enter);
    if (fraction > 1 || exit <= fraction || hit && fraction >= hit.fraction) continue;
    const bounds = overlapBounds(translatedBounds(a.bounds, delta, fraction), b.bounds, true);
    const pair = {a:a.id, b:b.id};
    if (!options.surfaceContact) { hit = {...pair, fraction, bounds}; continue; }
    const measured = options.surfaceContact(a, b, delta, hit?.fraction ?? 1);
    if (measured.hit && (!hit || measured.hit.fraction < hit.fraction)) hit = {...pair, ...measured.hit};
    if (measured.incomplete) {
      options.onIncomplete?.(a, b);
      if (!possible || fraction < possible.fraction) possible = {...pair, fraction, bounds, precision:'bounds'};
    }
  }
  return hit || possible;
}

export function firstTravelContact(poseAt, duration, samples, options = {}) {
  const scan = travelContactScan(poseAt, duration, samples, options);
  let step = scan.next();
  while (!step.done) step = scan.next();
  return step.value;
}

export function* travelContactScan(poseAt, duration, samples, options = {}) {
  if (!Number.isFinite(duration) || duration < 0 || !Number.isInteger(samples) || samples < 1) return null;
  const baseline = poseAt(0);
  if (!baseline) return {failed: true};
  const colliding = (pose, ignore) => {
    const hits = [];
    pose.forEach((a, i) => pose.slice(i + 1).forEach((b, j) => {
      const beforeA = baseline[i], beforeB = baseline[i + j + 1];
      const together = axes.every(axis => Math.abs(a.bounds[axis + '0'] - beforeA.bounds[axis + '0'] - b.bounds[axis + '0'] + beforeB.bounds[axis + '0']) < 1e-7 &&
        Math.abs(a.bounds[axis + '1'] - beforeA.bounds[axis + '1'] - b.bounds[axis + '1'] + beforeB.bounds[axis + '1']) < 1e-7);
      if (ignore && together && a.orientation === beforeA.orientation && b.orientation === beforeB.orientation) return;
      const bounds = overlapBounds(a.bounds, b.bounds);
      if (!bounds) return;
      if (!options.surfaceContact) { hits.push({a:a.id, b:b.id, bounds}); return; }
      const measured = options.surfaceContact(a, b);
      if (measured.incomplete) options.onIncomplete?.(a, b);
      if (measured.hit) hits.push({a:a.id, b:b.id, ...measured.hit});
    }));
    return hits;
  };
  const pairKey = hit => JSON.stringify([hit.a, hit.b]);
  const baselinePairs = new Set(colliding(baseline, false).map(pairKey));
  const baselineOverlaps = baselinePairs.size;
  const hitAt = pose => colliding(pose, true).find(hit => !baselinePairs.has(pairKey(hit)));
  let low = 0;
  for (let i = 1; i <= samples; i++) {
    yield (i - 1) / samples;
    let high = duration * i / samples;
    const pose = poseAt(high);
    if (!pose) return {failed: true};
    let hit = hitAt(pose);
    if (!hit) {
      const stillOverlapping = new Set(colliding(pose, false).map(pairKey));
      for (const pair of baselinePairs) if (!stillOverlapping.has(pair)) baselinePairs.delete(pair);
      low = high; continue;
    }
    for (let subdivision = 0; subdivision < 14; subdivision++) {
      const middle = (low + high) / 2, trial = poseAt(middle);
      if (!trial) return {failed: true};
      const next = hitAt(trial);
      if (next) { high = middle; hit = next; }
      else low = middle;
    }
    return {hit, time: high, safeTime: low, step: duration / samples, baselineOverlaps};
  }
  return {hit: null, time: duration, safeTime: duration, step: duration / samples, baselineOverlaps};
}
