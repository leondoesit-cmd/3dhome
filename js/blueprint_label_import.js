// Import Blueprint: open a labelled plan exported by the plan-labelling tool
// (tools/plan_review.html → "Export for app"): room polygons on inner wall faces,
// outer outline, doors, windows, one printed dimension, plus the plan image.
// js/core/plan_label_walls.js derives the walls; compileVisionBlueprint builds
// the same result the recognizers return, so Apply treats it like any other.
import { labelToVisionData } from './core/plan_label_walls.js';
import { compileVisionBlueprint } from './core/blueprint_vision.js';

export function isPlanLabelFile(file) {
  return !!file && (file.type === 'application/json' || /\.json$/i.test(file.name || ''));
}

export async function parseBlueprintLabel(file) {
  let label;
  try { label = JSON.parse(await file.text()); } catch { throw new Error('This file is not a labelled plan (unreadable JSON).'); }
  if (label?.version !== 2 || !Array.isArray(label.rooms) || !/^data:image\//.test(label.image || ''))
    throw new Error('This file is not a labelled plan exported for the app (version 2 with its image).');
  if (!Number.isInteger(label.width) || !Number.isInteger(label.height)) throw new Error('The labelled plan has no image size.');
  const { data } = labelToVisionData(label);
  const result = compileVisionBlueprint(data, { width: label.width, height: label.height });
  result.recognition.engine = 'label';
  result.recognition.geometry = 'label';
  result.sourceDataUrl = label.image;
  result.warnings = [...data.warnings, ...result.warnings.filter(w => !/furniture/i.test(w))];
  return result;
}
