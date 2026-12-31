/* Slide a door or window along its own wall to one position. Distances kept
   for it ("hold 60 cm from the corner") take the new place in the same step. */
const finite = value => typeof value === "number" && Number.isFinite(value);
const fail = reason => ({ ok: false, reason });
const byId = (list, id) => (list || []).find(entry => String(entry.id) === String(id));

export const OPENING_SLIDE_CODES = Object.freeze(["OPENING_NOT_FOUND", "PERMISSION_DENIED", "INVALID_OPENING_VALUE"]);

export function prepareOpeningSlide(params, env) {
  const opening = byId(env.state.openings, params.openingId);
  if (!opening) return fail("OPENING_NOT_FOUND");
  if (env.services?.canEditOpening?.(opening) === false) return fail("PERMISSION_DENIED");
  const holds = params.holds || [];
  if (!finite(params.s) || !holds.every(hold => finite(hold.value))) return fail("INVALID_OPENING_VALUE");
  return { ok: true, plan: {
    command: "opening.slide",
    expectedVersion: params.expectedVersion ?? env.version?.current?.() ?? null,
    params: { openingId: opening.id, s: params.s, holds },
  } };
}

export function applyOpeningSlide(plan, env) {
  const { openingId, s, holds } = plan.params;
  const opening = byId(env.state.openings, openingId);
  if (!opening) return fail("OPENING_NOT_FOUND");
  opening.s = s;
  for (const { id, value } of holds) {
    const hold = byId(env.state.wallCons, id);
    if (hold) hold.value = value;
  }
  env.services?.settleOpening?.(opening);
  return { ok: true, created: [], changed: [{ kind: "opening", id: opening.id }], effects: { dirty3D: true } };
}

export const openingSlideCommand = Object.freeze({
  id: "opening.slide",
  failureCodes: OPENING_SLIDE_CODES,
  prepare: prepareOpeningSlide,
  apply: applyOpeningSlide,
});
