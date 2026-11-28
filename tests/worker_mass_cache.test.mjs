import test from 'node:test';
import assert from 'node:assert/strict';
import {disposeBrep, shapeMassProperties} from '../js/cad_kernel.js';
import {createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';

function boxRequest(id = 'box') {
  return {kind:'regenerate', head:id, meshOnly:true, massProperties:true, document:{
    parameters:{width:{value:2}},
    features:[{id, type:'box', params:{w:'$width', h:3, d:4}, inputs:[]}],
  }};
}

function spyExecutor(t) {
  const measure = t.mock.fn(shapeMassProperties);
  return {execute:createCadWorkerExecutor({measureMassProperties:measure}), measure};
}

async function readMass(execute, request) {
  const result = await execute(request);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  const mass = result.results[0]?.[1].massProperties;
  assert.ok(mass);
  return mass;
}

test('mass is measured on demand and reused for a warm body', async t => {
  const {execute, measure} = spyExecutor(t);
  const request = boxRequest();
  const mesh = await execute({...request, massProperties:false});
  assert.equal(mesh.ok, true);
  assert.equal(mesh.results[0][1].massProperties, undefined);
  assert.equal(measure.mock.callCount(), 0);

  const first = await readMass(execute, request);
  assert.equal(measure.mock.callCount(), 1);
  assert.deepEqual(await readMass(execute, request), first);
  assert.equal(measure.mock.callCount(), 1);
});

test('a driving parameter edit measures the changed body', async t => {
  const {execute, measure} = spyExecutor(t);
  const request = boxRequest();
  const first = await readMass(execute, request);
  request.document.parameters.width.value = 4;
  const edited = await readMass(execute, request);
  assert.equal(measure.mock.callCount(), 2);
  assert.ok(Math.abs(edited.volume - 2 * first.volume) < 1e-7);
  assert.ok(edited.bounds.max.x > first.bounds.max.x);

  request.document.parameters.width.value = 2;
  assert.deepEqual(await readMass(execute, request), first);
  assert.equal(measure.mock.callCount(), 2);
});

test('a live eviction discards its mass memo', async t => {
  const {execute, measure} = spyExecutor(t);
  const request = boxRequest();
  const first = await readMass(execute, request);
  const filler = {...boxRequest('other-box'), massProperties:false};
  for (let i = 0; i < 8; i++) assert.equal((await execute(filler)).ok, true);
  assert.equal(execute.cacheStats().liveBodies, 1);
  assert.equal(measure.mock.callCount(), 1);

  assert.deepEqual(await readMass(execute, request), first);
  assert.equal(measure.mock.callCount(), 2);
});

test('a deleted native shape discards its mass memo', async t => {
  const {execute, measure} = spyExecutor(t);
  const request = boxRequest();
  const first = await readMass(execute, request);
  disposeBrep(measure.mock.calls[0].arguments[0]);

  assert.deepEqual(await readMass(execute, request), first);
  assert.equal(measure.mock.callCount(), 2);
});

test('mass results are deep copies on cache misses and hits', async t => {
  const {execute, measure} = spyExecutor(t);
  const request = boxRequest();
  const first = await readMass(execute, request);
  const expected = structuredClone(first);
  first.volume = -1;
  first.bounds.min.x = -1;
  first.inertia[0][0] = -1;

  const second = await readMass(execute, request);
  assert.deepEqual(second, expected);
  second.centerOfMass.x = -1;
  assert.deepEqual(await readMass(execute, request), expected);
  assert.equal(measure.mock.callCount(), 1);
});

test('mass is measured on every request for a body outside the live cache', async t => {
  const {execute, measure} = spyExecutor(t);
  const request = {kind:'regenerate', head:'cone', meshOnly:true, massProperties:true, document:{
    features:[{id:'cone', type:'cone', params:{r1:2, r2:1, h:3}, inputs:[]}],
  }};
  const first = await readMass(execute, request);
  assert.equal(execute.cacheStats().liveBodies, 0);
  assert.deepEqual(await readMass(execute, request), first);
  assert.equal(measure.mock.callCount(), 2);
});
