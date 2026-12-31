/* A module that waits while it loads makes its worker lose the first message:
   the handler is set only after the wait. The app sends one message and waits
   for the answer, so the tool then does nothing at all. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";

const root = resolve(import.meta.dirname, "../js");
const read = file => readFileSync(file, "utf8");
const IMPORTS = /^\s*(?:import|export)\s[^;]*?from\s*["'](\.[^"']+)["']|^\s*import\s*["'](\.[^"']+)["']/gm;

function graph(entry) {
  const seen = new Set(), queue = [entry];
  for (const file of queue) {
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    for (const m of read(file).matchAll(IMPORTS)) queue.push(join(dirname(file), m[1] || m[2]));
  }
  return [...seen];
}

test("no worker waits while loading, except the language file, which skips it there", () => {
  const workers = new Set();
  for (const name of readdirSync(root, { recursive: true }).filter(f => f.endsWith(".js"))) {
    const file = join(root, name);
    for (const m of read(file).matchAll(/new Worker\(\s*new URL\(\s*["'](\.[^"']+)["']/g)) workers.add(join(dirname(file), m[1]));
  }
  assert.ok(workers.size >= 5);
  for (const worker of workers) for (const file of graph(worker)) {
    const waits = read(file).split("\n").filter(line => /^(?:(?:export\s+)?(?:const|let|var)\s[^=]*=\s*)?(?:else\s+)?await\b/.test(line));
    if (file === join(root, "i18n.js")) assert.deepEqual(waits.map(l => l.trim()), ["else await loadLang(lang);"]);
    else assert.deepEqual(waits, [], `${file} in ${worker}`);
  }
});

test("the language file answers in a worker without its texts", async () => {
  const code = `globalThis.WorkerGlobalScope = Object;
    import(${JSON.stringify(new URL("../js/i18n.js", import.meta.url).href)}).then(m =>
      require("node:worker_threads").parentPort.postMessage(typeof m.t("save")));`;
  const worker = new Worker(code, { eval: true });
  assert.equal(await new Promise((ok, no) => worker.once("message", ok).once("error", no)), "string");
  await worker.terminate();
});
