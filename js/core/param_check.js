// Agent dry-run checks (plan item A6), pure: validate a parameter change
// against the feature catalog, summarise measured bodies, and test the
// caller's expectations against the result. Model units: cm and cm³.

/* Keys the feature does not have, enum values it does not take, numbers
   outside their bounds. [] when the change is well formed. */
function plainRecord(value) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function parameterIssues(spec, params) {
  if (!plainRecord(params)) return [{ key: "params", reason: "NOT_A_RECORD" }];
  const issues = [], schema = (spec && spec.parameters) || {};
  Object.keys(params).forEach(function (key) {
    const p = schema[key], value = params[key];
    if (!Object.hasOwn(schema, key)) { issues.push({ key: key, reason: "UNKNOWN_PARAMETER" }); return; }
    if (p.type === "enum" && !(p.values || []).includes(value)) issues.push({ key: key, reason: "NOT_ONE_OF", values: p.values });
    else if (p.type === "number") {
      if (!Number.isFinite(value)) issues.push({ key: key, reason: "NOT_A_NUMBER" });
      else if (p.integer && !Number.isInteger(value)) issues.push({ key: key, reason: "NOT_AN_INTEGER" });
      else if ((p.min != null && value < p.min) || (p.max != null && value > p.max)) issues.push({ key: key, reason: "OUT_OF_RANGE", min: p.min, max: p.max });
    } else if (p.type === "boolean" && typeof value !== "boolean") issues.push({ key: key, reason: "NOT_A_BOOLEAN" });
  });
  return issues;
}

export function expectationIssues(expect) {
  if (expect === undefined) return [];
  const issues = [];
  function inspect(record, fields, prefix) {
    if (!plainRecord(record)) { issues.push({ key: prefix, reason: "NOT_A_RECORD" }); return; }
    for (const [field, value] of Object.entries(record)) {
      const key = prefix + "." + field;
      if (!fields.includes(field)) issues.push({ key, reason: "UNKNOWN_EXPECTATION" });
      else if (field === "size") inspect(value, ["x", "y", "z"], key);
      else if (!Number.isFinite(value)) {
        const bounds = plainRecord(value) ? Object.entries(value) : [];
        if (!bounds.length || bounds.some(([side, bound]) => !["min", "max"].includes(side) || !Number.isFinite(bound))
          || (Object.hasOwn(value, "min") && Object.hasOwn(value, "max") && value.min > value.max)) {
          issues.push({ key, reason: "INVALID_EXPECTED_VALUE" });
        }
      }
    }
  }
  inspect(expect, ["volume", "bodies", "solids", "size"], "expect");
  return issues;
}

/* Mass-property rows (cad_mass_properties.js) as one summary. */
export function summarizeBodies(rows) {
  const measured = (rows || []).filter(function (r) { return r && r.volume > 0; });
  let min = null, max = null;
  measured.forEach(function (r) {
    if (!r.bounds || !r.bounds.min || !r.bounds.max) return;
    min = min ? { x: Math.min(min.x, r.bounds.min.x), y: Math.min(min.y, r.bounds.min.y), z: Math.min(min.z, r.bounds.min.z) } : { ...r.bounds.min };
    max = max ? { x: Math.max(max.x, r.bounds.max.x), y: Math.max(max.y, r.bounds.max.y), z: Math.max(max.z, r.bounds.max.z) } : { ...r.bounds.max };
  });
  const round = function (v) { return Number(Number(v).toPrecision(9)); };
  return {
    bodies: measured.length,
    solids: measured.reduce(function (n, r) { return n + (r.solidCount || 1); }, 0),
    volume: round(measured.reduce(function (n, r) { return n + r.volume; }, 0)),
    size: min ? { x: round(max.x - min.x), y: round(max.y - min.y), z: round(max.z - min.z) } : null,
    failed: (rows || []).filter(function (r) { return r && r.accuracy !== "exact"; }).length,
  };
}

/* expect: {volume, bodies, solids, size:{x,y,z}}. Each value is a number
   (lengths and volume within 0.5%, counts exact) or {min, max}. */
export function checkExpectations(summary, expect) {
  if (expectationIssues(expect).length) throw new TypeError("Invalid measurement expectations");
  const checks = [];
  function test(name, actual, wanted, exactCount) {
    if (wanted == null) return;
    let ok;
    if (typeof wanted === "number") ok = actual != null && (exactCount ? actual === wanted : Math.abs(actual - wanted) <= Math.abs(wanted) * 0.005 + 1e-9);
    else ok = actual != null && (wanted.min == null || actual >= wanted.min) && (wanted.max == null || actual <= wanted.max);
    checks.push({ name: name, ok: !!ok, actual: actual, expected: wanted });
  }
  expect = expect || {};
  test("volume", summary.volume, expect.volume, false);
  test("bodies", summary.bodies, expect.bodies, true);
  test("solids", summary.solids, expect.solids, true);
  ["x", "y", "z"].forEach(function (axis) {
    test("size." + axis, summary.size ? summary.size[axis] : null, expect.size && expect.size[axis], false);
  });
  return checks;
}
