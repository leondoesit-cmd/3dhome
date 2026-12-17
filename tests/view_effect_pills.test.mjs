import test from 'node:test';
import assert from 'node:assert/strict';
import { activeViewEffects } from '../js/modeler/view_effect_pills.js';

test('each effect that changes the view gets a pill, in a stable order, and nothing else does', () => {
  assert.deepEqual(activeViewEffects({}), []);
  assert.deepEqual(activeViewEffects({ section: { enabled: false }, displayStyle: 'solid' }), []);
  assert.deepEqual(activeViewEffects({ section: { enabled: true }, displayStyle: 'transparent', docType: 'assembly', assembly: { isolated: true } }).map(e => e.id),
    ['section', 'transparent', 'isolate']);
  assert.deepEqual(activeViewEffects({ docType: 'part', assembly: { isolated: true } }), [], 'isolate is an assembly state');
  for (const effect of activeViewEffects({ section: { enabled: true } })) assert.ok(effect.label.length > 0);
});
