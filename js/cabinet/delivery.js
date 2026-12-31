/* Can the assembled unit get to its place? Stand-up diagonal against the
   ceiling, cross-section through doors and along the stairs, and the stair
   turn. Pure; centimetres. */

const MARGIN = 2;

/* One rigid box {w, h, d} against limits {ceiling, doorW, doorH, stairW, turn}. */
export function checkBox(box, lim) {
  const issues = [], dims = [box.w, box.h, box.d].sort((a, b) => a - b);
  const [a, b, c] = dims;
  // tipping it upright rotates one of the two horizontal edges against the height
  const diagonal = Math.min(Math.hypot(box.h, box.d), Math.hypot(box.h, box.w));
  if (lim.ceiling > 0 && diagonal > lim.ceiling - MARGIN) issues.push({ code: "tilt", need: diagonal, have: lim.ceiling });
  if (lim.doorW > 0) {
    const doorH = lim.doorH > 0 ? lim.doorH : 200;
    if (a > lim.doorW - MARGIN || b > doorH - MARGIN) issues.push({ code: "door", need: a, have: lim.doorW });
  }
  if (lim.stairW > 0) {
    if (a > lim.stairW - MARGIN) issues.push({ code: "stair", need: a, have: lim.stairW });
    else if (lim.turn) {
      /* Longest a-thick box that can be slid round a right-angle turn between
         two corridors of width s: 2√2·s − 2a (the classic moving-sofa bound
         for a straight piece), carried on its thinnest side. */
      const longest = 2 * Math.SQRT2 * (lim.stairW - MARGIN) - 2 * a;
      if (c > longest) issues.push({ code: "turn", need: c, have: longest });
    }
  }
  return { ok: !issues.length, issues, diagonal, dims: { a, b, c } };
}

/* unit: {w, h, d, plinth, columns: [widths], sections: [heights of the tallest
   column, bottom up]} → verdict plus the splits that would get through. */
export function checkDelivery(unit, lim) {
  const whole = checkBox(unit, lim), options = [];
  if (whole.ok) return { ...whole, options };
  const consider = (kind, boxes) => {
    const worst = boxes.map(b => checkBox(b, lim));
    if (worst.every(r => r.ok)) options.push({ kind, boxes });
  };
  if (unit.plinth > 0) consider("plinth", [{ w: unit.w, d: unit.d, h: unit.h - unit.plinth }]);
  const cols = unit.columns || [];
  if (cols.length > 1) {
    for (let n = 2; n <= cols.length; n++) {
      const groups = splitWidths(cols, n);
      const boxes = groups.map(w => ({ w, d: unit.d, h: unit.h }));
      const before = options.length;
      consider("columns", boxes);
      if (options.length > before) break;
    }
  }
  const body = unit.h - (unit.plinth || 0);
  if (body > 80) {
    // cut at the compartment boundary nearest the middle, else halfway
    let y = 0, cut = body / 2, best = Infinity;
    for (const s of (unit.sections || []).slice(0, -1)) {
      y += s;
      if (Math.abs(y - body / 2) < best && y > 30 && y < body - 30) { best = Math.abs(y - body / 2); cut = y; }
    }
    const tiers = [cut, body - cut].map(h => ({ w: unit.w, d: unit.d, h }));
    const before = options.length;
    consider("tiers", tiers);
    if (options.length === before && cols.length > 1)
      consider("both", cols.flatMap(w => tiers.map(t => ({ ...t, w }))));
  }
  if (!options.length) options.push({ kind: "flatpack", boxes: [] });
  return { ...whole, options };
}

// consecutive columns into n boxes of roughly equal width
function splitWidths(widths, n) {
  const total = widths.reduce((a, b) => a + b, 0), out = [];
  let sum = 0, acc = 0;
  widths.forEach((w, i) => {
    sum += w; acc += w;
    const left = widths.length - i - 1, need = n - out.length - 1;
    if (need > 0 && (sum >= total * (out.length + 1) / n - w / 4 || left === need)) { out.push(acc); acc = 0; }
  });
  if (acc) out.push(acc);
  return out;
}
