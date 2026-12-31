/* Previous view / next view. The camera has no single "changed" event: orbit,
   wheel, view cube, Fit and named views all write the pose and redraw. So the
   history watches drawn poses and records one when it has stood still for a
   moment — a whole orbit, or a run of wheel clicks, becomes one step. */

const NUMBERS = ["az", "el", "dist", "zoom"], POINT = ["x", "y", "z"];
const close = (a, b, scale = 1) => Math.abs((Number(a) || 0) - (Number(b) || 0)) <= 1e-6 * Math.max(1, scale);

export function samePose(a, b) {
  if (!a || !b) return a === b;
  if (a.projection !== b.projection || !a.frame !== !b.frame) return false;
  const size = Math.abs(a.dist) || 1;
  return NUMBERS.every(key => close(a[key], b[key], key === "dist" ? size : 1))
    && POINT.every(key => close(a.worldTarget?.[key], b.worldTarget?.[key], size))
    && (!a.frame || JSON.stringify(a.frame) === JSON.stringify(b.frame));
}

export function createViewHistory({ limit = 50, delay = 350, schedule = setTimeout, cancel = clearTimeout, onChange = () => {} } = {}) {
  let poses = [], at = -1, live = null, timer = null, held = false;
  const settle = () => {
    timer = null;
    if (held || !live || samePose(live, poses[at])) return false;
    poses = poses.slice(Math.max(0, at + 2 - limit), at + 1).concat(live);
    at = poses.length - 1;
    onChange();
    return true;
  };
  const later = () => { if (timer !== null) cancel(timer); timer = held ? null : schedule(settle, delay); };
  const flush = () => { if (timer !== null) { cancel(timer); settle(); } };
  const step = by => {
    flush();
    if (!poses[at + by]) return null;
    at += by;
    live = poses[at];
    onChange();
    return poses[at];
  };
  return {
    /* A drawn pose. Drawing the same pose again costs one comparison. */
    seen(pose) {
      if (samePose(pose, live)) return;
      live = pose;
      later();
    },
    /* A drag is in progress: standing still with the button down is no step. */
    hold(on) {
      if (held === !!on) return;
      held = !!on;
      if (!held && live && !samePose(live, poses[at])) later();
      else if (held && timer !== null) { cancel(timer); timer = null; }
    },
    back: () => step(-1),
    forward: () => step(1),
    canBack: () => at > 0 || (at === 0 && !!live && !samePose(live, poses[0])),
    canForward: () => at < poses.length - 1 && samePose(live, poses[at]),
    /* Another document has its own views. */
    reset() {
      if (timer !== null) cancel(timer);
      poses = []; at = -1; live = null; timer = null; held = false;
      onChange();
    },
    size: () => poses.length,
  };
}
