import test from 'node:test';
import assert from 'node:assert/strict';
import { niceScaleBar } from '../js/modeler/scale_bar.js';

test('the bar is a round length in the document unit, about 100 px long, and exact', () => {
  const bar = niceScaleBar(0.05, 'mm');                      // 0.5 mm per pixel -> 50 mm per 100 px
  assert.deepEqual([bar.value, bar.unit], [50, 'mm']);
  assert.ok(Math.abs(bar.px - 100) < 1e-9);
  assert.ok(Math.abs(bar.cm - 5) < 1e-9, 'the bar length in model centimetres');
  for (const cmPerPx of [0.0013, 0.02, 0.37, 4.2, 88])
    for (const unit of ['mm', 'cm', 'm', 'in']) {
      const b = niceScaleBar(cmPerPx, unit);
      const mantissa = b.value / 10 ** Math.floor(Math.log10(b.value));
      assert.ok([1, 2, 5].some(n => Math.abs(mantissa - n) < 1e-9), `${b.value} ${unit} is 1, 2 or 5 x 10^n`);
      assert.ok(b.px >= 50 && b.px <= 200, `${cmPerPx} cm/px in ${unit}: ${b.px} px`);
      assert.ok(Math.abs(b.cm - b.px * cmPerPx) < 1e-9 * b.cm, 'pixels times scale gives the stated length');
    }
  assert.equal(niceScaleBar(0, 'cm'), null);
  assert.equal(niceScaleBar(NaN, 'cm'), null);
});
