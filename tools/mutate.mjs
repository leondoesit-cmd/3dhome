import { spawn, spawnSync } from "node:child_process";
import { closeSync, fsyncSync, ftruncateSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "../vendor/acorn/acorn.mjs";

const usage = "Usage: node tools/mutate.mjs --file <source> --tests <test> [<test> ...] [--max <count>] [--timeout <seconds>] [--json <new-file>]";
const operators = new Map(Object.entries({
  "===": "!==", "!==": "===", "<": "<=", "<=": "<", ">": ">=", ">=": ">",
  "&&": "||", "||": "&&", "+": "-", "-": "+",
}));
const backupMarker = "\0ModelForge mutation backup\n";
const retryWait = new Int32Array(new SharedArrayBuffer(4));

export function generateMutants(source) {
  const tokens = [];
  const tree = parse(source, {
    ecmaVersion: "latest", sourceType: "module", locations: true, onToken: tokens, preserveParens: true,
  });
  const tokenAt = new Map(tokens.map((token, index) => [token.start, index]));
  const lines = source.split(/\r\n?|[\n\u2028\u2029]/);
  const mutants = [];
  function add(start, end, mutated, replacement = mutated) {
    // Acorn offsets are UTF-16 indices, as are String#slice offsets.
    const { line, column } = tokens[tokenAt.get(start)].loc.start;
    mutants.push({
      start, end, line, column: column + 1, original: source.slice(start, end),
      mutated, sourceLine: lines[line - 1], replacement,
    });
  }
  function visit(node, parent) {
    if ((node.type === "BinaryExpression" || node.type === "LogicalExpression") && operators.has(node.operator)) {
      const right = tokenAt.get(node.right.start);
      const token = tokens[right - 1];
      const mutated = operators.get(node.operator);
      // Keep adjacent unary operators from becoming ++ or --.
      const before = source[token.start - 1] === mutated ? " " : "";
      const after = source[token.end] === mutated ? " " : "";
      add(token.start, token.end, mutated, before + mutated + after);
    } else if (node.type === "Literal" && typeof node.value === "boolean") {
      add(node.start, node.end, String(!node.value));
    } else if (node.type === "Literal" && typeof node.value === "number") {
      const isIndex = parent.type === "MemberExpression" && parent.property === node;
      const value = node.value + 1;
      if (!(isIndex && (node.value === 0 || node.value === 1)) && value !== node.value) {
        const mutated = String(value);
        const after = source[node.end] === "." && /^\d+$/.test(mutated) ? " " : "";
        add(node.start, node.end, mutated, mutated + after);
      }
    } else if (node.type === "UnaryExpression" && node.operator === "!") {
      add(node.start, node.start + 1, "", " ");
    } else if (node.type === "ReturnStatement" && node.argument) {
      const { start, end } = node.argument;
      if (source.slice(start, end) !== "undefined") {
        add(start, end, "undefined", start === node.start + "return".length ? " undefined" : "undefined");
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) visit(child, node);
      } else if (value?.type) visit(value, node);
    }
  }
  visit(tree);
  return mutants.sort((a, b) => a.start - b.start || b.end - a.end);
}

function fileInfo(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1)) {
    throw new Error(`Expected a regular file with no other links at ${path}`);
  }
  return info;
}

function writeTarget(fd, contents) {
  const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
  for (let attempt = 0; ; attempt++) {
    try {
      let written = 0;
      while (written < bytes.length) {
        written += writeSync(fd, bytes, written, bytes.length - written, written);
      }
      ftruncateSync(fd, bytes.length);
      fsyncSync(fd);
      return;
    } catch (error) {
      // Windows scanners can briefly hold a file after a test process exits.
      if (process.platform !== "win32" || attempt === 20 ||
          !["UNKNOWN", "EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error;
      Atomics.wait(retryWait, 0, 0, 50);
    }
  }
}

function restorePrevious(target, backup) {
  if (!fileInfo(backup)) return;
  let contents = readFileSync(backup);
  if (!contents.length) throw new Error(`Empty recovery file: ${backup}`);
  if (contents[0] === 0) {
    const record = contents.toString("utf8");
    if (!record.startsWith(backupMarker)) throw new Error(`Incomplete recovery file: ${backup}`);
    const { pid, original } = JSON.parse(record.slice(backupMarker.length));
    if (!Number.isSafeInteger(pid) || pid < 1 || typeof original !== "string") {
      throw new Error(`Invalid recovery file: ${backup}`);
    }
    try {
      process.kill(pid, 0);
      throw new Error(`Mutation runner ${pid} still owns ${backup}`);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    contents = Buffer.from(original);
  } else {
    // Also accept a plain source backup, such as one copied by hand.
    const source = contents.toString("utf8");
    if (!Buffer.from(source).equals(contents)) throw new Error(`Invalid UTF-8 recovery file: ${backup}`);
    parse(source, { ecmaVersion: "latest", sourceType: "module" });
  }
  const fd = openSync(target, fileInfo(target) ? "r+" : "wx");
  try {
    writeTarget(fd, contents);
  } finally {
    closeSync(fd);
  }
  unlinkSync(backup);
  console.log(`Restored ${target} from ${backup}`);
}

function createBackup(backup, source) {
  const fd = openSync(backup, "wx");
  try {
    writeFileSync(fd, backupMarker + JSON.stringify({ pid: process.pid, original: source }));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function killTests(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    // Node's test runner creates a worker process for each test file.
    const result = spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore", windowsHide: true, timeout: 3000,
    });
    if (result.status !== 0) child.kill("SIGKILL");
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

function runTests(tests, timeout, capture, setChild) {
  return new Promise((accept, reject) => {
    const env = { ...process.env };
    // A runner launched from a test worker must start a fresh test context.
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, ["--test", "--", ...tests], {
      env,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "ignore",
    });
    setChild(child);
    let output = "", timedOut = false;
    if (capture) {
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (data) => { output = (output + data).slice(-16000); });
      }
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killTests(child);
    }, timeout);
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      setChild(null);
      accept({ passed: code === 0 && !timedOut, timedOut, output });
    });
  });
}

function argumentsFor(args) {
  const options = { tests: [], max: Infinity, timeout: 60000 };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    const value = args[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}\n${usage}`);
    if (flag === "--tests") {
      options.tests.push(resolve(value));
      while (args[i + 1] && !args[i + 1].startsWith("--")) options.tests.push(resolve(args[++i]));
    } else if (flag === "--file" || flag === "--json") {
      options[flag.slice(2)] = resolve(value);
    } else if (flag === "--max" || flag === "--timeout") {
      const number = Number(value) * (flag === "--timeout" ? 1000 : 1);
      if (!Number.isSafeInteger(number) || number < 1 || (flag === "--timeout" && number > 2147483647)) {
        throw new Error(`Invalid value for ${flag}: ${value}`);
      }
      options[flag.slice(2)] = number;
    } else {
      throw new Error(`Unknown option ${flag}\n${usage}`);
    }
  }
  if (!options.file || !options.tests.length) throw new Error(usage);
  return options;
}

async function measure(options) {
  const { file, tests, max, timeout, json } = options;
  const backup = file + ".mutate-backup";
  console.log(`Restore path: ${backup} -> ${file}`);
  restorePrevious(file, backup);
  fileInfo(file);
  const original = readFileSync(file);
  const source = original.toString("utf8");
  if (!Buffer.from(source).equals(original)) throw new Error(`Expected UTF-8 source at ${file}`);
  const mutants = generateMutants(source);
  const selected = mutants.slice(0, max);
  const results = [];
  let child = null, fd = null, dirty = false, ownsBackup = false;
  const setChild = (running) => { child = running; };
  function restore() {
    if (dirty) {
      writeTarget(fd, original);
      dirty = false;
    }
    if (fd !== null) {
      closeSync(fd);
      fd = null;
    }
    if (ownsBackup) {
      unlinkSync(backup);
      ownsBackup = false;
    }
  }
  const signals = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
  const handlers = Object.entries(signals).map(([signal, code]) => [signal, () => process.exit(code)]);
  function onExit() {
    try {
      killTests(child);
    } finally {
      try {
        restore();
      } catch (error) {
        console.error(`Restore failed. Recovery file: ${backup}\n${error.message}`);
        process.exitCode = 1;
      }
    }
  }
  process.once("exit", onExit);
  for (const [signal, handler] of handlers) process.once(signal, handler);
  try {
    createBackup(backup, source);
    ownsBackup = true;
    // Check while the backup exists so aliases of its path are caught, too.
    if (json && lstatSync(json, { throwIfNoEntry: false })) {
      throw new Error(`JSON report must be a new file outside the recovery path: ${json}`);
    }
    fileInfo(file);
    fd = openSync(file, "r+");
    if (!readFileSync(fd).equals(original)) throw new Error(`Target changed while starting: ${file}`);
    console.log(`Running baseline and ${selected.length} of ${mutants.length} mutants`);
    const baseline = await runTests(tests, Math.max(timeout, 60000), true, setChild);
    if (!baseline.passed) {
      throw new Error(`Baseline tests ${baseline.timedOut ? "timed out" : "failed"}:\n${baseline.output}`);
    }
    for (const { start, end, replacement, ...details } of selected) {
      dirty = true;
      try {
        writeTarget(fd, source.slice(0, start) + replacement + source.slice(end));
        const result = await runTests(tests, timeout, false, setChild);
        results.push({ ...details, status: result.passed ? "survived" : "killed", timedOut: result.timedOut });
      } finally {
        writeTarget(fd, original);
        dirty = false;
      }
      if (results.length % 10 === 0 && results.length < selected.length) {
        console.log(`Ran ${results.length}/${selected.length} mutants`);
      }
    }
  } finally {
    restore();
    process.off("exit", onExit);
    for (const [signal, handler] of handlers) process.off(signal, handler);
  }
  return { results, generated: mutants.length };
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  const options = argumentsFor(args);
  const { results, generated } = await measure(options);
  const survivors = results.filter((result) => result.status === "survived");
  const total = results.length;
  const killed = total - survivors.length;
  const timeouts = results.filter((result) => result.timedOut).length;
  const score = total ? killed / total : null;
  for (const mutant of survivors) {
    console.log(`${mutant.line}:${mutant.column} ${JSON.stringify(mutant.original)} -> ${JSON.stringify(mutant.mutated)}\n  ${mutant.sourceLine}`);
  }
  console.log(`Score: ${killed}/${total} (${score === null ? "n/a" : (score * 100).toFixed(1) + "%"}) killed, ${survivors.length} survived, ${timeouts} timed out`);
  if (options.json) {
    const report = { file: options.file, generated, total, killed, timeouts, score, survivors, results };
    writeFileSync(options.json, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  }
}

if (import.meta.main ?? (process.argv[1] && import.meta.filename === resolve(process.argv[1]))) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
