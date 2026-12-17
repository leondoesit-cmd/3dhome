import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { generateMutants } from "../tools/mutate.mjs";
import { parse } from "../vendor/acorn/acorn.mjs";

const tool = fileURLToPath(new URL("../tools/mutate.mjs", import.meta.url));
const testImports = 'import test from "node:test";\nimport assert from "node:assert/strict";\n';

function fixture(t, source, tests) {
  const dir = mkdtempSync(join(tmpdir(), "modelforge-mutate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "fixture.mjs");
  const backup = file + ".mutate-backup";
  const testsPath = join(dir, "fixture.test.mjs");
  const json = join(dir, "report.json");
  writeFileSync(file, source);
  writeFileSync(testsPath, testImports + tests);
  const args = [tool, "--file", file, "--tests", testsPath];
  return {
    dir, file, backup, json, args,
    run: (...extra) => spawnSync(process.execPath, [...args, ...extra], { encoding: "utf8", timeout: 45000 }),
    assertRestored() {
      assert.deepEqual(readFileSync(file), Buffer.from(source));
      assert.equal(existsSync(backup), false);
    },
  };
}

test("Acorn generates each requested mutation at its token or return expression", () => {
  const source = [
    "// true === false is only a comment",
    'const text = "9 > 2";',
    "function run(x, y, list) {",
    "  if (x === y || x !== y && x < y && x <= y && x > y && x >= y) x = x+-y;",
    "  if (!true) x = x-+y;",
    "  return(x + 2);",
    "}",
    "const values = [false, list[0], list[1], list[2], 0];",
  ].join("\r\n");
  const mutants = generateMutants(source);
  assert.deepEqual(mutants.map(({ original, mutated }) => [original, mutated]), [
    ["===", "!=="], ["||", "&&"], ["!==", "==="], ["&&", "||"], ["<", "<="],
    ["&&", "||"], ["<=", "<"], ["&&", "||"], [">", ">="], ["&&", "||"], [">=", ">"], ["+", "-"],
    ["!", ""], ["true", "false"], ["-", "+"], ["(x + 2)", "undefined"], ["+", "-"], ["2", "3"],
    ["false", "true"], ["2", "3"], ["0", "1"],
  ]);
  for (const { start, end, line, column, original, replacement, sourceLine } of mutants) {
    assert.equal(source.slice(start, end), original);
    assert.equal(sourceLine, source.split("\r\n")[line - 1]);
    assert.ok(sourceLine.startsWith(original, column - 1));
    const mutated = source.slice(0, start) + replacement + source.slice(end);
    assert.doesNotThrow(() => parse(mutated, { ecmaVersion: "latest", sourceType: "module" }));
  }
});

test("the CLI reports kills and survivors and restores exact bytes", (t) => {
  const script = fixture(t,
    "\uFEFF// Café\r\nexport function increment(n) { return n + 2; }\r\nexport const untested = false;\r\n",
    'import { increment } from "./fixture.mjs";\ntest("increment", () => assert.equal(increment(3), 5));\n');
  const run = script.run("--json", script.json);
  assert.equal(run.status, 0, run.stderr);
  script.assertRestored();
  assert.ok(run.stdout.includes(script.backup));
  assert.match(run.stdout, /Score: 3\/4/);
  const { killed, total, score, survivors, results } = JSON.parse(readFileSync(script.json, "utf8"));
  assert.deepEqual([killed, total, score], [3, 4, 0.75]);
  assert.deepEqual(results.map((mutant) => mutant.status), ["killed", "killed", "killed", "survived"]);
  assert.deepEqual(survivors, [{
    line: 3, column: 25, original: "false", mutated: "true", sourceLine: "export const untested = false;",
    status: "survived", timedOut: false,
  }]);
});

test("a timed-out mutant is killed and its file is restored", (t) => {
  const script = fixture(t, "export const hang = false;\n",
    'import { hang } from "./fixture.mjs";\nimport { writeFileSync } from "node:fs";\n' +
    'test("returns", () => { if (hang) writeFileSync(new URL("started", import.meta.url), ""); while (hang) {} });\n');
  const run = script.run("--timeout", "8", "--json", script.json);
  assert.equal(run.status, 0, run.stderr);
  script.assertRestored();
  assert.equal(existsSync(join(script.dir, "started")), true);
  const { killed, total, timeouts, survivors } = JSON.parse(readFileSync(script.json, "utf8"));
  assert.deepEqual([killed, total, timeouts], [1, 1, 1]);
  assert.deepEqual(survivors, []);
});

test("an interrupted run leaves recoverable bytes and the next run restores them before its baseline", async (t) => {
  const original = "export const changed = false;\n";
  const script = fixture(t, original, [
    'import { changed } from "./fixture.mjs";',
    'test("original flag", async () => {',
    '  if (changed) await new Promise((resolve) => setTimeout(resolve, 1200));',
    '  assert.equal(changed, false);',
    '});',
  ].join("\n"));
  const runner = spawn(process.execPath, script.args, { stdio: "ignore" });
  const closed = once(runner, "close");
  t.after(async () => {
    if (runner.exitCode === null && runner.signalCode === null) runner.kill("SIGKILL");
    await closed;
  });
  const deadline = Date.now() + 30000;
  while (readFileSync(script.file, "utf8") !== original.replace("false", "true")) {
    assert.equal(runner.exitCode, null);
    assert.ok(Date.now() < deadline, "waited for the mutation to be written");
    await delay(10);
  }
  assert.equal(existsSync(script.backup), true);
  assert.ok(runner.kill("SIGKILL"));
  await closed;
  assert.equal(existsSync(script.backup), true);
  const run = script.run("--max", "1");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Restored .* from .*\.mutate-backup/);
  assert.match(run.stdout, /Score: 1\/1/);
  script.assertRestored();
});

test("the CLI refuses an unusable recovery path and leaves the source alone", (t) => {
  const original = "export const changed = false;\n";
  const script = fixture(t, original, 'test("passes", () => {});\n');
  mkdirSync(script.backup);
  const run = script.run();
  assert.equal(run.status, 1);
  assert.ok(run.stderr.includes(script.backup));
  assert.deepEqual(readFileSync(script.file), Buffer.from(original));
  assert.equal(existsSync(script.backup), true);
});

test("a JSON report cannot overwrite the recovery path, even with no mutants", (t) => {
  const script = fixture(t, 'export const value = "unchanged";\n', 'test("passes", () => {});\n');
  const run = script.run("--json", script.backup);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /JSON report must be a new file outside the recovery path/);
  script.assertRestored();
});
