import test from 'node:test';
import assert from 'node:assert/strict';
import {
  span, traced, beginSpan, endSpan, featureBuildClock, summarizeSpans, toChromeTrace,
  traceControl, setTraceEnabled, resetTrace, traceSpans, traceEnabled,
} from '../js/core/trace_spans.js';
import {installCadWorkerBootstrap} from '../js/cad_worker.js';
import {createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';
import {mergedChromeTrace} from '../js/core/trace_console.js';

const busy = ms => { const end = Date.now() + ms; while (Date.now() < end) {} };
function fresh(on) { resetTrace(); setTraceEnabled(on); }

test('switched off, a span records nothing and passes results and errors through', async () => {
  fresh(false);
  assert.equal(span('kernel', 'x', () => 7), 7);
  assert.equal(await span('kernel', 'y', async () => 8), 8);
  assert.throws(() => span('kernel', 'z', () => { throw new RangeError('bad'); }), RangeError);
  const token = beginSpan('feature', 'f');
  assert.equal(endSpan(token), 0);
  assert.equal(traceSpans().length, 0);
});

test('switched on, sync, async and failing spans are all recorded', async () => {
  fresh(true);
  span('kernel', 'sync', () => busy(2));
  await span('kernel', 'async', () => new Promise(resolve => setTimeout(resolve, 5)));
  await assert.rejects(span('kernel', 'fails', async () => { throw new Error('no'); }));
  const names = traceSpans().map(item => item.name).sort();
  assert.deepEqual(names, ['async', 'fails', 'sync']);
  assert.ok(traceSpans().find(item => item.name === 'async').dur >= 4, 'an async span lasts until its promise settles');
  setTraceEnabled(false);
});

test('self time excludes nested spans, so each millisecond is counted once', () => {
  const list = [
    { cat: 'command', name: 'regenerate', ts: 0, dur: 100 },
    { cat: 'feature', name: 'Extrude', ts: 10, dur: 60 },
    { cat: 'kernel', name: 'boolean', ts: 20, dur: 40 },
    { cat: 'feature', name: 'Fillet', ts: 75, dur: 20 },
  ];
  const summary = summarizeSpans(list, 10);
  const row = name => summary.top.find(item => item.name === name);
  assert.equal(row('regenerate').selfMs, 20);
  assert.equal(row('Extrude').selfMs, 20);
  assert.equal(row('boolean').selfMs, 40);
  assert.equal(row('regenerate').totalMs, 100);
  const selfSum = summary.top.reduce((sum, item) => sum + item.selfMs, 0);
  assert.equal(selfSum, 100, 'self times add up to the outermost span');
  assert.equal(summary.top[0].name, 'boolean', 'most self time first');
  assert.deepEqual(summary.categories, { command: 20, feature: 40, kernel: 40 });
});

test('the Chrome trace is complete-event JSON in microseconds', () => {
  const trace = JSON.parse(JSON.stringify(toChromeTrace([{ cat: 'kernel', name: 'fillet', ts: 1.5, dur: 2.25, args: { featureId: 'f1' } }])));
  assert.deepEqual(trace.traceEvents, [{ name: 'fillet', cat: 'kernel', ph: 'X', pid: 1, tid: 1, ts: 1500, dur: 2250, args: { featureId: 'f1' } }]);
  const merged = mergedChromeTrace({ page: { trace: trace }, worker: { trace: trace } });
  assert.deepEqual(merged.traceEvents.map(event => event.tid), [1, 2], 'page and worker get their own rows');
});

test('traced() wraps a function without changing what it returns', () => {
  fresh(true);
  const add = traced('kernel', 'add', (a, b) => a + b);
  assert.equal(add(2, 3), 5);
  assert.equal(traceSpans()[0].name, 'add');
  setTraceEnabled(false);
});

test('feature build clock measures each feature from its progress event, with tracing off', () => {
  fresh(false);
  const seen = [];
  let time = 100;
  const clock = featureBuildClock(event => seen.push(event.stage), () => time);
  clock.onProgress({ stage: 'rebuild', featureId: 'a', name: 'Box' });
  time += 6;
  clock.onProgress({ stage: 'cache', name: 'Shell' });
  clock.onProgress({ stage: 'rebuild', featureId: 'b', name: 'Fillet' });
  time += 2;
  const times = clock.finish();
  assert.deepEqual(seen, ['rebuild', 'cache', 'rebuild'], 'progress still reaches the caller');
  assert.deepEqual(times, { a: 6, b: 2 }, 'a feature runs from its own event until the next feature starts (other stages included)');
  assert.equal(traceSpans().length, 0, 'no spans while tracing is off');
});

test('traceControl start/dump/stop drives one recording session', () => {
  setTraceEnabled(false);
  assert.equal(traceControl({ op: 'start' }).enabled, true);
  span('sketch', 'solve', () => busy(1));
  const dump = traceControl({ op: 'dump', top: 5, trace: true });
  assert.equal(dump.spans, 1);
  assert.equal(dump.summary.top[0].name, 'solve');
  assert.equal(dump.trace.traceEvents.length, 1);
  assert.equal(traceControl({ op: 'stop' }).enabled, false);
  assert.equal(traceEnabled(), false);
});

test('starting a new recording excludes in-flight spans from the previous recording', async () => {
  traceControl({ op: 'start' });
  let resolve;
  const pending = span('kernel', 'previous async', () => new Promise(done => { resolve = done; }));
  const token = beginSpan('feature', 'previous open');
  traceControl({ op: 'start' });
  span('kernel', 'current', () => {});
  resolve(7);
  assert.equal(await pending, 7);
  endSpan(token);
  assert.deepEqual(traceControl({ op: 'dump', trace: true }).trace.traceEvents.map(event => event.name), ['current']);
  setTraceEnabled(false);
});

test('the worker answers trace requests behind queued work without loading the kernel runtime', async () => {
  const messages = [], scope = { postMessage: value => messages.push(value) };
  let runtimeLoads = 0;
  installCadWorkerBootstrap(scope, () => { runtimeLoads++; return { createCadWorkerExecutor: () => async () => ({ ok: true }) }; },
    async () => ({ traceControl: control => ({ op: control.op, answered: true }) }));
  await scope.onmessage({ data: { id: 1, request: { kind: 'trace', op: 'start' } } });
  assert.equal(runtimeLoads, 0);
  assert.deepEqual(messages.at(-1), { id: 1, result: { op: 'start', answered: true } });
  const work = scope.onmessage({ data: { id: 2, request: { kind: 'regenerate' } } });
  const dump = scope.onmessage({ data: { id: 3, request: { kind: 'trace', op: 'dump' } } });
  await Promise.all([work, dump]);
  const order = messages.filter(message => 'result' in message).map(message => message.id);
  assert.deepEqual(order, [1, 2, 3], 'a dump waits for the work queued before it');
});

test('a real rebuild reports per-feature build times and nests feature and kernel spans in its command', async () => {
  fresh(true);
  const store = { async get() { return null; }, async put() {}, async remove() {} };
  const document = { features: [
    { id: 'a', type: 'box', params: { w: 3, h: 3, d: 3 }, inputs: [] },
    { id: 'b', type: 'box', params: { x: 2, w: 3, h: 3, d: 3 }, inputs: [] },
    { id: 'joined', type: 'union', params: {}, inputs: ['a', 'b'] },
  ] };
  const result = await createCadWorkerExecutor({ bodyStore: store })({ kind: 'regenerate', document });
  setTraceEnabled(false);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.buildMs).sort(), ['a', 'b', 'joined']);
  assert.ok(Object.values(result.buildMs).every(ms => Number.isFinite(ms) && ms >= 0));
  const list = traceSpans();
  const command = list.find(item => item.cat === 'command');
  assert.ok(command, 'the request is one command span');
  const features = list.filter(item => item.cat === 'feature');
  assert.deepEqual(features.map(item => item.args.featureId).sort(), ['a', 'b', 'joined']);
  assert.ok(list.some(item => item.cat === 'kernel' && item.name === 'boolean'), 'the union shows as a kernel boolean');
  for (const item of [...features, ...list.filter(entry => entry.cat === 'kernel')]) {
    assert.ok(item.ts >= command.ts && item.ts + item.dur <= command.ts + command.dur + 1e-6, item.name + ' nests inside the command');
  }
});
