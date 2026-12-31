import {dimensionUnit} from '../sketch_equations.js';
import {historyEntryRolled} from './parametric_document.js';
import {normalizeHoleWizard} from '../cad_hole_wizard.js';
import {pocketRadiusMm} from './cutter_profile.js';

export function toleranceStack(terms, minimum = 0) {
  if (!terms.length || !Number.isFinite(minimum)) throw new Error('Empty or invalid tolerance stack');
  const total = {nominal: 0, min: 0, max: 0};
  for (const {nominal, lower, upper, sign} of terms) {
    if (![nominal, lower, upper].every(Number.isFinite) || lower > upper || ![-1, 1].includes(sign)) throw new Error('Invalid tolerance stack dimension');
    total.nominal += sign * nominal;
    total.min += sign * (nominal + (sign === 1 ? lower : upper));
    total.max += sign * (nominal + (sign === 1 ? upper : lower));
  }
  return {...total, status: total.max < minimum - 1e-9 ? 'impossible' : total.min < minimum - 1e-9 ? 'at-risk' : 'fits'};
}

const lengthConstraints = new Set(['distance', 'hdistance', 'vdistance', 'distX', 'distY', 'length', 'radius', 'diameter', 'offset', 'ellipseMajor', 'ellipseMinor', 'segmentLength', 'pointLineDistance']);

export function activeReviewFeatures(document) {
  if (!document.history?.length) return (document.features || []).filter(feature => !feature.suppressed);
  const ids = new Set(document.history.filter((entry, i) => entry.kind === 'feature' && !entry.suppressed && !historyEntryRolled(document, i)).map(entry => entry.targetId));
  return (document.features || []).filter(feature => !feature.suppressed && ids.has(feature.id));
}

export function reviewDimensions(document) {
  const dimensions = [];
  const inactiveSketches = new Set((document.history || []).filter((entry, i) =>
    entry.kind === 'sketch' && (entry.suppressed || historyEntryRolled(document, i))).map(entry => entry.targetId));
  for (const sketch of document.sketches || []) {
    if (sketch.suppressed || inactiveSketches.has(sketch.id)) continue;
    for (const constraint of sketch.constraints || []) {
      if (constraint.suppressed || !Number.isFinite(constraint.value) || dimensionUnit(constraint) !== 'length' || !lengthConstraints.has(constraint.type)) continue;
      dimensions.push({id: `sketch:${sketch.id}:constraint:${constraint.id}`, label: [sketch.name, constraint.name || constraint.type, constraint.id].filter(Boolean).join(' · '), nominal: constraint.value, tolerance: constraint.tolerance});
    }
  }
  for (const feature of activeReviewFeatures(document)) {
    let params = feature.params || {};
    if (feature.type === 'hole') {
      try {
        const hole = normalizeHoleWizard(params);
        params = hole.holeType.startsWith('tap') ? {tapDrill: hole.tapDrill, threadDiameter: hole.threadDiameter} : {diameter: hole.diameter};
        if (hole.endCondition === 'blind') params.depth = hole.depth;
      } catch { continue; }
    }
    for (const key of ['depth', 'radius', 'diameter', 'width', 'height', 'tapDrill', 'threadDiameter']) {
      const nominal = params[key];
      if (!Number.isFinite(nominal) || nominal <= 0) continue;
      dimensions.push({id: `feature:${feature.id}:${key}`, label: `${feature.name || feature.type} · ${key}`, nominal, tolerance: feature.dimensionTolerances?.[key]});
    }
  }
  return dimensions;
}

export function checkCutterReach(document, tool) {
  if (![tool.radiusMm, tool.fluteMm].every(value => Number.isFinite(value) && value > 0)) throw new Error('Invalid cutter');
  const result = [];
  for (const feature of activeReviewFeatures(document)) {
    const params = feature.params || {};
    const {id, name = feature.type} = feature;
    const pocket = feature.type === 'extrudeCut' || feature.type === 'extrude' && params.operation === 'subtract';
    if (!pocket && !['hole', 'sweepCut', 'revolveCut', 'subtract', 'boolean', 'import', 'importStep', 'fillet'].includes(feature.type)
      && params.operation !== 'subtract') continue;
    if (feature.type === 'boolean' && params.operation !== 'subtract') continue;
    let radiusMm = null, depthMm = null;
    if (pocket && !params.symmetric && !params.offset) {
      radiusMm = pocketRadiusMm(document, feature);
      if (!params.endCondition || params.endCondition === 'blind') depthMm = params.depth * 10;
    } else if (feature.type === 'hole') {
      try {
        const hole = normalizeHoleWizard(params);
        if (hole.holeType === 'simple') {
          radiusMm = hole.diameterMm / 2;
          if (hole.endCondition === 'blind' && hole.drillPointAngle === 180) depthMm = hole.depthMm;
        }
      } catch { /* An invalid hole has no resolved dimensions to compare. */ }
    }
    const depthKnown = Number.isFinite(depthMm) && depthMm > 0;
    const radiusKnown = Number.isFinite(radiusMm) && radiusMm >= 0;
    const issues = [];
    if (radiusKnown && tool.radiusMm > radiusMm + 1e-8) issues.push('radius');
    if (depthKnown && tool.fluteMm < depthMm - 1e-8) issues.push('depth');
    result.push({id, name, status: issues.length ? 'unreachable' : radiusKnown && depthKnown ? 'reachable' : 'unsupported',
      radiusMm: radiusKnown ? radiusMm : null, depthMm: depthKnown ? depthMm : null, issues});
  }
  if (!result.length && document.parts?.some(part => part.kind === 'mesh' || part.meshData && !part.featureId)) {
    result.push({id: null, name: document.name, status: 'unsupported', radiusMm: null, depthMm: null, issues: []});
  }
  return result;
}
