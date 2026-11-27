import test from 'node:test';
import assert from 'node:assert/strict';
import { slowdown } from '../tools/kernel_ladder.mjs';
import { benchModels } from '../tools/bench_edit.mjs';

test('a ladder case is flagged only when over 2x AND over 0.25 s slower', () => {
  assert.equal(slowdown({ ms: 40 }, 200), null, '5x but only 160 ms: noise on a small case');
  assert.equal(slowdown({ ms: 600 }, 1000), null, '400 ms slower but under 2x');
  assert.deepEqual(slowdown({ ms: 300 }, 700), { from: 300, to: 700 });
  assert.equal(slowdown(undefined, 9999), null, 'a new case has nothing to compare with');
});

test('every benchmark model gives a request the ladder can build', () => {
  const models = benchModels();
  assert.ok(models.length >= 3);
  for (const model of models) {
    assert.equal(model.request.kind, 'regenerate');
    assert.ok(model.request.document.features.length > 0 && model.request.head, model.name);
  }
});

test('the golden file names every ladder case it was blessed with', async () => {
  const { readFile } = await import('node:fs/promises');
  const golden = JSON.parse(await readFile(new URL('./data/kernel_golden.json', import.meta.url), 'utf8'));
  const oracle = JSON.parse(await readFile(new URL('./oracle/analytic_cases.json', import.meta.url), 'utf8')).cases;
  for (const item of oracle) assert.ok(golden.cases['oracle/' + item.id], item.id + ' has a golden time (re-bless after adding a case)');
  for (const model of benchModels()) assert.ok(golden.cases['bench/' + model.name], model.name);
});
