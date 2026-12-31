/* The values of agent programs: what a program can hold, and how values are
   read, written, shown and copied. No state of a run lives here. */
import { ScriptError } from "./script_parse.js";

export class Pending { constructor(promise) { this.promise = promise; promise.catch(() => {}); } }
export class Closure { constructor(node, scope) { this.node = node; this.scope = scope; } }
export class Host { constructor(name, fn) { this.name = name; this.fn = fn; } }
export class Thrown { constructor(value) { this.value = value; } } // what `throw` carries
export class Stop extends ScriptError {} // a limit or a cancel: the program cannot catch it
export const IS_TOOLS = Symbol("the tools object");
export const HIDDEN = new Set(["__proto__", "prototype", "constructor", "__defineGetter__", "__defineSetter__"]);

export const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Set) && !(v instanceof Map) &&
  !(v instanceof Pending) && !(v instanceof Closure) && !(v instanceof Host);
export const callable = (v) => v instanceof Closure || v instanceof Host;
export const typeName = (v) => (v === null ? "null" : Array.isArray(v) ? "a list" : v instanceof Pending ? "a result that is not awaited" : callable(v) ? "a function" : typeof v);

/* plain JSON both ways: a tool never gets a live object of the program, and
   the program never gets one of the app */
export function toData(value) {
  return fromJson(value === undefined ? undefined : JSON.stringify(value, (key, v) => {
    if (v instanceof Pending) throw new ScriptError("A result is used without await");
    if (callable(v)) return undefined;
    return v instanceof Set ? [...v] : v instanceof Map ? Object.fromEntries(v) : v;
  }));
}
export const fromJson = (text) => (text === undefined ? undefined : JSON.parse(text, (key, v) => (HIDDEN.has(key) ? undefined : v)));

export const host = (name, fn) => new Host(name, fn);
export const listOf = (v, line) => {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return [...v];
  if (v instanceof Set || v instanceof Map) return [...v];
  throw new ScriptError("Expected a list, found " + typeName(v), line);
};
export const objectOf = (v) => {
  if (v instanceof Pending) throw new ScriptError("A result is used without await");
  if (!plain(v) && !Array.isArray(v)) throw new ScriptError("Expected an object, found " + typeName(v));
  return v;
};
export const show = (v) => (typeof v === "string" ? v : v instanceof Pending ? "[not awaited]" : callable(v) ? "[function]" : v === undefined ? "undefined" : JSON.stringify(toData(v)));
export const text = (v) => (plain(v) || Array.isArray(v) || v instanceof Set || v instanceof Map ? show(v) : v instanceof Pending || callable(v) ? show(v) : String(v));
export const table = (o2) => Object.assign(Object.create(null), o2);
export const failWith = (message) => ({ name: "Error", message: message === undefined ? "" : text(message) });
export const caught = (error) => (error instanceof Thrown ? error.value : { name: "Error", message: error?.message || String(error) });
export async function eachOf(list, fn) { const out = []; for (let i = 0; i < list.length; i++) out.push(await fn(list[i], i)); return out; }

// ---- members: own data only, so no prototype is ever reachable
export function member(of, key, line) {
  if (of === null || of === undefined) throw new ScriptError("Cannot read " + JSON.stringify(text(key)) + " of " + of, line);
  if (of instanceof Pending) throw new ScriptError("Cannot read " + JSON.stringify(text(key)) + " of a tool result before it arrives: add await", line);
  if (typeof key !== "number") key = text(key);
  if (typeof of === "string" || Array.isArray(of)) {
    if (key === "length") return of.length;
    return /^\d+$/.test(key) ? of[key] : undefined;
  }
  if (of instanceof Set || of instanceof Map) return key === "size" ? of.size : undefined;
  if (of instanceof Host) return of.members && Object.hasOwn(of.members, key) ? of.members[key] : undefined;
  if (!plain(of)) return undefined;
  if (of[IS_TOOLS] && !Object.hasOwn(of, key)) throw new ScriptError("There is no tool called " + key, line);
  return !HIDDEN.has(key) && Object.hasOwn(of, key) ? of[key] : undefined;
}
/* names: one map per block, looked up from the inside out */
export const scopeOf = (parent) => ({ names: new Map(), parent });
export const find = (scope, name) => { for (let s = scope; s; s = s.parent) if (s.names.has(name)) return s.names.get(name); return null; };
export function declare(scope, name, value, kind, line) {
  if (scope.names.has(name)) throw new ScriptError(name + " is declared twice", line);
  scope.names.set(name, { value, fixed: kind === "const" });
}
const OPS = {
  "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b, "**": (a, b) => a ** b,
  "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
  "===": (a, b) => a === b, "!==": (a, b) => a !== b,
  "==": (a, b) => a === b || (a == null && b == null) || (typeof a !== "object" && typeof b !== "object" && a == b),
  "!=": (a, b) => !OPS["=="](a, b),
};
/* limits: { text, list } */
export function createWriter(limits) {
  const fits = (value) => {
    if (typeof value === "string" ? value.length > limits.text : Array.isArray(value) ? value.length > limits.list : false)
      throw new ScriptError("A " + (typeof value === "string" ? "text" : "list") + " grew too large");
    return value;
  };

  function write(of, key, value, line) {
    if (Array.isArray(of)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0 || index >= limits.list) throw new ScriptError("Bad list position " + text(key), line);
      of[index] = value;
      return value;
    }
    if (!plain(of) || Object.getPrototypeOf(of) === null) throw new ScriptError("Cannot change " + typeName(of), line);
    if (HIDDEN.has(text(key))) throw new ScriptError("The name " + key + " is reserved", line);
    of[text(key)] = value;
    return value;
  }
  function operate(op, a, b, line) {
    if (op === "===" || op === "!==" || op === "==" || op === "!=") return OPS[op](a, b);
    if (a instanceof Pending || b instanceof Pending) throw new ScriptError("A result is used without await", line);
    if (op === "+") return typeof a === "string" || typeof b === "string" || (a && typeof a === "object") || (b && typeof b === "object") ? fits(text(a) + text(b)) : a + b;
    if (op === "in") return plain(b) ? !HIDDEN.has(text(a)) && Object.hasOwn(b, text(a)) : Object.hasOwn(objectOf(b), text(a));
    const value = (v) => (v && typeof v === "object" ? NaN : v);
    return OPS[op](value(a), value(b));
  }
  return { fits, write, operate };
}
