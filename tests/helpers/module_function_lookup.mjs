import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODULE_ROOT, moduleFiles, modulePieceCleaner } from './module_source.mjs';
import {
  functionDeclarationRanges, missingOrAmbiguousFunction, parseSource, sourceFunctionText, visitSourceNodes,
} from './source_function.mjs';

const DEFAULT_CACHE = join(tmpdir(), 'modelforge-test-declarations-v1');
const unicodeEscape = /\\u(?:\{([\da-fA-F]+)\}|([\da-fA-F]{4}))/g;
const hash = text => createHash('sha256').update(text).digest('hex');

function readIndex(path) {
  try {
    return new Map(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return new Map();
  }
}

function saveIndex(dir, path, entries) {
  const temp = join(dir, randomUUID() + '.tmp');
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(temp, JSON.stringify([...entries]));
    renameSync(temp, path);
  } catch {
    // The index is optional. Concurrent writers publish complete snapshots.
    try { unlinkSync(temp); } catch {}
  }
}

function bindPattern(node, bindings) {
  if (!node) return;
  switch (node.type) {
    case 'Identifier': bindings.add(node.name); break;
    case 'ObjectPattern':
      for (const property of node.properties) bindPattern(property.value ?? property, bindings);
      break;
    case 'ArrayPattern':
      for (const item of node.elements) bindPattern(item, bindings);
      break;
    case 'RestElement': bindPattern(node.argument, bindings); break;
    case 'AssignmentPattern': bindPattern(node.left, bindings); break;
  }
}

function moduleBindings(ast) {
  const bindings = new Set();
  for (const statement of ast.body) {
    const node = statement.declaration ?? statement;
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
      bindPattern(node.id, bindings);
    } else if (node.type === 'VariableDeclaration') {
      for (const decl of node.declarations) bindPattern(decl.id, bindings);
    } else if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers) bindPattern(specifier.local, bindings);
    }
  }
  // At module scope, var also binds from statements inside blocks.
  visitSourceNodes(ast, node => {
    if (/^(?:Function|ArrowFunction|Class)/.test(node.type)) return false;
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      for (const decl of node.declarations) bindPattern(decl.id, bindings);
    }
  });
  return bindings;
}

function indexDeclarations(source) {
  const ast = parseSource(source);
  const functions = functionDeclarationRanges(ast);
  const bindings = moduleBindings(ast);
  return Object.fromEntries([...new Set([...functions.keys(), ...bindings])]
    .map(name => [name, [bindings.has(name), functions.get(name) ?? []]]));
}

function mightDeclare(raw, names) {
  if (names.some(name => raw.includes(name))) return true;
  if (!raw.includes('\\u')) return false;
  // A name can contain Unicode escapes. Decode for the prefilter only.
  const decoded = raw.replace(unicodeEscape, (match, braced, fixed) => {
    const point = Number.parseInt(braced ?? fixed, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
  return names.some(name => decoded.includes(name));
}

export function moduleFunctionTexts(rel, names, { root = MODULE_ROOT, cacheDir = DEFAULT_CACHE } = {}) {
  const cachePath = join(cacheDir, hash(new URL(rel, root).href) + '.json');
  const previous = readIndex(cachePath);
  const entries = new Map();
  const clean = modulePieceCleaner(rel);
  const files = moduleFiles(rel, root).map(path => ({ path, raw: readFileSync(new URL(path, root), 'utf8') }));
  const requested = new Map(names.map(name => [name, { matches: [], boundIn: 0 }]));
  let updated = false;
  for (const file of files) {
    const previousEntry = previous.get(file.path);
    if (!previousEntry && !mightDeclare(file.raw, names)) continue;
    const key = hash(file.raw);
    let entry = previousEntry;
    if (entry?.[0] !== key) {
      if (previousEntry && !mightDeclare(file.raw, names)) continue;
      entry = [key, indexDeclarations(clean(file.raw, file.path))];
      updated = true;
    }
    entries.set(file.path, entry);
    const declarations = entry[1];
    for (const [name, result] of requested) {
      if (!Object.hasOwn(declarations, name)) continue;
      const [bound, ranges] = declarations[name];
      if (bound) result.boundIn++;
      for (const range of ranges) result.matches.push({ file, range });
    }
  }
  if (updated) saveIndex(cacheDir, cachePath, entries);
  let joined;
  return names.map(name => {
    const { matches, boundIn } = requested.get(name);
    if (boundIn > 1) {
      // Preserve the parser's collision rules and SyntaxError for module bindings.
      joined ??= files.map(file => clean(file.raw, file.path)).join('\n');
      return sourceFunctionText(joined, name);
    }
    if (matches.length !== 1) throw missingOrAmbiguousFunction(name, matches.length);
    const [{ file, range }] = matches;
    file.source ??= clean(file.raw, file.path);
    return file.source.slice(...range);
  });
}

export const moduleFunctionText = (rel, name, options) => moduleFunctionTexts(rel, [name], options)[0];
