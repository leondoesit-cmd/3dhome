import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCabinetDimension, formatCabinetDimension } from '../js/cabinet_units.js';
import { displayUnit } from '../js/display_units.js';
import { loadUnitSettings, saveUnitSettings } from '../js/unit_settings.js';
import { cabinetParameterCm, cabinetParameterValue } from '../js/modeler/cabinet_parameter_units.js';

test('cabinet inches, furniture millimetres and model units preserve the same centimetre geometry', () => {
  const settings = loadUnitSettings();
  try {
    saveUnitSettings({ overrides: { furniture: {unit:'mm'}, cabinet: {unit:'in'} } });
    assert.equal(displayUnit('furniture'), 'mm');
    const unit = displayUnit('cabinet');
    assert.equal(formatCabinetDimension(60.96, unit), '24');
    const width = parseCabinetDimension('25 1/2 in', unit);
    assert.equal(width, 64.77);
    assert.equal(formatCabinetDimension(width, unit), '25.5');
    assert.equal(cabinetParameterValue(120, 'mm'), 1200);
    assert.equal(cabinetParameterCm(1600, 'mm'), 160);
  } finally { saveUnitSettings(settings); }
});

test('cabinet dimension inputs convert decimal and fractional imperial to model cm', () => {
  assert.equal(parseCabinetDimension('600', 'mm'), 60);
  assert.equal(parseCabinetDimension('60', 'cm'), 60);
  assert.equal(parseCabinetDimension('23 5/8', 'in'), 60.0075);
  assert.equal(parseCabinetDimension('3/4', 'in'), 1.905);
  assert.equal(formatCabinetDimension(60.0075, 'in'), '23.625');
  assert.equal(parseCabinetDimension('23 5/8 in', 'mm'), 60.0075);
  assert.equal(parseCabinetDimension('600 mm', 'in'), 60);
  assert.equal(parseCabinetDimension('2', 'ft'), 60.96);
});

test('invalid dimensions fail without silent coercion or ambiguous locale conversion', () => {
  for (const input of ['', '0', '-1', 'NaN', 'Infinity', '1e3', '1,000', '5/0', '2 5/4']) {
    assert.throws(() => parseCabinetDimension(input, 'in'), Error, input);
  }
  assert.throws(() => parseCabinetDimension('3/4', 'mm'));
  assert.throws(() => parseCabinetDimension('10', 'yard'));
});
