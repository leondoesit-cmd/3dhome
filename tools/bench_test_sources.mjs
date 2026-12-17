#!/usr/bin/env node
// node tools/bench_test_sources.mjs          # five fresh-process batches per mode
// node tools/bench_test_sources.mjs --verify # byte-compare statically collected lookups
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelerFunctionText, modelerFunctionTexts, modelerSource } from '../tests/helpers/modeler_source.mjs';
import { parseSource, sourceFunctionText } from '../tests/helpers/source_function.mjs';

const tests = new URL('../tests/', import.meta.url);
const self = fileURLToPath(import.meta.url);
// Fixed sample of CAD editor readers found by searching for sourceFunctionText(.
const sample = [
  'agent_check_parameters', 'assembly_configurations', 'assembly_document_units',
  'assembly_drawing_notes', 'assembly_fit', 'assembly_mass_card', 'assembly_mobility_status',
  'assembly_placement_fields', 'assembly_placement_units', 'assembly_pose_preview',
  'assembly_print_ui', 'assembly_save_copy_open', 'assembly_selection_work',
  'assembly_tree_toolbox_bodies', 'cabinet_model_parameters', 'cad_small_sketch',
  'cad_worker_status', 'center_rectangle_form', 'centerline_tool', 'coach_pending_topology',
  'component_configuration_restore', 'component_edit', 'concentric_axis_direction',
  'context_return_command_cleanup', 'cursor_entry_extras', 'drawing_batch_publication',
  'exact_display_publication', 'modeler_library_search', 'modeler_selection_grammar', 'woken_snap',
].map(name => name + '.test.mjs');

function walk(node, ancestors, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, ancestors);
  ancestors.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(child => walk(child, ancestors, visit));
    else walk(value, ancestors, visit);
  }
  ancestors.pop();
}

function literalString(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
}

function directSource(node) {
  return node?.type === 'CallExpression' && node.callee.name === 'modelerSource';
}

function constInitializer(node, ancestors, bindings) {
  if (node?.type !== 'Identifier') return node;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const scope = bindings.get(ancestors[i]);
    if (scope?.has(node.name)) return scope.get(node.name);
  }
}

function literalArray(node) {
  if (node?.type !== 'ArrayExpression') return [];
  const values = node.elements.map(literalString);
  return values.every(value => value !== undefined) ? values : [];
}

function mappedNames(node, ancestors, bindings, calls) {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const map = ancestors[i];
    if (map.type !== 'CallExpression' || map.callee.property?.name !== 'map') continue;
    if (map.arguments[0] !== ancestors[i + 1] || map.arguments[0].params?.[0]?.name !== node?.name) continue;
    const parentScopes = ancestors.slice(0, i);
    const list = constInitializer(map.callee.object, parentScopes, bindings);
    const names = literalArray(list);
    if (names.length) return names;
    return wrapperNames(map.callee.object, parentScopes, bindings, calls, true);
  }
  return [];
}

function wrapperNames(arg, ancestors, bindings, calls, expectsList = false) {
  if (arg?.type !== 'Identifier') return [];
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const fn = ancestors[i];
    const param = fn.params?.findIndex(node => (node.name ?? node.argument?.name) === arg.name) ?? -1;
    if (param < 0) continue;
    const parent = ancestors[i - 1];
    const wrapper = fn.id?.name ?? (parent.type === 'VariableDeclarator' ? parent.id.name : undefined);
    if (!wrapper) return [];
    const scope = ancestors.slice(0, i).findLast(node => node.type === 'BlockStatement' || node.type === 'Program');
    return calls.flatMap(([call, parents]) => {
      if (call.callee.name !== wrapper || !parents.includes(scope)) return [];
      const resolve = node => constInitializer(node, parents, bindings);
      if (fn.params[param].type === 'RestElement') {
        return call.arguments.slice(param).map(node => literalString(resolve(node))).filter(value => value !== undefined);
      }
      const argument = resolve(call.arguments[param]);
      if (expectsList) return literalArray(argument);
      const value = literalString(argument);
      return value === undefined ? [] : [value];
    });
  }
  const loop = ancestors.findLast(node => node.type === 'ForOfStatement'
    && node.left.declarations?.[0]?.id.name === arg.name);
  return literalArray(loop?.right);
}

function staticLookups(file) {
  const source = readFileSync(new URL(file, tests), 'utf8');
  const names = new Set();
  const direct = new Set();
  const unresolved = [];
  if (!/\b(?:modelerSource|modelerFunctionTexts?)\b/.test(source)) return { names, direct, unresolved };
  const calls = [];
  const bindings = new Map();
  walk(parseSource(source), [], (node, ancestors) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      const scope = ancestors.findLast(parent => ['Program', 'BlockStatement', 'ForStatement', 'ForOfStatement'].includes(parent.type));
      if (!bindings.has(scope)) bindings.set(scope, new Map());
      bindings.get(scope).set(node.id.name, node.init);
    }
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier') calls.push([node, ancestors.slice()]);
  });
  for (const [call, ancestors] of calls) {
    // Batched form: modelerFunctionTexts(["a", "b"]).
    if (call.callee.name === 'modelerFunctionTexts') {
      const list = literalArray(constInitializer(call.arguments[0], ancestors, bindings));
      if (!list.length) unresolved.push(file + ':' + (source.slice(0, call.start).split('\n').length));
      list.forEach(name => names.add(name));
      continue;
    }
    const indexed = call.callee.name === 'modelerFunctionText';
    if (!indexed && call.callee.name !== 'sourceFunctionText') continue;
    const [first, second] = call.arguments;
    const explicit = directSource(first);
    if (!indexed && !explicit && !directSource(constInitializer(first, ancestors, bindings))) continue;
    const arg = indexed ? first : second;
    const literal = literalString(constInitializer(arg, ancestors, bindings) ?? arg);
    const resolved = literal === undefined ? mappedNames(arg, ancestors, bindings, calls) : [literal];
    if (!resolved.length && !explicit) resolved.push(...wrapperNames(arg, ancestors, bindings, calls));
    if (resolved.length === 0) {
      const location = file + ':' + (source.slice(0, call.start).split('\n').length);
      if (explicit) throw new Error('Unresolved direct lookup at ' + location);
      unresolved.push(location);
    }
    for (const name of resolved) {
      names.add(name);
      if (explicit) direct.add(name);
    }
  }
  return { names, direct, unresolved };
}

function outcome(lookup, name) {
  try {
    return { text: lookup(name) };
  } catch (error) {
    return { error: error.name, message: error.message };
  }
}

function verify() {
  const names = new Set();
  const direct = new Set();
  const unresolved = [];
  let files = 0;
  for (const file of readdirSync(tests, { recursive: true }).filter(file => /\.m?js$/.test(file))) {
    const found = staticLookups(file.replace(/\\/g, '/'));
    if (found.names.size) files++;
    found.names.forEach(name => names.add(name));
    found.direct.forEach(name => direct.add(name));
    unresolved.push(...found.unresolved);
  }
  const source = modelerSource();
  const expected = new Map([...names].map(name => [name, outcome(name => sourceFunctionText(source, name), name)]));
  const present = [...expected].filter(([, result]) => 'text' in result).map(([name]) => name);
  const actual = new Map();
  try {
    modelerFunctionTexts(present).forEach((text, i) => actual.set(present[i], { text }));
  } catch {
    // Fall back to individual lookups to report each failing name.
  }
  const mismatches = [];
  let throws = 0;
  for (const [name, old] of expected) {
    const indexed = actual.get(name) ?? outcome(modelerFunctionText, name);
    if (JSON.stringify(old) !== JSON.stringify(indexed)) {
      mismatches.push(name + ' (' + (old.error ?? 'text') + ' vs ' + (indexed.error ?? 'text') + ')');
    } else if (old.error) throws++;
  }
  console.log(names.size + ' distinct names across ' + files + ' files, including all ' + direct.size
    + ' direct modelerSource() names. ' + throws + ' matching errors, ' + mismatches.length + ' mismatches.');
  if (unresolved.length) console.log('Indirect lookups with computed names outside the static collector:\n' + unresolved.join('\n'));
  for (const mismatch of mismatches) console.error(mismatch);
  if (mismatches.length) process.exitCode = 1;
}

function worker(mode, cacheDir, names) {
  if (mode === 'joined') {
    const source = modelerSource();
    for (const name of names) sourceFunctionText(source, name);
  } else {
    modelerFunctionTexts(names, { cacheDir });
  }
  const { user, system } = process.cpuUsage();
  console.log(JSON.stringify({ cpu: (user + system) / 1000, rss: process.resourceUsage().maxRSS / 1024 }));
}

function runWorker(mode, cacheDir, names) {
  const child = spawnSync(process.execPath, [self, '--worker', mode, cacheDir, JSON.stringify(names)], { encoding: 'utf8' });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(mode + ' worker failed for ' + names.join(', ') + '\n' + child.stderr);
  return JSON.parse(child.stdout);
}

function batch(mode, dir, workload) {
  const start = performance.now();
  let cpu = 0;
  let rss = 0;
  for (const [index, names] of workload.entries()) {
    // Each cold process starts with an empty index, including during a cold batch.
    const cache = mode === 'cold' ? join(dir, 'cold-' + index) : join(dir, 'warm');
    const usage = runWorker(mode, cache, names);
    cpu += usage.cpu;
    rss = Math.max(rss, usage.rss);
  }
  return { wall: performance.now() - start, cpu, rss };
}

function median(values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

function benchmark() {
  const workload = sample.map(file => {
    const { names, unresolved } = staticLookups(file);
    if (!names.size || unresolved.length) throw new Error('Incomplete benchmark workload for ' + file);
    return [...names];
  });
  const dir = mkdtempSync(join(tmpdir(), 'bench-test-sources-'));
  const modes = ['joined', 'cold', 'warm'];
  const results = Object.fromEntries(modes.map(mode => [mode, []]));
  try {
    runWorker('warm', join(dir, 'warm'), [...new Set(workload.flat())]);
    for (let run = 0; run < 5; run++) {
      for (let offset = 0; offset < modes.length; offset++) {
        const mode = modes[(run + offset) % modes.length];
        const cacheRoot = mode === 'cold' ? join(dir, 'run-' + run) : dir;
        results[mode].push(batch(mode, cacheRoot, workload));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('Medians of five batches, ' + sample.length + ' fresh Node processes and '
    + workload.flat().length + ' lookups per batch');
  console.table(Object.fromEntries(modes.map(mode => [mode, {
    'Wall (ms)': median(results[mode].map(run => run.wall)).toFixed(1),
    'Total CPU (ms)': median(results[mode].map(run => run.cpu)).toFixed(1),
    'Peak child RSS (MiB)': median(results[mode].map(run => run.rss)).toFixed(1),
  }])));
}

const [mode, workerMode, cacheDir, names] = process.argv.slice(2);
if (mode === '--worker') worker(workerMode, cacheDir, JSON.parse(names));
else if (mode === '--verify') verify();
else if (mode === undefined) benchmark();
else throw new Error('Unknown argument ' + mode);
