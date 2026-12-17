// Multi-turn MCP agent eval against any OpenAI-compatible server (Basalt, llama.cpp, LM Studio, Ollama).
// The agent sees exactly the MCP tool list from server/agent_mcp.mjs; calls run on the real planner in Node,
// previews are auto-confirmed, and each task is graded on the resulting plan.
// Usage: node --import ./bench/agent_eval/register.mjs bench/agent_eval/run_eval.mjs
//          [--base http://127.0.0.1:8080] [--effort low] [--tasks tasks.jsonl] [--only door,move] [--limit N]
//          [--manifest] (put the command parameter table in the system prompt) [--out results-<tag>.jsonl]
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import * as W from "./world.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes("--" + name);
const BASE = opt("base", "http://127.0.0.1:8080");
const EFFORT = opt("effort", "low");
const MAX_TURNS = Number(opt("turns", 12));
const ONLY = opt("only", "") ? new Set(opt("only").split(",")) : null;
const LIMIT = Number(opt("limit", 1e9));
const TAG = opt("tag", EFFORT + (flag("manifest") ? "-manifest" : ""));
const OUT = opt("out", join(import.meta.dirname, `results-${TAG}.jsonl`));
const ROOT = new URL("../../", import.meta.url);

function mcpTools() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [new URL("server/agent_mcp.mjs", ROOT).pathname.replace(/^\/(\w:)/, "$1")], { stdio: ["pipe", "pipe", "inherit"] });
    let buf = "";
    p.stdout.on("data", (d) => { buf += d; const line = buf.split("\n").find((l) => l.includes('"tools"')); if (line) { p.kill(); resolve(JSON.parse(line).result.tools); } });
    p.on("error", reject);
    p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n");
  });
}
const tools = (await mcpTools()).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
const model = (await (await fetch(BASE + "/v1/models")).json()).data[0].id;
const { plannerCommandManifest } = await import(new URL("js/commands/index.js", ROOT).href);

const SYSTEM = [
  "You are an assistant connected to ModelForge, a home floor-plan editor, through MCP tools.",
  "Read the plan with tools before acting when you need ids or positions. Change the plan only through preview_model_command or preview_item_snap; in this session every preview is confirmed by the user and applied at once (the result says applied: true).",
  "Units are cm. When the request is done, reply with one short sentence and no tool call.",
  flag("manifest") ? "Command parameters: " + JSON.stringify(plannerCommandManifest().map((c) => ({ id: c.id, parameters: c.parameters }))) : "",
].filter(Boolean).join("\n");

const near = (a, b, tol) => Number.isFinite(Number(a)) && Math.abs(Number(a) - b) <= tol;

function grade(task, before, log) {
  const S = W.S, e = task.expect;
  const applied = log.filter((l) => l.preview && l.applied);
  if (task.family === "rebuild") {
    const attempts = log.filter((l) => l.preview && l.args && l.args.commandId === "room.create").map((l) => ({ ...l.args.params, applied: l.applied }));
    let matched = 0, named = 0;
    const used = new Set();
    for (const t of e.rooms) {
      const i = attempts.findIndex((a, k) => !used.has(k) && a.applied && a.from && a.to &&
        near(Math.min(a.from.x, a.to.x), t.from.x, 3) && near(Math.min(a.from.z, a.to.z), t.from.z, 3) &&
        near(Math.max(a.from.x, a.to.x), t.to.x, 3) && near(Math.max(a.from.z, a.to.z), t.to.z, 3));
      if (i < 0) continue;
      used.add(i); matched++;
      if (String(attempts[i].name || "").trim().toLowerCase() === t.name.toLowerCase()) named++;
    }
    const extra = attempts.filter((a, k) => a.applied && !used.has(k)).length;
    return { pass: matched === e.rooms.length && named === e.rooms.length && extra === 0, score: (matched + named) / (2 * e.rooms.length), detail: { matched, named, of: e.rooms.length, extra } };
  }
  if (task.family === "door" || task.family === "window") {
    const fresh = S.openings.filter((o) => !before.openings.some((b) => b.id === o.id));
    const hit = fresh.find((o) => String(o.wall) === String(e.wallId) && o.type === e.type && near(o.s, e.s, e.tolS) && near(o.width, e.width, 1));
    return { pass: !!hit && fresh.length === 1, score: hit ? 1 : 0, detail: { added: fresh.map((o) => ({ wall: o.wall, type: o.type, s: o.s, width: o.width })) } };
  }
  if (task.family === "move") {
    const it = S.items.find((i) => String(i.id) === String(e.itemId));
    const others = S.items.filter((i) => String(i.id) !== String(e.itemId));
    const othersSame = others.every((i) => { const b = before.items.find((x) => x.id === i.id); return b && b.x === i.x && b.z === i.z; }) && others.length === before.items.length - 1;
    const ok = it && near(it.x, e.x, e.tol) && near(it.z, e.z, e.tol);
    return { pass: !!ok && othersSame, score: ok ? 1 : 0, detail: { at: it && { x: it.x, z: it.z }, want: { x: e.x, z: e.z }, othersSame } };
  }
  if (task.family === "duplicate" || task.family === "place") {
    const fresh = S.items.filter((i) => !before.items.some((b) => b.id === i.id));
    const hit = fresh.find((i) => i.type === e.type && near(i.x, e.x, e.tol) && near(i.z, e.z, e.tol));
    return { pass: !!hit && fresh.length === 1, score: hit ? 1 : 0, detail: { added: fresh.map((i) => ({ type: i.type, x: i.x, z: i.z })), want: e } };
  }
  return { pass: false, score: 0, detail: "unknown family", applied: applied.length };
}

async function chat(messages) {
  const res = await fetch(BASE + "/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, tools, reasoning_effort: EFFORT, max_tokens: 6144, temperature: 1.0, top_p: 0.95 }),
  });
  const body = await res.json();
  if (!res.ok || !body.choices) throw new Error("server: " + JSON.stringify(body).slice(0, 300));
  return body;
}

const tasks = readFileSync(opt("tasks", join(import.meta.dirname, "tasks.jsonl")), "utf8").trim().split("\n").map(JSON.parse)
  .filter((t) => !ONLY || ONLY.has(t.family)).slice(0, LIMIT);
writeFileSync(OUT, "");
const totals = {};
for (const task of tasks) {
  W.setup(task);
  const before = W.snapshot();
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: task.prompt }];
  const log = [];
  let turns = 0, tokens = 0, error = null;
  const t0 = performance.now();
  try {
    for (; turns < MAX_TURNS; turns++) {
      const body = await chat(messages);
      tokens += body.usage ? body.usage.completion_tokens : 0;
      const msg = body.choices[0].message;
      const calls = msg.tool_calls || [];
      messages.push({ role: "assistant", content: msg.content || "", ...(calls.length ? { tool_calls: calls } : {}) });
      if (!calls.length) break;
      for (const c of calls) {
        let args;
        try { args = JSON.parse(c.function.arguments || "{}"); } catch { args = null; }
        const result = args == null ? { ok: false, reason: "INVALID_JSON_ARGUMENTS" } : W.callTool(c.function.name, args, log);
        let text = JSON.stringify(result);
        if (text.length > 24000) text = text.slice(0, 24000) + "…(truncated)";
        messages.push({ role: "tool", tool_call_id: c.id, content: text });
      }
    }
  } catch (err) { error = String(err.message || err); }
  const g = error ? { pass: false, score: 0, detail: error } : grade(task, before, log);
  const secs = (performance.now() - t0) / 1000;
  const row = { id: task.id, family: task.family, pass: g.pass, score: g.score, turns, tokens, secs: +secs.toFixed(1), calls: log.map((l) => l.name + (l.args && l.args.commandId ? ":" + l.args.commandId : "") + (l.preview ? (l.applied ? "+" : "!" + (l.reason || "")) : "")), detail: g.detail, error, messages };
  appendFileSync(OUT, JSON.stringify(row) + "\n");
  const f = (totals[task.family] ||= { n: 0, pass: 0, score: 0, secs: 0 });
  f.n++; f.pass += g.pass ? 1 : 0; f.score += g.score; f.secs += secs;
  console.log(`${g.pass ? "PASS" : "FAIL"} ${task.id.padEnd(26)} ${secs.toFixed(1).padStart(5)}s turns=${turns} ${row.calls.join(" ")}${g.pass ? "" : "  " + JSON.stringify(g.detail).slice(0, 220)}`);
}
console.log(`\nmodel=${model} effort=${EFFORT}${flag("manifest") ? " +manifest" : ""}`);
let N = 0, P = 0;
for (const [fam, f] of Object.entries(totals)) { N += f.n; P += f.pass; console.log(`${fam.padEnd(10)} ${f.pass}/${f.n} pass  score ${(f.score / f.n).toFixed(2)}  avg ${(f.secs / f.n).toFixed(1)}s`); }
console.log(`TOTAL      ${P}/${N} (${(100 * P / N).toFixed(0)}%)  -> ${OUT}`);
