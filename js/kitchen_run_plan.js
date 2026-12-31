// Centimetres from the left end of the run, looking at the cabinet fronts.
const widths = [60, 80, 50, 40, 30, 45, 90];
const overlaps = (windows, x, w) => windows.some(a => x < a.to && x + w > a.from);

function storage(length, preferred) {
  const choices = [preferred, ...widths.filter(w => w !== preferred)].filter(w => widths.includes(w));
  const fills = [[]];
  for (let n = 5; n <= length; n += 5) {
    const w = choices.find(w => fills[n - w]);
    if (w) fills[n] = [w, ...fills[n - w]];
  }
  return fills;
}

// Try both ends for the fridge and both sides of the sink for the dishwasher.
// Every intervening stretch must be buildable out of whole storage units.
function arrange(span, ticks, windows, free, fills) {
  if (!span) return [];
  const target = windows.length ? (windows[0].from + windows[0].to) / 2 : span / 3;
  let best;
  for (const fridge of ticks.fridge ? [0, span - 60] : [null]) {
    if (fridge != null && overlaps(windows, fridge, 60)) continue;
    const left = fridge === 0 ? 60 : 0;
    const right = fridge != null && fridge !== 0 ? span - 60 : span;
    for (let sink = left; sink <= (ticks.sink ? right - 60 : left); sink += 5) {
      if (ticks.sink && windows.length && (sink + 30 < windows[0].from || sink + 30 > windows[0].to)) continue;
      for (const dish of ticks.dish ? [sink - 60, sink + 60] : [null]) {
        if (dish != null && (dish < left || dish + 60 > right)) continue;
        const wet = ticks.sink ? Math.min(sink, dish ?? sink) : left;
        const end = ticks.sink ? Math.max(sink, dish ?? sink) + 60 : left;
        if (!fills[wet - left] || !fills[right - end]) continue;
        for (let hob = left; hob <= (ticks.hob ? right - 60 : left); hob += 5) {
          if (ticks.hob) {
            if (overlaps(windows, hob, 60)) continue;
            // The 56 cm cutout needs at least 5 cm to the edge of the slab.
            if (hob === left || hob + 60 === right) continue;
            if (fridge != null && !overlaps(windows, span - 60 - fridge, 60) &&
                Math.abs(fridge - hob) < Math.abs(span - 60 - fridge - hob)) continue;
            if (ticks.sink && Math.abs(hob - sink) < 120) continue;
            if (hob < end && hob + 60 > wet) continue;
            if (hob < wet && (!fills[hob - left] || !fills[wet - hob - 60])) continue;
            if (hob >= end && (!fills[hob - end] || !fills[right - hob - 60])) continue;
          }
          const distance = ticks.hob ? Math.abs(hob - (fridge ?? sink)) : 0;
          const openSide = ticks.hob && (hob < span / 2 ? free.left : free.right);
          const score = (ticks.sink ? Math.abs(sink + 30 - target) : 0) - distance / (span + 1) - (openSide ? 0.1 : 0);
          if (best && score >= best.score) continue;
          const positions = { sink, dish, hob, fridge };
          const units = Object.keys(positions).filter(k => ticks[k])
            .map(kind => ({ kind, x: positions[kind], w: 60 })).sort((a, b) => a.x - b.x);
          let at = 0;
          const parts = [];
          for (const unit of [...units, { x: span, w: 0 }]) {
            const gap = fills[unit.x - at];
            if (!gap) break;
            for (const w of gap) {
              parts.push({ kind: "storage", x: at, w });
              at += w;
            }
            if (unit.w) parts.push(unit);
            at += unit.w;
          }
          if (at !== span) continue;
          best = { score, parts };
        }
      }
    }
  }
  return best?.parts;
}

export function planKitchenRun({ length, windows = [], free = {}, ticks = {}, preferred = 60, depth = 60, height = 90 }) {
  const fills = storage(length, preferred);
  let span = Math.floor(length / 5) * 5;
  while (span > 0 && !fills[span]) span -= 5;
  const wanted = { ...ticks };
  const omitted = [];
  const drop = (key, why) => {
    if (wanted[key]) omitted.push({ key, why });
    wanted[key] = false;
  };
  if (depth < 50) drop("sink", "depth");
  if (depth < 59 || height < 80) drop("hob", "size");
  if (depth < 58 || height < 88 || height > 92) drop("dish", "size");
  if (depth < 58) drop("fridge", "depth");
  if (!wanted.sink) drop("dish", "needsSink");
  let units;
  const removed = [];
  for (const key of ["fridge", "dish", "hob", "sink"]) {
    units = arrange(span, wanted, windows, free, fills);
    if (units) break;
    if (wanted[key]) removed.push(key);
    wanted[key] = false;
  }
  units ??= arrange(span, wanted, windows, free, fills);
  // A blocked hob, for example, need not cost the user a dishwasher too.
  for (const key of removed.reverse()) {
    wanted[key] = true;
    const retry = wanted.sink || key !== "dish" ? arrange(span, wanted, windows, free, fills) : null;
    if (retry) units = retry;
    else drop(key, "space");
  }
  const uppers = wanted.upper ? units.filter(u => !["hob", "fridge"].includes(u.kind) && !overlaps(windows, u.x, u.w)) : [];
  if (!uppers.length) drop("upper", "space");
  return { units, uppers, filler: length - span, omitted };
}
