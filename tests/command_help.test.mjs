import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMAND_HELP_IDS, commandHelpPair, applyCommandHelp } from '../js/command_help.js';
import { modelerSource } from './helpers/modeler_source.mjs';
import { sourceFunctionText } from './helpers/source_function.mjs';

const catalog = [...readFileSync(new URL('../js/modeler_commands.js', import.meta.url), 'utf8').matchAll(/\{ id:"([a-zA-Z0-9_]+)"/g)].map(m => m[1]);
const missing = JSON.parse(readFileSync(new URL('./data/command_help_missing.json', import.meta.url), 'utf8')).commands;
// a sentence ends in . ! or ? followed by a space or the end of the text
const sentences = text => (String(text).trim().match(/[.!?](?=\s|$)/g) || []).length;

test('every help entry is two sentences in English and in Hebrew, and short enough for a tooltip', () => {
  for (const id of COMMAND_HELP_IDS) {
    const [en, he] = commandHelpPair(id);
    assert.equal(sentences(en), 2, id + ' (en): ' + en);
    assert.equal(sentences(he), 2, id + ' (he): ' + he);
    assert.ok(en.length <= 200 && he.length <= 200, id + ' fits a tooltip');
    assert.match(he, /[֐-׿]/, id + ' Hebrew text is Hebrew');
  }
});

test('help exists only for real commands, and the missing list only shrinks', () => {
  for (const id of COMMAND_HELP_IDS) assert.ok(catalog.includes(id), id + ' is a catalog command');
  for (const id of missing) {
    assert.ok(catalog.includes(id), id + ' on the missing list is a catalog command');
    assert.ok(!COMMAND_HELP_IDS.includes(id), id + ' now has help: take it off tests/data/command_help_missing.json');
  }
  for (const id of catalog) assert.ok(COMMAND_HELP_IDS.includes(id) || missing.includes(id), id + ' has neither help nor a place on the missing list');
});

test('help is appended to a tooltip once', () => {
  const button = { title: 'Extrude · E', getAttribute: () => null };
  applyCommandHelp(button, 'extrude');
  applyCommandHelp(button, 'extrude');
  assert.equal(button.title.split('\n').length, 2);
  assert.match(button.title, /^Extrude · E\nPulls a closed sketch profile into a solid\./);
  const unknown = { title: 'X', getAttribute: () => null };
  applyCommandHelp(unknown, 'not-a-command');
  assert.equal(unknown.title, 'X');
});

test('ribbon refresh keeps command help alongside the shortcut or availability reason', () => {
  const button = {
    title: '',
    getAttribute: () => 'extrude',
    classList: { toggle() {} },
    setAttribute() {},
  };
  let available = true;
  const deps = {
    root: { querySelector: () => null, querySelectorAll: () => [button] },
    E: { docType: 'part' },
    commandCatalog: () => [{ id: 'extrude', label: 'Extrude', shortcut: 'E', available: () => available, reason: () => 'Select a sketch' }],
    syncRelationCommands() {}, syncExplodeCommandState() {}, applyCommandHelp,
    registerEditor() {}, commandUnavailableReason() {},
    COMMAND_TOOLTIP: {},
  };
  const sync = new Function(...Object.keys(deps), `${sourceFunctionText(modelerSource(), 'syncCommandManager')}\nreturn syncCommandManager;`)(...Object.values(deps));
  sync();
  sync();
  assert.equal(button.title, 'Extrude · E\n' + commandHelpPair('extrude')[0]);
  available = false;
  sync();
  assert.equal(button.title, 'Select a sketch\n' + commandHelpPair('extrude')[0]);
});
