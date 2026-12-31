/* Drawer box sizes from the opening and the runner family. Pure; all lengths
   in millimetres. The clearances are the usual catalogue figures for each
   runner type, every one editable, because the runner actually bought has the
   last word: confirm against its installation sheet. */

export const RUNNER_FAMILIES = {
  side: {
    slide: "ball",
    params: {
      sideClearance: 12.7, // gap each side, box to cabinet: 1/2" ball-bearing runner
      topClearance: 10, bottomClearance: 12, rearClearance: 10, lengthDeduct: 0,
      boxThickness: 16, bottomThickness: 8, grooveDepth: 6, bottomRecess: 8,
      maxBoxHeight: 160, runnerHeight: 0, // 0 = middle of the box side
      screwFront: 37, screwSpacing: 224,
    },
  },
  under: {
    slide: "tandem",
    params: {
      insideDeduct: 42, // cabinet inside width minus box inside width
      topClearance: 7, bottomClearance: 16, rearClearance: 13, lengthDeduct: 10,
      boxThickness: 16, bottomThickness: 8, grooveDepth: 6, bottomRecess: 13,
      maxBoxHeight: 160, runnerHeight: -7, // fixing line below the box side
      screwFront: 37, screwSpacing: 224,
    },
  },
};
export const RUNNER_LENGTHS = [250, 300, 350, 400, 450, 500, 550, 600];

/* The box sizes must follow the runner that is actually picked. An undermount
   or a ball/roller runner says which family it is; the others do not. */
export function drawerBoxForSlide(spec, slide) {
  const family = slide === "tandem" ? "under" : slide === "ball" || slide === "roller" ? "side" : null;
  return spec && family && family !== spec.family ? { family, params: {} } : spec;
}

export function drawerParams(family, overrides) {
  const base = (RUNNER_FAMILIES[family] || RUNNER_FAMILIES.side).params;
  const out = { ...base };
  for (const key of Object.keys(base)) {
    const v = overrides?.[key];
    if (Number.isFinite(v) && (v >= 0 || key === "runnerHeight")) out[key] = v;
  }
  return out;
}

/* o: {family, params, width (opening, mm), height (front height incl. its
   share of the reveal), depth (usable cabinet depth behind the front),
   carcass (board each side of the opening; only used for drilling notes)} */
export function drawerBox(o) {
  const family = o.family === "under" ? "under" : "side";
  const p = drawerParams(family, o.params), issues = [];
  const nominal = [...RUNNER_LENGTHS].reverse().find(l => l <= o.depth - p.rearClearance) || 0;
  if (!nominal) issues.push("tooShallow");
  const length = Math.max(0, nominal - p.lengthDeduct);
  const t = p.boxThickness;
  let outer, inner;
  if (family === "under") {
    inner = o.width - p.insideDeduct;
    outer = inner + 2 * t;
    if (outer > o.width - 8) issues.push("sidesTooThick");
  } else {
    outer = o.width - 2 * p.sideClearance;
    inner = outer - 2 * t;
  }
  const height = Math.min(p.maxBoxHeight, o.height - p.topClearance - p.bottomClearance);
  if (inner <= 40) issues.push("tooNarrow");
  if (height < p.bottomRecess + p.bottomThickness + 25) issues.push("tooLow");
  const runnerY = p.bottomClearance + (p.runnerHeight || height / 2);
  const screws = [];
  for (let x = p.screwFront; nominal && x <= nominal - 20; x += p.screwSpacing) screws.push(x);
  return {
    family, params: p, issues, ok: !issues.length, nominal, length,
    outer, inner, height,
    sides: { qty: 2, height, length, t },
    ends: { qty: 2, width: inner, height: Math.max(0, height - p.bottomRecess), t }, // box front and back
    bottom: { width: inner + 2 * p.grooveDepth, length: Math.max(0, length - 2 * t + 2 * p.grooveDepth), t: p.bottomThickness },
    drilling: { y: runnerY, x: screws }, // from the bottom of the opening and the cabinet's front edge
  };
}
