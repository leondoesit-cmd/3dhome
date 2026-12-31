/* Where the toast stack of flash() (js/ui.js) hangs. The stylesheet's top
   clears only the top bar, so this measures what floats under it: the ribbon,
   and the wall or room tool-options bar at the top of the drawing. */
export function toastDecision(showing, next) {
  const restart = showing.findIndex(t => t.msg === next.msg && t.kind === next.kind && t.action === next.action);
  if (restart >= 0) return { restart };
  const routine = t => t.kind !== "error" && !t.action;
  const first = showing.findIndex(routine);
  if (routine(next) && first >= 0) return { remove: first };
  if (showing.length < 3) return { remove: -1 };
  return { remove: first >= 0 ? first : 0 };
}

export function prepareToast(root, next, action) {
  const showing = Array.from(root.children).filter(el => {
    if (el.toast.gone) el.remove();
    return !el.toast.gone;
  });
  const { restart, remove } = toastDecision(showing.map(el => el.toast), next);
  if (restart != null) return showing[restart].toast.restart(action);
  if (remove >= 0) showing[remove].remove();
}

var TOOL_BARS = ["plan-wall-palette", "plan-room-palette", "st-next", "st-import-check", "planner-workflow", "floor-tabs"];
var watcher = null;

/* A bar can get its box after the message that announces its tool is already
   up (the dock lays it out later), so follow its size while toasts show. */
function watchBars(root) {
  if (watcher || typeof ResizeObserver !== "function") return;
  watcher = new ResizeObserver(function () {
    if (root.childElementCount) placeToasts(root);
  });
  for (const bar of toastBars()) watcher.observe(bar);
}

function toastBars() {
  const bars = TOOL_BARS.map(id => document.getElementById(id)).filter(Boolean);
  if (document.body.matches(".studio, .st-phone"))
    bars.push(...document.querySelectorAll(".ps-layers-chip"));
  return bars;
}

export function placeToasts(root) {
  watchBars(root);
  var bottom = 0;
  const { left, right } = root.getBoundingClientRect();
  for (const bar of toastBars()) {
    const r = bar.getBoundingClientRect();
    const chip = bar.id === "floor-tabs" || bar.classList.contains("ps-layers-chip");
    const across = r.left < right && r.right > left;
    if (r.height && r.width && (chip || across) && r.top < window.innerHeight * 0.4 && r.bottom < window.innerHeight * 0.6)
      bottom = Math.max(bottom, r.bottom);
  }
  root.style.top = bottom ? Math.round(bottom + 8) + "px" : "";
}
