// Assembly transforms and bounds are in centimetres, including rotated parts.
export function besideOffset(existing, incoming) {
  return existing && incoming ? existing.x1 - incoming.x0 + 5 : 0;
}

export function copyDefaults(bounds) {
  const values = {};
  for (const axis of ["x","z","y"]) {
    values[axis + "Count"] = axis === "x" ? 2 : 1;
    values[axis + "Step"] = bounds[axis + "1"] - bounds[axis + "0"] + 5;
  }
  return values;
}

export function copyTransforms(seed, values) {
  const axes = ["x","z","y"];
  const counts = axes.map(axis => values[axis + "Count"]);
  const total = counts.reduce((product, count) => product * count, 1);
  if (total < 2 || total > 500 || counts.some(n => !Number.isInteger(n) || n < 1)) return null;
  if (axes.some(axis => !Number.isFinite(values[axis + "Step"]) ||
    (values[axis + "Count"] > 1 && !values[axis + "Step"]))) return null;
  const transforms = [];
  for (let index = 1; index < total; index++) {
    let position = index;
    const transform = {...seed.transform};
    for (const axis of axes) {
      const count = values[axis + "Count"];
      transform[axis] = (Number(seed.transform?.[axis]) || 0) + position % count * values[axis + "Step"];
      position = Math.floor(position / count);
    }
    transforms.push(transform);
  }
  return transforms;
}

export function copyOccurrence(seed, transform, id) {
  const copy = structuredClone(seed);
  for (const key of ["mirrorOf","mirrorSource","mirrorResult","componentPattern","explodedOffset",
    "explode","explodeOffset","explodedTransform","inContext"]) delete copy[key];
  return Object.assign(copy, {id, transform, grounded:false});
}
