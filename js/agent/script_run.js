/* Runs an agent program (js/agent/script_parse.js) by walking its tree. The
   program sees tools.<name>(args), args, console.log, sleep and the plain data
   helpers listed here, and nothing else: no window, no fetch, no prototypes.
   Tool calls are counted and run a few at a time; steps, time, text and list
   sizes are bounded, so a wrong loop ends with a message instead of a hang. */
import { ScriptError, parseScript } from "./script_parse.js";
import { createGlobals, createMethods } from "./script_globals.js";
import { Closure, HIDDEN, Host, Pending, Stop, Thrown, callable, caught, createWriter, declare, find, listOf, member, objectOf, plain, scopeOf, text, toData, typeName } from "./script_values.js";

export { ScriptError };
export const SCRIPT_LIMITS = Object.freeze({ steps: 400000, calls: 200, atOnce: 8, timeMs: 60000, code: 60000, text: 2000000, list: 200000, logs: 200, result: 200000 });

const SKIP = Symbol("optional chain ended");
const BREAK = { t: "break" }, CONTINUE = { t: "continue" };
function finalValue(value, limit) {
  const data = toData(value), size = data === undefined ? 0 : JSON.stringify(data).length;
  if (size > limit) throw new ScriptError("The result is " + size + " characters; return at most " + limit + " by picking the fields you need");
  return data === undefined ? null : data;
}
function finalMessage(error) {
  if (!(error instanceof Thrown)) return error?.message || String(error);
  return plain(error.value) && error.value.message ? String(error.value.message) : text(error.value);
}

// Shared by the browser interpreter and the offline CLI syntax check.
export function parseProgram(code, limits = SCRIPT_LIMITS) {
  const source = String(code || "");
  if (!source.trim()) throw new ScriptError("The program is empty");
  if (source.length > limits.code) throw new ScriptError("The program is longer than " + limits.code + " characters");
  return parseScript(source);
}

/** Compile and run. o = { tools: { name: async (args, {signal}) => value }, args, limits, signal, onCall }.
 *  Resolves to { ok, value | error, logs, calls, steps, ms }; never rejects. */
export async function runScript(code, o = {}) {
  const limits = { ...SCRIPT_LIMITS, ...(o.limits || {}) }, started = Date.now();
  const logs = [], calls = [], stopper = new AbortController();
  let steps = 0, sinceYield = 0, running = 0, stopped = null;
  const waiting = [];
  const report = (extra) => ({ ...extra, logs, calls, steps, ms: Date.now() - started });
  const stop = (message) => {
    if (stopped) return;
    stopped = new Stop(message);
    stopper.abort(stopped);
    waiting.splice(0).forEach((go) => go());
  };
  const cancelled = () => stop("The program was cancelled");
  if (o.signal?.aborted) return report({ ok: false, error: { message: "The program was cancelled" } });
  o.signal?.addEventListener("abort", cancelled, { once: true });
  const timer = setTimeout(() => stop("The program ran longer than " + Math.round(limits.timeMs / 1000) + " s"), limits.timeMs);

  async function tick(line) {
    if (stopped) throw stopped;
    if (++steps > limits.steps) { stop("The program took more than " + limits.steps + " steps"); throw stopped; }
    if (++sinceYield >= 4000) { sinceYield = 0; await new Promise((go) => setTimeout(go, 0)); }
    if (stopped) { stopped.line ??= line; throw stopped; }
  }
  const untilStop = (promise) => new Promise((resolve, reject) => {
    if (stopped) { reject(stopped); return; }
    const end = () => reject(stopped);
    stopper.signal.addEventListener("abort", end, { once: true });
    promise.then(resolve, reject).finally(() => stopper.signal.removeEventListener("abort", end));
  });
  const { fits, write, operate } = createWriter(limits);
  const settle = (v) => (v instanceof Pending ? untilStop(v.promise) : Promise.resolve(v));

  async function callTool(name, args) {
    if (args !== undefined && !plain(args)) throw new ScriptError("tools." + name + " takes one object of parameters");
    if (calls.length >= limits.calls) { stop("The program made more than " + limits.calls + " tool calls"); throw stopped; }
    const entry = { tool: name, ok: null, ms: 0 };
    calls.push(entry);
    while (running >= limits.atOnce && !stopped) await new Promise((go) => waiting.push(go));
    if (stopped) throw stopped;
    running++;
    const at = Date.now();
    try {
      o.onCall?.({ tool: name, index: calls.length });
      const input = args === undefined ? {} : toData(args);
      const value = await untilStop(Promise.resolve().then(() => o.tools[name](input, { signal: stopper.signal })));
      entry.ok = !(value && typeof value === "object" && value.ok === false);
      return toData(value);
    } catch (error) {
      entry.ok = false;
      if (error instanceof Stop) throw error;
      throw new ScriptError("tools." + name + ": " + (error?.message || error));
    } finally {
      entry.ms = Date.now() - at;
      running--;
      waiting.shift()?.();
    }
  }

  const globals = createGlobals({ limits, logs, args: o.args, toolNames: Object.keys(o.tools || {}), callTool, untilStop, settle, fits, write, call });
  const method = createMethods({ limits, fits, call });

  // ---- names
  function read(scope, name, line) {
    const slot = find(scope, name);
    if (slot) return slot.value;
    if (Object.hasOwn(globals, name)) return globals[name];
    throw new ScriptError(name + " is not defined", line);
  }
  async function bind(scope, target, value, kind) {
    if (value === undefined && target.init) value = await expr(target.init, scope);
    if (target.t === "name") return declare(scope, target.name, value, kind, target.line);
    if (value === null || value === undefined) throw new ScriptError("Cannot take parts out of " + value, target.line);
    if (target.t === "obj") {
      const used = new Set();
      for (const p of target.props) { used.add(p.key); await bind(scope, p.target, member(value, p.key, target.line), kind); }
      if (target.rest) declare(scope, target.rest, Object.fromEntries(Object.entries(objectOf(value)).filter(([k]) => !used.has(k))), kind, target.line);
      return;
    }
    const list = listOf(value, target.line);
    for (let i = 0; i < target.items.length; i++) if (target.items[i]) await bind(scope, target.items[i], list[i], kind);
    if (target.rest) declare(scope, target.rest, list.slice(target.items.length), kind, target.line);
  }

  // ---- calls
  async function call(fn, values, line) {
    if (fn instanceof Host) return fits(await fn.fn(...values));
    if (!(fn instanceof Closure)) throw new ScriptError(typeName(fn) + " cannot be called", line);
    const run = async () => {
      await tick(line);
      const scope = scopeOf(fn.scope), list = fn.node.params;
      for (let i = 0; i < list.length; i++) {
        if (list[i].rest) declare(scope, list[i].rest, values.slice(i), "let", line);
        else await bind(scope, list[i], values[i], "let");
      }
      const end = await exec(fn.node.body, scope);
      return end && end.t === "return" ? end.value : undefined;
    };
    if (++depth > 200 && !fn.node.async) { depth = 0; throw new ScriptError("Functions call each other too deeply", line); }
    if (fn.node.async) { depth--; return new Pending(run().then(settle)); }
    try { return await run(); } finally { depth = Math.max(0, depth - 1); }
  }
  let depth = 0;

  // ---- expressions
  async function values(list, scope) {
    const out = [];
    for (const item of list) {
      if (item.t === "spread") out.push(...listOf(await expr(item.value, scope), item.line));
      else out.push(await expr(item, scope));
    }
    return fits(out);
  }
  async function expr(node, scope) {
    const value = await chain(node, scope);
    return value === SKIP ? undefined : value;
  }
  /* SKIP travels up one a?.b.c() chain and becomes undefined at its end */
  async function chain(node, scope) {
    await tick(node.line);
    switch (node.t) {
      case "val": return node.value;
      case "id": return read(scope, node.name, node.line);
      case "group": return expr(node.value, scope);
      case "get": {
        const of = await chain(node.of, scope);
        if (of === SKIP || (node.optional && of == null)) return SKIP;
        return member(of, await expr(node.key, scope), node.line);
      }
      case "call": return callNode(node, scope);
      case "await": return settle(await expr(node.value, scope));
      case "fn": return new Closure(node, scope);
      case "arr": return values(node.items, scope);
      case "obj": {
        const out = {};
        for (const p of node.props) {
          if (p.spread) { const v = await expr(p.spread, scope); if (v != null) Object.entries(objectOf(v)).forEach(([k, x]) => write(out, k, x)); }
          else write(out, text(await expr(p.key, scope)), await expr(p.value, scope), node.line);
        }
        return out;
      }
      case "tpl": {
        let out = node.texts[0];
        for (let i = 0; i < node.parts.length; i++) out += text(await expr(node.parts[i], scope)) + node.texts[i + 1];
        return fits(out);
      }
      case "cond": return expr((await truth(node.test, scope)) ? node.yes : node.no, scope);
      case "logic": {
        const left = await expr(node.left, scope);
        if (node.op === "??" ? left != null : (node.op === "||") === !!left) return left;
        return expr(node.right, scope);
      }
      case "bin": return operate(node.op, await expr(node.left, scope), await expr(node.right, scope), node.line);
      case "un": return unary(node, scope);
      case "set": return assign(node, scope);
      case "step": {
        const before = Number(await expr(node.left, scope)), after = before + (node.op === "++" ? 1 : -1);
        await store(node.left, after, scope);
        return node.prefix ? after : before;
      }
      case "new": {
        if (!["Set", "Map", "Error"].includes(node.fn.name)) throw new ScriptError("new " + node.fn.name + " is not available in agent programs", node.line);
        return call(read(scope, node.fn.name, node.line), await values(node.args, scope), node.line);
      }
      default: throw new ScriptError("Unsupported expression", node.line);
    }
  }
  async function truth(node, scope) {
    const value = await expr(node, scope);
    if (value instanceof Pending) throw new ScriptError("The condition is a result that is not awaited", node.line);
    return !!value;
  }
  async function unary(node, scope) {
    if (node.op === "typeof") {
      if (node.value.t === "id" && !find(scope, node.value.name) && !Object.hasOwn(globals, node.value.name)) return "undefined";
      const v = await expr(node.value, scope);
      return callable(v) ? "function" : typeof v;
    }
    if (node.op === "!") return !(await truth(node.value, scope));
    const v = await expr(node.value, scope);
    return node.op === "-" ? -Number(v) : Number(v);
  }
  async function callNode(node, scope) {
    if (node.fn.t === "get") {
      const of = await chain(node.fn.of, scope);
      if (of === SKIP || (node.fn.optional && of == null)) return SKIP;
      const key = await expr(node.fn.key, scope), own = member(of, key, node.fn.line);
      if (own == null && node.optional) return SKIP;
      const list = await values(node.args, scope);
      return own !== undefined || plain(of) ? call(own, list, node.line) : method(of, text(key), list, node.line);
    }
    const fn = await chain(node.fn, scope);
    if (fn === SKIP || (node.optional && fn == null)) return SKIP;
    return call(fn, await values(node.args, scope), node.line);
  }
  async function store(left, value, scope) {
    if (left.t === "id") {
      const slot = find(scope, left.name);
      if (!slot) throw new ScriptError(left.name + " is not defined", left.line);
      if (slot.fixed) throw new ScriptError(left.name + " is a const and cannot change", left.line);
      slot.value = value;
      return value;
    }
    return write(await expr(left.of, scope), await expr(left.key, scope), value, left.line);
  }
  async function assign(node, scope) {
    if (node.op === "=") return store(node.left, await expr(node.right, scope), scope);
    const before = await expr(node.left, scope), op = node.op.slice(0, -1);
    if (op === "??" ? before != null : op === "||" ? before : op === "&&" ? !before : false) return before;
    const right = await expr(node.right, scope);
    return store(node.left, op === "??" || op === "||" || op === "&&" ? right : operate(op, before, right, node.line), scope);
  }

  // ---- statements: undefined, or how the block ended
  async function block(node, scope) {
    for (const s of node.body) if (s.kind === "function") await bind(scope, s.list[0], undefined, "function");
    for (const s of node.body) {
      if (s.kind === "function") continue;
      const end = await exec(s, scope);
      if (end) return end;
    }
  }
  async function body(node, scope) { // one round of a loop: null to go on
    const end = await exec(node, scope);
    return !end || end === CONTINUE ? null : end;
  }
  async function exec(node, scope) {
    await tick(node.line);
    switch (node.t) {
      case "block": return block(node, scopeOf(scope));
      case "expr": await expr(node.value, scope); return;
      case "let": for (const d of node.list) await bind(scope, d, undefined, node.kind); return;
      case "return": return { t: "return", value: node.value ? await expr(node.value, scope) : undefined };
      case "break": return BREAK;
      case "continue": return CONTINUE;
      case "if": return (await truth(node.test, scope)) ? exec(node.yes, scopeOf(scope)) : node.no ? exec(node.no, scopeOf(scope)) : undefined;
      case "throw": throw new Thrown(await expr(node.value, scope));
      case "while":
        while (await truth(node.test, scope)) { const end = await body(node.body, scopeOf(scope)); if (end) return end === BREAK ? undefined : end; }
        return;
      case "forof":
        for (const item of listOf(await expr(node.list, scope), node.line)) {
          const round = scopeOf(scope);
          await bind(round, node.target, item, node.kind);
          const end = await body(node.body, round);
          if (end) return end === BREAK ? undefined : end;
        }
        return;
      case "for": {
        let round = scopeOf(scope);
        if (node.init) await exec(node.init, round);
        while (!node.test || (await truth(node.test, round))) {
          const end = await body(node.body, scopeOf(round));
          if (end) return end === BREAK ? undefined : end;
          const next = scopeOf(scope); // a fresh counter per round, for functions made in the loop
          round.names.forEach((slot, name) => next.names.set(name, { ...slot }));
          round = next;
          if (node.step) await expr(node.step, round);
          await tick(node.line);
        }
        return;
      }
      case "try": return attempt(node, scope);
      default: throw new ScriptError("Unsupported statement", node.line);
    }
  }
  async function attempt(node, scope) {
    let end, failed = null;
    try { end = await exec(node.body, scope); }
    catch (error) {
      if (error instanceof Stop) throw error;
      if (!node.handler) failed = error;
      else {
        try {
          const inner = scopeOf(scope);
          if (node.param) await bind(inner, node.param, caught(error), "let");
          end = await exec(node.handler, inner);
        } catch (again) { if (again instanceof Stop) throw again; failed = again; }
      }
    }
    const last = node.last ? await exec(node.last, scope) : undefined;
    if (last) return last;
    if (failed) throw failed;
    return end;
  }

  try {
    const end = await block(parseProgram(code, limits), scopeOf(null));
    let value = end && end.t === "return" ? await settle(end.value) : undefined;
    return report({ ok: true, value: finalValue(value, limits.result) });
  } catch (error) {
    return report({ ok: false, error: { message: finalMessage(error), line: error?.line || null, stopped: error instanceof Stop } });
  } finally {
    stop("The program has ended"); // what it did not await is cancelled
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", cancelled);
  }
}
