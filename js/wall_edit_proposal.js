import { S, wallSharing } from "./state.js";
import { markDirty } from "./persist.js";
import { captureWallArcs, carryWallArcs } from "./wall_curves.js";
import { consForWall } from "./wall_constraints.js";
import { withWallDocument } from "./wall_context.js";
import { planWallEdit, commitWallEdit, wallEditCurrent, reportUnresolved } from "./wall_solve_plan.js";

// A decision belongs to the gesture that created it. The wider edit is
// calculated against the committed local geometry. Accepting it updates
// the same history step.
export function offerWallEdit(state, plan, { local, cancel, beforeCommit, refresh } = {}) {
  function finish(action) {
    if (state.wallEditProposal !== proposal) return false;
    if (!wallEditCurrent(plan)) { state.wallEditProposal = null; return false; }
    state.wallEditProposal = null;
    if (action === "cancel" && cancel) {
      if (state === S && wallSharing?.active()) return wallSharing.undo();
      return cancel();
    }
    if (action === "accept") {
      if (!plan.ok) { state.wallEditProposal = proposal; return false; }
      beforeCommit?.();
      if (!commitWallEdit(plan)) return false;
      if (local && state === S) markDirty();
      refresh?.();
    }
    return true;
  }
  const proposal = {
    plan, local, whole: local ? plan : null,
    accept: () => finish("accept"), keepLocal: () => finish("keepLocal"), cancel: () => finish("cancel"),
  };
  state.wallEditProposal = proposal;
  return proposal;
}

export function settleWallGesture(state, original, hooks = {}) {
  const move = [];
  for (const [node, n] of state.nodes.entries()) {
    const old = original.nodes[node];
    if (old && n && (old.x !== n.x || old.z !== n.z)) move.push({ node, x: n.x, z: n.z });
  }
  if (!move.length) return null;
  const edit = { move };
  // A snap can explicitly weld a corner or split its host. Keep that
  // topology, but measure the movement against the original positions.
  for (const m of move) {
    const n = state.nodes[m.node];
    n.x = original.nodes[m.node].x;
    n.z = original.nodes[m.node].z;
  }
  // A grip can already have updated the centre while the pointer was down.
  // Restore its original sweep at the rewound nodes before making the draft.
  if (original.walls) carryWallArcs(state.walls,state.nodes,captureWallArcs(original.walls,original.nodes));
  const local = planWallEdit(state, edit);
  if (!commitWallEdit(local)) {
    hooks.cancel?.();
    if (local.broken?.length) hooks.previewLocked?.(edit, {});
    return local.ok ? { ...local, ok:false, reason:"stale" } : local;
  }
  const before = local.unresolvedRequirements.before;
  const automatic = planWallEdit(state, edit, { mode:"whole", unmet:before });
  // Repairing an old mismatch is offered only where this gesture touched it.
  // One anywhere else stays in the warnings instead of asking on every drag.
  const own = withWallDocument(state, () => new Set(local.walls.filter(w=>w.moved).flatMap(w =>
    consForWall(state.walls.find(v => v.id === w.id), true).map(c => c.id))));
  const elsewhere = before.filter(c => c.kind !== "wall" || !own.has(c.id));
  const whole = elsewhere.length < before.length ? planWallEdit(state, edit, { mode:"whole", unmet:elsewhere }) : automatic;
  const repairs = whole !== automatic && whole.ok &&
    (!automatic.ok || JSON.stringify(whole.nodes) !== JSON.stringify(automatic.nodes) ||
      JSON.stringify(whole.openings) !== JSON.stringify(automatic.openings));
  const neighbours = new Set(local.walls.filter(w=>w.moved).map(w => w.id));
  if (repairs || local.newlyUnresolved.length || !whole.ok || whole.walls.some(w => w.moved && !neighbours.has(w.id)) ||
      whole.newlyUnresolved.length || whole.openings.length || whole.items.length) {
    reportUnresolved(whole,local.unresolvedRequirements.before,whole.unresolvedRequirements.after);
    if (hooks.previewLocked && whole.broken?.length)
      hooks.previewLocked(edit, { mode:"whole", unmet:whole === automatic ? before : elsewhere });
    else offerWallEdit(state, whole, { ...hooks, local });
  } else if (automatic.walls.length || automatic.dimensions.length) commitWallEdit(automatic);
  return local;
}
