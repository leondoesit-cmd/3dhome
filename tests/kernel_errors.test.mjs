import test from 'node:test';
import assert from 'node:assert/strict';
import { KernelError, classifyKernelError, largestThatFits, sizeMayNotFit, toWireError, fromWireError } from '../js/cad_kernel/errors.js';
import { wireError } from '../js/cad_worker.js';
import { createCadWorkerExecutor } from '../js/core/cad_worker_runtime.js';

test('kernel messages sort into kinds; unknown ones are Failed', () => {
  assert.equal(classifyKernelError(new Error('OpenCascade fillet failed')), 'TooLarge');
  assert.equal(classifyKernelError(new Error('Fillet has no resolved edges')), 'Invalid');
  assert.equal(classifyKernelError(new Error('Fillet did not produce a valid closed solid; change the selected edges')), 'InvalidResult');
  assert.equal(classifyKernelError(Object.assign(new Error('x'), { name: 'AbortError' })), 'Cancelled');
  assert.equal(classifyKernelError(new Error('something odd')), 'Failed');
  assert.equal(classifyKernelError(new KernelError('NoRoom', 'nothing fits')), 'NoRoom');
  assert.equal(sizeMayNotFit(new Error('OpenCascade chamfer failed')), true);
  assert.equal(sizeMayNotFit(new Error('Chamfer has no resolved edges')), false);
});

test('the largest size that fits is found in at most six tries and never overstated', async () => {
  let tries = 0;
  const fits = limit => async amount => { tries += 1; return amount <= limit; };
  const largest = await largestThatFits(fits(0.73), 4);
  assert.ok(tries <= 6);
  assert.ok(largest <= 0.73, 'what is reported builds');
  assert.ok(largest > 0.5, 'and is close to the real limit');
  tries = 0;
  assert.equal(await largestThatFits(async () => false, 4), null, 'nothing builds: no size to offer');
  assert.ok(tries <= 6);
  const controller = new AbortController(); controller.abort();
  assert.equal(await largestThatFits(fits(1), 4, { signal: controller.signal }), null, 'a cancelled search stops');
});

test('kind and largest survive the worker boundary; plain errors stay plain', () => {
  const error = new KernelError('TooLarge', 'OpenCascade fillet failed', { largest: 0.62, requested: 3, operation: 'fillet' });
  const wire = wireError(error);
  assert.deepEqual(wire, toWireError(error));
  const back = fromWireError(JSON.parse(JSON.stringify(wire)));
  assert.equal(back.kind, 'TooLarge'); assert.equal(back.largest, 0.62); assert.equal(back.operation, 'fillet'); assert.equal(back.message, 'OpenCascade fillet failed');
  assert.deepEqual(wireError(new TypeError('Runtime module unavailable')), { message: 'Runtime module unavailable', name: 'TypeError' });
  const abort = fromWireError({ name: 'AbortError', message: 'cancelled' });
  assert.equal(abort.name, 'AbortError'); assert.equal(abort.kind, undefined);
});

test('a fillet too big for its edge is refused as TooLarge with a radius that does build', async () => {
  const execute = createCadWorkerExecutor({ bodyStore: { async get() { return null; }, async put() {}, async remove() {} } });
  const document = { features: [{ id: 'base', type: 'box', params: { w: 2, h: 2, d: 2 }, inputs: [] }] };
  const base = await execute({ kind: 'regenerate', document });
  const edge = base.results[0][1].topology.find(item => item.kind === 'edge');
  assert.ok(edge);
  const request = amount => ({ kind: 'finish', document, head: 'base', type: 'fillet', params: { radius: amount }, amount, targets: [edge] });
  let refusal = null;
  try { await execute(request(50)); } catch (error) { refusal = error; }
  assert.ok(refusal, 'a 50 cm round on a 2 cm box cannot build');
  assert.equal(refusal.kind, 'TooLarge', refusal.message);
  assert.ok(refusal.largest > 0 && refusal.largest < 50);
  const fits = await execute(request(refusal.largest));
  assert.ok(fits.body?.bytes?.byteLength > 0, 'the reported radius builds');
});

test('a refused fillet or chamfer says the size that fits in the document unit', async () => {
  const { finishRefusal } = await import('../js/finish_refusal_text.js');
  const tooLarge = new KernelError('TooLarge', 'OpenCascade fillet failed', { largest: 0.625 });
  const mm = finishRefusal(tooLarge, 'fillet', 'mm');
  assert.match(mm.caption, /largest that fits: ⁦6\.25 mm⁩/);
  assert.equal(mm.largest, 0.625, 'the size stays in model centimetres');
  assert.match(finishRefusal(tooLarge, 'chamfer', 'cm').caption, /^Chamfer too large here · largest that fits: ⁦0\.625 cm⁩$/);
  assert.match(finishRefusal(new KernelError('NoRoom', 'x'), 'fillet', 'cm').caption, /No fillet fits/);
  assert.equal(finishRefusal(new Error('Fillet has no resolved edges'), 'fillet', 'cm'), null, 'other errors keep their caption');
  assert.equal(finishRefusal(tooLarge, 'shell', 'cm'), null);
});

test('an exhausted size search leaves room for a smaller fillet', async () => {
  const { finishRefusal } = await import('../js/finish_refusal_text.js');
  const execute = createCadWorkerExecutor();
  const document = { features: [{ id: 'base', type: 'box', params: { w: 2, h: 2, d: 2 }, inputs: [] }] };
  const base = await execute({ kind: 'regenerate', document });
  const edge = base.results[0][1].topology.find(item => item.kind === 'edge');
  const request = amount => ({ kind: 'finish', document, head: 'base', type: 'fillet', params: { radius: amount }, amount, targets: [edge] });
  await assert.rejects(execute(request(1280)), error => {
    const refusal = finishRefusal(fromWireError(wireError(error)), 'fillet', 'cm');
    assert.equal(error.kind, 'SearchExhausted');
    assert.match(refusal.caption, /No fitting radius found in the sizes tried/);
    assert.equal(refusal.largest, null);
    return true;
  });
  assert.ok((await execute(request(0.5))).body.bytes.byteLength > 0);
});

test('a stale finish edge is rejected as a typed Invalid selection', async () => {
  const execute = createCadWorkerExecutor();
  const document = { features: [{ id: 'base', type: 'box', params: { w: 2, h: 2, d: 2 }, inputs: [] }] };
  const request = { kind: 'finish', document, head: 'base', type: 'fillet', params: { radius: 0.5 }, amount: 0.5,
    targets: [{ kind: 'edge', persistentId: 'deleted-edge' }] };
  await assert.rejects(execute(request), { name: 'KernelError', kind: 'Invalid', operation: 'fillet', requested: 0.5 });
});

test('a failed request is kept as a replayable dump and replays to the same refusal', async () => {
  const { dumpsFrom, replayDump, revisionChanges } = await import('../tools/replay_failure.mjs');
  const execute = createCadWorkerExecutor({ bodyStore: { async get() { return null; }, async put() {}, async remove() {} } });
  const document = { features: [{ id: 'base', type: 'box', params: { w: 2, h: 2, d: 2 }, inputs: [] }] };
  const base = await execute({ kind: 'regenerate', document });
  assert.equal(execute.failureDumps().length, 0, 'a good rebuild leaves no dump');
  const edge = base.results[0][1].topology.find(item => item.kind === 'edge');
  await assert.rejects(execute({ kind: 'finish', document, head: 'base', type: 'fillet', params: { radius: 50 }, amount: 50, targets: [edge] }));
  const { dumps } = await execute({ kind: 'failure-dumps' });
  assert.equal(dumps.length, 1);
  assert.equal(dumps[0].outcome.error.kind, 'TooLarge');
  const saved = dumpsFrom(JSON.stringify({ dumps }));
  assert.deepEqual(revisionChanges(saved[0].kernelRevision), [], 'recorded with the current kernel revisions');
  const replay = await replayDump(saved[0]);
  assert.equal(replay.ok, false);
  assert.equal(replay.error.kind, 'TooLarge', 'the saved request reproduces the refusal headless');
});

test('failure dumps and replay retain parameter validation errors on failed rebuilds', async () => {
  const { replayDump } = await import('../tools/replay_failure.mjs');
  const execute = createCadWorkerExecutor();
  const request = { kind: 'regenerate', document: { parameters: { width: { value: 1, min: 2 } },
    features: [{ id: 'base', type: 'box', params: { w: 2, h: 2, d: 2 }, inputs: [] }] } };
  const run = await execute(request);
  assert.equal(run.ok, false);
  const [dump] = execute.failureDumps();
  assert.ok(dump?.outcome.issues.some(issue => issue.code === 'parameter-below-minimum'));
  const replay = await replayDump(JSON.parse(JSON.stringify(dump)));
  assert.equal(replay.ok, false);
  assert.deepEqual(replay.issues, dump.outcome.issues);
});
