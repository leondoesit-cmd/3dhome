// Typed kernel errors (after SolidCraft's kernel interface).
//
// A kernel refusal says what kind of refusal it is, so the editor can say so in
// plain words and, for a size that does not fit, name the size that does:
//   Invalid       the input is malformed (no edges resolved, bad number)
//   Unsupported   the operation cannot do this case at all
//   TooLarge      the amount is too big for the geometry; `largest` fits
//   NoRoom        nothing of this kind fits (no amount builds)
//   SearchExhausted  the bounded size search found no fitting sample
//   Numerical     the kernel lost precision
//   InvalidResult the kernel answered with a broken solid
//   Failed        anything else the kernel refused
//   Cancelled     the request was superseded
// Errors cross the worker boundary as plain {name, message, kind, largest}.

export const KERNEL_ERROR_KINDS = Object.freeze(["Invalid", "Unsupported", "TooLarge", "NoRoom", "SearchExhausted", "Numerical", "InvalidResult", "Failed", "Cancelled"]);

export class KernelError extends Error {
  constructor(kind, message, details = {}) {
    super(message);
    this.name = "KernelError";
    this.kind = KERNEL_ERROR_KINDS.includes(kind) ? kind : "Failed";
    if (Number.isFinite(details.largest)) this.largest = details.largest;
    if (details.requested != null) this.requested = details.requested;
    if (details.operation) this.operation = details.operation;
  }
}

// The kernel's own messages, sorted into kinds. Unknown messages are Failed.
const PATTERNS = [
  [/cancel/i, "Cancelled"],
  [/no resolved edges|could not resolve|needs a BREP shape|must be a number|needs at least one/i, "Invalid"],
  [/OpenCascade (fillet|chamfer) failed|consumes the cavity|too narrow/i, "TooLarge"],
  [/did not produce a valid closed solid|produced an invalid/i, "InvalidResult"],
];

export function classifyKernelError(error) {
  if (error?.kind && KERNEL_ERROR_KINDS.includes(error.kind)) return error.kind;
  if (error?.name === "AbortError") return "Cancelled";
  const message = String(error?.message || error || "");
  for (const [pattern, kind] of PATTERNS) if (pattern.test(message)) return kind;
  return "Failed";
}

// A finish whose amount can be too large: fillet and chamfer sizes. Both the
// kernel's plain refusal and a broken result can mean "too big here".
export function sizeMayNotFit(error) {
  const kind = classifyKernelError(error);
  return kind === "TooLarge" || kind === "InvalidResult";
}

// The largest amount that builds, by halving then bisecting, at most `tries`
// kernel calls. `builds(amount)` resolves true or false; `signal` stops the
// search between tries. Returns null when even the smallest try fails.
export async function largestThatFits(builds, requested, { tries = 6, signal, minimumFraction = 1 / 64 } = {}) {
  if (!(requested > 0)) return null;
  let hi = requested, lo = null, used = 0;
  // halve until one builds (or the budget runs out)
  for (let amount = requested / 2; used < tries && amount >= requested * minimumFraction; amount /= 2) {
    if (signal?.aborted) return null;
    used += 1;
    if (await builds(amount)) { lo = amount; break; }
    hi = amount;
  }
  if (lo == null) return null;
  // then bisect between what builds and what does not
  while (used < tries) {
    if (signal?.aborted) break;
    const mid = (lo + hi) / 2;
    used += 1;
    if (await builds(mid)) lo = mid; else hi = mid;
  }
  // three significant figures, rounded down so the reported size builds
  const scale = 10 ** (Math.floor(Math.log10(lo)) - 2);
  return Math.floor(lo / scale) * scale;
}

export function toWireError(error) {
  const wire = { message: String(error?.message || error), name: error?.name || "Error" };
  if (error?.kind) wire.kind = error.kind;
  if (Number.isFinite(error?.largest)) wire.largest = error.largest;
  if (error?.operation) wire.operation = error.operation;
  if (error?.requested != null) wire.requested = error.requested;
  return wire;
}

export function fromWireError(wire) {
  const error = wire?.kind ? new KernelError(wire.kind, wire.message, wire) : new Error(wire?.message);
  error.name = wire?.name || error.name;
  return error;
}
