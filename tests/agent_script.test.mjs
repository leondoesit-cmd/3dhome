import test from "node:test";
import assert from "node:assert/strict";
import { runScript } from "../js/agent/script_run.js";

const run = async (code, o) => runScript(code, o);
const value = async (code, o) => { const r = await run(code, o); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; };
const error = async (code, o) => { const r = await run(code, o); assert.equal(r.ok, false, "should fail: " + JSON.stringify(r.value)); return r.error.message; };

test("a program calls tools, filters what they return and gives back only the result", async () => {
  const tools = { query_objects: async ({ kind }) => ({ ok: true, objects: kind === "items" ? [{ id: 1, w: 90 }, { id: 2, w: 210 }, { id: 3, w: 240 }] : [] }) };
  const r = await run(`
    const { objects } = await tools.query_objects({ kind: "items" });
    const wide = objects.filter((o) => o.w > args.min).map(({ id, w }) => \`\${id}:\${w}\`);
    console.log("seen", objects.length);
    return { wide, total: wide.length };`, { tools, args: { min: 200 } });
  assert.deepEqual(r.value, { wide: ["2:210", "3:240"], total: 2 });
  assert.deepEqual(r.logs, ["seen 3"]);
  assert.deepEqual(r.calls.map((c) => [c.tool, c.ok]), [["query_objects", true]]);
});

test("the language models write", async () => {
  assert.equal(await value("let s = 0; for (let i = 0; i < 5; i++) { if (i === 3) continue; s += i } return s"), 7);
  assert.deepEqual(await value("const f = []; for (let i = 0; i < 3; i++) f.push(() => i); return f.map((g) => g())"), [0, 1, 2]);
  assert.deepEqual(await value("const { a, b: { c = 4 }, ...rest } = { a: 1, b: {}, d: 5, e: 6 }; const [x, , y = 9, ...z] = [1, 2, 3, 4, 5]; return [a, c, rest, x, y, z]"), [1, 4, { d: 5, e: 6 }, 1, 3, [4, 5]]);
  assert.deepEqual(await value("const o = null; return [o?.a.b.c(), o?.[1] ?? 'none', typeof missing, (o || { k: 2 })['k']]"), [null, "none", "undefined", 2]);
  assert.deepEqual(await value("function up(n) { return n < 1 ? [] : [...up(n - 1), n] } return up(4)"), [1, 2, 3, 4]);
  assert.deepEqual(await value("return [3, 1, 2].sort((a, b) => b - a).concat([...new Set([1, 1, 2])])"), [3, 2, 1, 1, 2]);
  assert.deepEqual(await value("return Object.entries({ a: 1, b: 2 }).reduce((sum, [k, v]) => ({ ...sum, [k + k]: v * 2 }), {})"), { aa: 2, bb: 4 });
  assert.equal(await value("try { throw new Error('no') } catch (e) { return e.message } finally { console.log('x') }"), "no");
  assert.equal(await value("let n = 0; while (true) { if (++n > 4) break } return -n ** 1 + 2 * 3 % 4"), -3);
  assert.equal(await value("return `a${[1, 2].map((v) => `<${v}>`).join('}')}b`"), "a<1>}<2>b");
  assert.deepEqual(await value("const m = new Map([['a', 1]]); m.set('b', 2); return [m.size, m.get('b'), [...m.keys()]]"), [2, 2, ["a", "b"]]);
  assert.equal(await value("const שם = 'שולחן'; return שם.length"), 5);
});

test("calls in Promise.all run together, a few at a time", async () => {
  let now = 0, most = 0;
  const tools = { look: async ({ i }) => { most = Math.max(most, ++now); await new Promise((go) => setTimeout(go, 5)); now--; return { i }; } };
  const got = await value("return (await Promise.all(Array.from({ length: 12 }, (_, i) => i).map(async (i) => (await tools.look({ i })).i)))", { tools, limits: { atOnce: 4 } });
  assert.deepEqual(got, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(most, 4);
});

test("nothing outside the program is reachable", async () => {
  for (const code of ["return window", "return globalThis", "return fetch('x')", "return process", "return eval('1')", "return Function('1')"])
    assert.match(await error(code), /not defined/, code);
  for (const code of ["return ({}).constructor", "return [].constructor", "return 'x'.constructor", "return (() => 1).constructor", "return tools.look.constructor", "return ({}).__proto__", "return Math.constructor"])
    assert.equal(await value(code, { tools: { look: async () => 1 } }), null, code);
  assert.match(await error("const o = {}; o['__pro' + 'to__'] = { bad: 1 }; return o"), /reserved/);
  assert.match(await error("Math.max = 1"), /Cannot change/);
  assert.equal(await value("const o = JSON.parse('{\"__proto__\":{\"bad\":1},\"a\":1}'); return o.bad === undefined && o.a"), 1);
  assert.equal({}.bad, undefined);
});

test("a tool gets copies, and so does the program", async () => {
  const live = { list: [1] }, seen = [];
  const tools = { give: async () => live, take: async (a) => { seen.push(a); return null; } };
  await value("const o = await tools.give(); o.list.push(2); await tools.take(o); o.list.push(3)", { tools });
  assert.deepEqual(live, { list: [1] });
  assert.deepEqual(seen, [{ list: [1, 2] }]);
});

test("mistakes come back as a message with a line", async () => {
  const tools = { look: async () => ({ a: 1 }), bad: async () => { throw new Error("no room"); } };
  assert.match(await error("const r = tools.look({});\nreturn r.a", { tools }), /add await \(line 2\)/);
  assert.match(await error("\n\nreturn nope.x"), /nope is not defined \(line 3\)/);
  assert.match(await error("return tools.missing({})", { tools }), /no tool called missing/);
  assert.match(await error("await tools.bad({})", { tools }), /tools\.bad: no room/);
  assert.equal(await value("try { await tools.bad({}) } catch (e) { return e.message }", { tools }), "tools.bad: no room");
  assert.match(await error("const a = 1; a = 2"), /const/);
  assert.match(await error("let a = (1"), /Expected \)/);
  assert.match(await error("class A {}"), /not available/);
  assert.match(await error("return [1].filter(async (x) => false)"), /not awaited/);
});

test("a runaway program is stopped and cannot catch its own stop", async () => {
  assert.match(await error("while (true) { try { while (true) {} } catch (e) {} }", { limits: { steps: 5000 } }), /more than 5000 steps/);
  assert.match(await error("await sleep(5000)", { limits: { timeMs: 30 } }), /ran longer/);
  assert.match(await error("let s = 'ab'; while (true) s += s", { limits: { text: 1000 } }), /too large/);
  assert.match(await error("return 'abc'.repeat(1e9)"), /too large/);
  assert.match(await error("function f() { return f() } return f()"), /too deeply/);
  assert.match(await error("for (let i = 0; i < 9; i++) await tools.look({})", { tools: { look: async () => 1 }, limits: { calls: 5 } }), /more than 5 tool calls/);
  assert.match(await error("return 'x'.repeat(300000)"), /picking the fields/);
});

test("cancelling reaches the tool that is running", async () => {
  const stop = new AbortController();
  let told = false;
  const tools = { slow: (args, { signal }) => new Promise((resolve) => { signal.addEventListener("abort", () => { told = true; resolve(1); }); setTimeout(() => stop.abort(), 5); }) };
  const r = await run("await tools.slow({}); return 1", { tools, signal: stop.signal });
  assert.equal(r.ok, false);
  assert.equal(r.error.stopped, true);
  assert.equal(told, true);
});
