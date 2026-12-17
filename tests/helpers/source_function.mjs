import { parse } from '../../vendor/acorn/acorn.mjs';

const parsed = new Map();

export function parseSource(source) {
  return parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
}

export function visitSourceNodes(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node) === false) return;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(child => visitSourceNodes(child, visit));
    else if (value && typeof value === 'object') visitSourceNodes(value, visit);
  }
}

export function functionDeclarationRanges(ast) {
  const functions = new Map();
  visitSourceNodes(ast, node => {
    if (node.type !== 'FunctionDeclaration' || !node.id) return;
    const matches = functions.get(node.id.name) || [];
    matches.push([node.start, node.end]);
    functions.set(node.id.name, matches);
  });
  return functions;
}

export function missingOrAmbiguousFunction(name, count) {
  return new Error(`Expected one function ${name}, found ${count}`);
}

// Read the declaration itself rather than depending on indentation or line endings.
export function sourceFunctionText(source, name) {
  let functions = parsed.get(source);
  if (!functions) {
    functions = functionDeclarationRanges(parseSource(source));
    parsed.set(source, functions);
  }
  const matches = functions.get(name) || [];
  if (matches.length !== 1) throw missingOrAmbiguousFunction(name, matches.length);
  return source.slice(...matches[0]);
}

// Split modules write their host module's top-level state through generated
// `set_<name>(value)` setters that live in the host module. Source evaluated in a
// sandbox (new Function / vm) has no such setter, so declare one per call: function
// declarations hoist, and <name> resolves to whatever the sandbox provides (a prelude
// var, a Function parameter or a vm context property).
export function withSetters(code) {
  const declared = new Set([...code.matchAll(/\bfunction\s+set_([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  const names = new Set();
  for (const m of code.matchAll(/\bset_([A-Za-z_$][\w$]*)\(/g)) if (!declared.has(m[1])) names.add(m[1]);
  if (!names.size) return code;
  return `${code}\n${[...names].map(n => `function set_${n}(value) { return ${n} = value; }`).join('\n')}\n`;
}

// The history block as one runnable text, the way it read in one piece before the
// split: `const H = createHistory({...});`, the save-session state and the helpers over
// it. { snapshots: true } puts the snapshot codec and snapDoc in front.
export function documentHistoryText(source, { snapshots = false } = {}) {
  const at = source.indexOf('const H = createHistory({');
  const history = source.slice(at, source.indexOf('\n});', at) + 4);
  const state = /const assemblySaveSessions = [^;]*;\s*let partHistoryMarker = [^;]*;/.exec(source)[0];
  const helpers = ['assemblySaveSession', 'activeHistoryMarker', 'residentDirtyState', 'hasResidentEdits']
    .map(name => sourceFunctionText(source, name));
  const codec = snapshots ? `${/const historySnapshots = [^;]*;/.exec(source)[0]}\n${sourceFunctionText(source, 'snapDoc')}\n` : '';
  return [codec + history, state, ...helpers].join('\n');
}
