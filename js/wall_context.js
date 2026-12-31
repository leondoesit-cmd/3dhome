// The geometry readers and the solver share a synchronous document context.
// A preview binds only those readers to a detached document. The application
// singleton, its spatial accessors and its observers are never swapped.
import { S as live, allocatePlanId } from "./state.js";

export let S = live;
export function uid() { return allocatePlanId(S); }

export function withWallDocument(document, read) {
  const previous = S;
  S = document;
  try { return read(); }
  finally { S = previous; }
}

export function previewingWalls() { return S !== live; }
