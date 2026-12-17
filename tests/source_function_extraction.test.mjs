import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { moduleFunctionText } from './helpers/module_function_lookup.mjs';
import { joinModuleSources } from './helpers/module_source.mjs';
import { sourceFunctionText } from './helpers/source_function.mjs';

test('source function extraction handles CRLF, exports, default objects and nested declarations', () => {
  const source = 'export function first(options = {}) {\r\n  function inner() { return "}"; }\r\n  return inner() + options.value;\r\n}\r\nexport function second() { return 2; }\r\n';
  const fn = Function('return (' + sourceFunctionText(source, 'first') + ')')();
  assert.equal(fn({ value: 'ok' }), '}ok');
  assert.equal(Function('return (' + sourceFunctionText(source, 'inner') + ')')()(), '}');
  assert.equal(Function('return (' + sourceFunctionText(source, 'second') + ')')()(), 2);
});

test('source function extraction rejects missing and ambiguous declarations', () => {
  assert.throws(() => sourceFunctionText('function one() {}', 'missing'), /found 0/);
  assert.throws(() => sourceFunctionText('function one() { function same() {} } function two() { function same() {} }', 'same'), /found 2/);
});

function splitFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'split-source-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = pathToFileURL(dir + sep);
  const rel = 'example.js';
  mkdirSync(new URL('example/', root));
  const write = (file, text) => writeFileSync(new URL(file, root), text);
  write(rel, '');
  return {
    write,
    root,
    indexed: name => moduleFunctionText(rel, name, { root, cacheDir: join(dir, 'cache') }),
    joined: name => sourceFunctionText(joinModuleSources(rel, root), name),
  };
}

test('indexed extraction matches joined text for CRLF, escaped names, and nested declarations', t => {
  const { write, indexed, joined } = splitFixture(t);
  write('example.js', 'import { outer } from "./example/piece.js";\r\n');
  write('example/piece.js', [
    'import dep from "./dep.js";',
    'export async function /* a comment */ outer(options = {}) {',
    '  function* \\u0069nner() { yield "}"; }',
    '  return inner().next().value + options.value;',
    '}',
    'export { outer as alias };',
    '',
  ].join('\r\n'));
  for (const name of ['outer', 'inner']) {
    assert.equal(indexed(name), joined(name));
    assert.equal(indexed(name), joined(name));
  }
});

test('indexed extraction refreshes after same-size rewrites, moves, and deletion', t => {
  const { write, root, indexed } = splitFixture(t);
  const file = 'example/before.js';
  const url = new URL(file, root);
  const first = 'function moved() { return 1; }';
  const edited = 'function moved() { return 2; }';
  write(file, first);
  assert.equal(indexed('moved'), first);
  const { atime, mtime } = statSync(url);
  write(file, edited);
  utimesSync(url, atime, mtime);
  assert.equal(indexed('moved'), edited);
  rmSync(url);
  write('example/after.js', 'export ' + first);
  assert.equal(indexed('moved'), first);
  rmSync(new URL('example/after.js', root));
  assert.throws(() => indexed('moved'), { message: 'Expected one function moved, found 0' });
});

test('indexed extraction preserves joined errors for duplicate and missing declarations', t => {
  const { write, indexed, joined } = splitFixture(t);
  write('example/a.js', 'function outer() { function nested() {} }\nfunction common() {}');
  assert.equal(indexed('common'), joined('common'));
  write('example/b.js', 'function another() { function nested() {} }\nfunction common() {}');
  assert.throws(() => indexed('common'), SyntaxError);
  write('example/b.js', 'function another() { function nested() {} }\nconst { common } = {};');
  assert.throws(() => indexed('common'), SyntaxError);
  write('example/b.js', 'function another() { function nested() {} }');
  for (const [name, count] of [['nested', 2], ['absent', 0]]) {
    const error = { name: 'Error', message: 'Expected one function ' + name + ', found ' + count };
    assert.throws(() => indexed(name), error);
    assert.throws(() => joined(name), error);
  }
});
