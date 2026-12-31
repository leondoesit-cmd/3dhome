/* What an agent program can call besides its tools: Math, JSON, Object, lists,
   texts, sets and maps, console.log and sleep. */
import { ScriptError } from "./script_parse.js";
import { HIDDEN, IS_TOOLS, Pending, Stop, callable, caught, eachOf, failWith, fromJson, host, listOf, objectOf, plain, show, table, text, toData, typeName } from "./script_values.js";

/* methods whose arguments are plain values */
const VALUE_METHODS = {
  string: ["at", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "includes", "indexOf", "lastIndexOf", "localeCompare", "normalize", "padEnd", "padStart",
    "repeat", "replace", "replaceAll", "slice", "split", "startsWith", "substring", "toLowerCase", "toUpperCase", "toString", "trim", "trimEnd", "trimStart"],
  number: ["toFixed", "toPrecision", "toString"],
  array: ["at", "concat", "entries", "fill", "flat", "includes", "indexOf", "join", "keys", "lastIndexOf", "pop", "push", "reverse", "shift", "slice", "splice", "toReversed", "unshift", "values"],
  set: ["add", "clear", "delete", "has", "values", "keys", "entries"],
  map: ["clear", "delete", "entries", "get", "has", "keys", "set", "values"],
};
const LIST_CALLBACKS = new Set(["map", "filter", "forEach", "find", "findIndex", "findLast", "some", "every", "flatMap", "reduce", "sort", "toSorted"]);
const MATH = ["abs", "acos", "asin", "atan", "atan2", "cbrt", "ceil", "cos", "exp", "floor", "hypot", "log", "log10", "log2", "max", "min", "pow", "round", "sign", "sin", "sqrt", "tan", "trunc"];

/* rt = { limits, logs, args, toolNames, callTool, untilStop, settle, fits, write, call } */
export function createGlobals(rt) {
  const { limits, logs, callTool, untilStop, settle, fits, write, call } = rt;
  const together = (list, all) => new Pending(Promise.all(listOf(list).map((v) => (all ? settle(v) : settle(v).then(
    (value) => ({ status: "fulfilled", value }), (error) => { if (error instanceof Stop) throw error; return { status: "rejected", reason: caught(error) }; })))));
  const log = (...values) => { if (logs.length < limits.logs) logs.push(values.map(show).join(" ").slice(0, 4000)); };
  const globals = table({
    args: toData(rt.args ?? {}), NaN, Infinity,
    tools: table(Object.fromEntries(rt.toolNames.map((name) => [name, host(name, (args) => new Pending(callTool(name, args)))]))),
    console: table({ log: host("log", log), warn: host("warn", log), error: host("error", log) }),
    sleep: host("sleep", (ms) => new Pending(untilStop(new Promise((go) => setTimeout(go, Math.max(0, Math.min(limits.timeMs, Number(ms) || 0))))))),
    Math: table({ PI: Math.PI, E: Math.E, ...Object.fromEntries(MATH.map((k) => [k, host(k, (...a) => Math[k](...a.map(Number)))])) }),
    JSON: table({ stringify: host("stringify", (v, _, space) => fits(v === undefined ? undefined : JSON.stringify(toData(v), null, space))),
      parse: host("parse", (s) => { try { return fromJson(String(s)); } catch (error) { throw new ScriptError(error.message); } }) }),
    Object: table({ keys: host("keys", (v) => Object.keys(objectOf(v))), values: host("values", (v) => Object.values(objectOf(v))),
      entries: host("entries", (v) => Object.entries(objectOf(v))),
      fromEntries: host("fromEntries", (v) => { const out = {}; listOf(v).forEach(([k, x]) => write(out, String(k), x)); return out; }),
      assign: host("assign", (to, ...from) => { from.forEach((v) => { if (v != null) Object.entries(objectOf(v)).forEach(([k, x]) => write(objectOf(to), k, x)); }); return to; }) }),
    Array: table({ isArray: host("isArray", (v) => Array.isArray(v)), of: host("of", (...v) => v),
      from: host("from", async (v, fn) => {
        const list = plain(v) ? Array.from({ length: Math.max(0, Math.min(limits.list, Math.floor(Number(v.length) || 0))) }) : listOf(v).slice();
        return fn ? eachOf(list, (x, i) => call(fn, [x, i])) : list;
      }) }),
    Promise: table({ all: host("all", (v) => together(v, true)), allSettled: host("allSettled", (v) => together(v, false)) }),
    Number: Object.assign(host("Number", (v) => Number(text(v ?? (v === null ? 0 : NaN)))), { members: table({ isFinite: host("isFinite", (v) => Number.isFinite(v)), isInteger: host("isInteger", (v) => Number.isInteger(v)), isNaN: host("isNaN", (v) => Number.isNaN(v)) }) }),
    String: host("String", (v) => text(v)), Boolean: host("Boolean", (v) => !!v),
    parseInt: host("parseInt", (v, base) => parseInt(text(v), base)), parseFloat: host("parseFloat", (v) => parseFloat(text(v))),
    isNaN: host("isNaN", (v) => Number.isNaN(Number(v))), isFinite: host("isFinite", (v) => Number.isFinite(Number(v))),
    Error: host("Error", failWith), Set: host("Set", (v) => new Set(v == null ? [] : listOf(v))), Map: host("Map", (v) => new Map(v == null ? [] : listOf(v))),
  });

  globals.tools[IS_TOOLS] = true;
  return globals;
}

export function createMethods({ limits, fits, call }) {
  async function method(of, key, values, line) {
    const kind = typeof of === "string" ? "string" : typeof of === "number" ? "number" : Array.isArray(of) ? "array" : of instanceof Set ? "set" : of instanceof Map ? "map" : null;
    if (kind && kind !== "number" && callable(values[0]) && key === "forEach" && kind !== "array" && kind !== "string") {
      await eachOf([...of], (x) => (kind === "map" ? call(values[0], [x[1], x[0]], line) : call(values[0], [x, x], line)));
      return undefined;
    }
    if (kind === "array" && LIST_CALLBACKS.has(key)) return listMethod(of, key, values, line);
    if (kind && VALUE_METHODS[kind].includes(key)) {
      if (kind === "string" && values.some(callable)) throw new ScriptError(key + " does not take a function here", line);
      if (key === "repeat" || key === "padStart" || key === "padEnd") if (Number(values[0]) * (key === "repeat" ? of.length : 1) > limits.text) throw new ScriptError("A text grew too large", line);
      if (kind === "array" && key === "join") return fits(of.map((v) => (v == null ? "" : text(v))).join(values[0] === undefined ? "," : text(values[0])));
      const out = of[key](...values);
      if (kind === "array") fits(of);
      return fits(out && typeof out === "object" && !Array.isArray(out) && out !== of ? [...out] : out);
    }
    throw new ScriptError((kind || typeName(of)) + " has no function called " + text(key), line);
  }
  async function listMethod(list, key, values, line) {
    const fn = values[0], ask = (x, i) => call(fn, [x, i, list], line);
    if (key === "sort" || key === "toSorted") {
      const sorted = await mergeSort(list.slice(), fn ? async (a, b) => Number(await call(fn, [a, b], line)) || 0 : (a, b) => (text(a) < text(b) ? -1 : text(a) > text(b) ? 1 : 0));
      if (key === "toSorted") return sorted;
      sorted.forEach((v, i) => { list[i] = v; });
      return list;
    }
    if (!callable(fn)) throw new ScriptError(key + " needs a function", line);
    if (key === "map") return eachOf(list, ask);
    if (key === "forEach") { await eachOf(list, ask); return undefined; }
    if (key === "flatMap") return fits((await eachOf(list, ask)).flat());
    if (key === "reduce") {
      let i = 0, sum = values[1];
      if (values.length < 2) { if (!list.length) throw new ScriptError("reduce of an empty list needs a start value", line); sum = list[0]; i = 1; }
      for (; i < list.length; i++) sum = await call(fn, [sum, list[i], i, list], line);
      return sum;
    }
    if (key === "filter") { const out = []; for (let i = 0; i < list.length; i++) if (await yes(ask(list[i], i), line)) out.push(list[i]); return out; }
    const from = key === "findLast" ? list.length - 1 : 0, by = key === "findLast" ? -1 : 1;
    for (let i = from; i >= 0 && i < list.length; i += by) {
      const hit = await yes(ask(list[i], i), line);
      if (key === "every" ? !hit : hit) return key === "some" ? true : key === "every" ? false : key === "findIndex" ? i : list[i];
    }
    return key === "some" ? false : key === "every" ? true : key === "findIndex" ? -1 : undefined;
  }
  async function yes(value, line) {
    const v = await value;
    if (v instanceof Pending) throw new ScriptError("The test is not awaited: use a loop, or collect the results with Promise.all first", line);
    return !!v;
  }
  async function mergeSort(list, compare) {
    if (list.length < 2) return list;
    const half = list.length >> 1, a = await mergeSort(list.slice(0, half), compare), b = await mergeSort(list.slice(half), compare), out = [];
    let i = 0, j = 0;
    while (i < a.length && j < b.length) out.push((await compare(a[i], b[j])) <= 0 ? a[i++] : b[j++]);
    return out.concat(a.slice(i), b.slice(j));
  }
  return method;
}
