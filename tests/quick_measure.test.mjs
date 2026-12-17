import test from 'node:test';
import assert from 'node:assert/strict';
import { quickMeasure, quickMeasureText } from '../js/core/quick_measure.js';
import { createCadWorkerExecutor } from '../js/core/cad_worker_runtime.js';

const face = (descriptor) => ({ kind: 'face', descriptor });
const edge = (descriptor) => ({ kind: 'edge', descriptor });

test('one edge is its length, a round one also its radius; several add up', () => {
  assert.deepEqual(quickMeasure([edge({ curve: 'line', measure: 12.5 })]), { count: 1, edges: 1, faces: 0, length: 12.5 });
  assert.equal(quickMeasure([edge({ curve: 'circle', measure: 2 * Math.PI * 3, radius: 3 })]).radius, 3);
  const two = quickMeasure([edge({ curve: 'line', measure: 2 }), edge({ curve: 'circle', measure: 3, radius: 1 })]);
  assert.equal(two.length, 5);
  assert.equal(two.radius, undefined, 'a radius only for a single pick');
  assert.equal(quickMeasure([]), null);
  assert.equal(quickMeasure([{ kind: 'vertex', descriptor: {} }]), null);
});

test('two parallel planar faces give their distance; two straight edges their angle', () => {
  const a = face({ surface: 'plane', measure: 4, normal: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 0 } });
  const b = face({ surface: 'plane', measure: 4, normal: { x: 0, y: 0, z: -1 }, origin: { x: 5, y: 1, z: 2.5 } });
  const pair = quickMeasure([a, b]);
  assert.equal(pair.distance, 2.5);
  assert.equal(pair.area, 8);
  const tilted = face({ surface: 'plane', measure: 4, normal: { x: 0, y: 1, z: 1 }, origin: { x: 0, y: 0, z: 3 } });
  assert.equal(quickMeasure([a, tilted]).distance, undefined, 'not parallel: no distance');
  const x = edge({ curve: 'line', measure: 1, endpoints: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }] });
  const diagonal = edge({ curve: 'line', measure: 1, endpoints: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }] });
  assert.ok(Math.abs(quickMeasure([x, diagonal]).angle - 45) < 1e-9);
});

test('the chip text uses the editor formatters and says total for several', () => {
  const text = quickMeasureText(quickMeasure([edge({ curve: 'line', measure: 2 }), edge({ curve: 'line', measure: 3 })]),
    { length: cm => cm * 10 + ' mm', label: key => ({ qmTotalLength: 'Total length' })[key] || key });
  assert.equal(text, 'Total length 50 mm');
  assert.equal(quickMeasureText(null), '');
});

test('instance picks compare geometry in assembly space', () => {
  const components = {
    base: { transform: {} },
    raised: { transform: { z: 10 } },
    turned: { transform: { ry: 90 } },
  };
  const lookup = id => components[id];
  const cap = face({ surface: 'plane', measure: 4, normal: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 2 } });
  const line = edge({ curve: 'line', endpoints: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }] });
  const on = (item, componentId) => ({ ...item, componentId });
  assert.equal(quickMeasure([on(cap, 'base'), on(cap, 'raised')], lookup).distance, 10);
  assert.equal(quickMeasure([on(cap, 'base'), on(cap, 'turned')], lookup).distance, undefined);
  assert.ok(Math.abs(quickMeasure([on(line, 'base'), on(line, 'turned')], lookup).angle - 90) < 1e-9);
  assert.equal(cap.descriptor.origin.z, 2);
});

test('real kernel descriptors measure a box face and edge exactly', async () => {
  const execute = createCadWorkerExecutor({ bodyStore: { async get() { return null; }, async put() {}, async remove() {} } });
  const result = await execute({ kind: 'regenerate', document: { features: [{ id: 'b', type: 'box', params: { w: 4, h: 3, d: 2 }, inputs: [] }] } });
  const topology = result.results[0][1].topology;
  const faces = topology.filter(item => item.kind === 'face');
  const areas = faces.map(item => quickMeasure([item]).area).sort((p, q) => p - q);
  assert.deepEqual(areas.map(v => Math.round(v * 1e6) / 1e6), [6, 6, 8, 8, 12, 12], 'the six faces of a 4x3x2 box');
  const opposite = faces.filter(item => Math.abs(item.descriptor.normal.z) > 0.99);
  assert.ok(Math.abs(quickMeasure(opposite).distance - 2) < 1e-9, 'top to bottom is the box height');
  const lengths = topology.filter(item => item.kind === 'edge').map(item => Math.round(quickMeasure([item]).length * 1e6) / 1e6);
  assert.deepEqual([...new Set(lengths)].sort(), [2, 3, 4]);
});
