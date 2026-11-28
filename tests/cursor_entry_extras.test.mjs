import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRelativeEntry, relativeEntryKey } from '../js/modeler/cursor_entry_extras.js';
import { modelerSource } from './helpers/modeler_source.mjs';
import { sourceFunctionText } from './helpers/source_function.mjs';

const near = (a, b) => Math.abs(a - b) < 1e-9;

test('@dx,dy and @len<deg become a length and an angle in model centimetres', () => {
  const r = parseRelativeEntry('@30,40', 'mm');
  assert.ok(near(r.length, 5) && near(r.du, 3) && near(r.dv, 4), '30 mm, 40 mm -> 5 cm');
  assert.ok(near(r.angle, Math.atan2(4, 3) * 180 / Math.PI));
  const down = parseRelativeEntry('@-3,-4', 'cm');
  assert.ok(near(down.length, 5) && near(down.angle, Math.atan2(-4, -3) * 180 / Math.PI), 'signs keep the direction');
  const polar = parseRelativeEntry('@50<90', 'mm');
  assert.ok(near(polar.length, 5) && near(polar.du, 0) && near(polar.dv, 5));
  const units = parseRelativeEntry('@3cm,40mm', 'in');
  assert.ok(near(units.du, 3) && near(units.dv, 4), 'each number may carry its own unit');
  for (const bad of ['@', '@3', '@3,', '@,4', '@0,0', '@5<', '@-5<10', '30,40', '@a,b'])
    assert.equal(parseRelativeEntry(bad, 'cm'), null, bad);
});

function typing(keys, tool = 'wall') {
  const state = { tool, dynInput: null }, fields = [{ k: 'length', unit: 'length' }, { k: 'angle', u: '°', signed: true }];
  let consumedAll = true, enter = null;
  for (const key of keys) {
    const event = { key, preventDefault() {} };
    const used = relativeEntryKey(event, state, fields, () => {}, 'mm', cm => String(cm * 10));
    if (key === 'Enter') enter = used;
    else if (!used && !/^[0-9]$/.test(key)) consumedAll = false;
    // digits go through the tool's own branch, which appends to the field
    if (!used && /^[0-9]$/.test(key) && state.dynInput) state.dynInput.values[state.dynInput.field] += key;
  }
  return { state, consumedAll, enter };
}

test('typing an @ entry fills the length and angle the tool commits on Enter', () => {
  const { state, consumedAll, enter } = typing(['@', '3', '0', ',', '4', '0', 'Enter']);
  assert.equal(consumedAll, true);
  assert.equal(enter, false, 'Enter is left to the tool, which commits the two fields');
  assert.equal(state.dynInput.values.length, '50', 'length in the document unit (mm)');
  assert.equal(Number(state.dynInput.values.angle).toFixed(6), (Math.atan2(40, 30) * 180 / Math.PI).toFixed(6));
  const polar = typing(['@', '2', '.', '5', 'c', 'm', '<', '-', '4', '5', 'Enter']).state.dynInput.values;
  assert.equal(polar.length, '25');
  assert.equal(Number(polar.angle), -45);
});

test('an incomplete entry keeps typing on Enter, letters never reach tool shortcuts, other tools are untouched', () => {
  const { state, enter } = typing(['@', '3', 'Enter']);
  assert.equal(enter, true, 'Enter is consumed: nothing to place yet');
  assert.equal(state.dynInput.values.length, '@3');
  const letter = typing(['@', '3', 'x']);
  assert.equal(letter.consumedAll, true, 'a stray letter is swallowed, not a tool switch');
  assert.equal(letter.state.dynInput.values.length, '@3');
  const rect = { tool: 'srect', dynInput: null };
  assert.equal(relativeEntryKey({ key: '@', preventDefault() {} }, rect, [{ k: 'width' }, { k: 'height' }], () => {}, 'cm', String), false);
});

test('the drawing tools ask the relative entry first, before their own keys', () => {
  const dynKey = sourceFunctionText(modelerSource(), 'dynKey');
  assert.match(dynKey, /var fields = dynFields\(\);\s*if \(!fields \|\| relativeEntryKey\(e, E, fields, drawSketch, modelLengthUnit\(\)/);
});
