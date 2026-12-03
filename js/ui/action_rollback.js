import { getCapability } from "../core/tool_registry.js";
import { getLang } from "../i18n.js";

export function reportActionFailure(act, error, flash) {
  try {
    console.error(`Planner action ${act} failed`, error);
  } catch {}
  try {
    const lang = getLang();
    const labels = getCapability(`plan.${act}`)?.label;
    const label = labels?.[lang] || labels?.en || act;
    flash(lang === "he" ? `הפעולה ${label} נכשלה` : `${label} failed`, "error");
  } catch {}
}

// Only wrap actions that finish all model writes before returning. If there is
// an existing owner, leave rollback and the result of mutate() to that caller.
export function withActionCheckpoint(act, mutate, deps) {
  if (deps.hasActiveHistoryOwner()) return mutate();

  const saved = deps.capture();
  try {
    const result = mutate();
    if (typeof result?.then === "function") {
      // Observe rejected promises without starting work in a lazy thenable.
      try { Promise.prototype.then.call(result, undefined, () => {}); } catch {}
      throw new TypeError("Action checkpoints require a synchronous mutation");
    }
    return { failed: false, restored: false };
  } catch (error) {
    let restored = false;
    try {
      restored = deps.restore(saved) === true;
    } catch (restoreError) {
      error = new AggregateError([error, restoreError], "Action failed and rollback threw");
    }
    reportActionFailure(act, error, deps.flash);
    return { failed: true, restored };
  }
}
