import test from "node:test";
import assert from "node:assert/strict";
import { noteRebuildTimes, rebuildTimeReport } from "../js/core/rebuild_times.js";
import { featureBuildClock, timeKernelLoad } from "../js/core/trace_spans.js";

const model = (key = "m") => ({ key, features: [{ id: "boss", name: "Boss" }, { id: "cut", name: "Cut" }, { id: "round", name: "Round" }] });
const order = report => report.rows.map(row => [row.id, row.ms]);

test("steps add up per feature, slowest first", () => {
  const def = model("a");
  assert.equal(noteRebuildTimes(def, { buildMs: { "boss:tool": 4, boss: 6, cut: 90, "feature:sketch:s1": 500 } }), true);
  const report = rebuildTimeReport(def);
  assert.deepEqual(order(report), [["cut", 90], ["boss", 10]]);
  assert.deepEqual([report.total, report.rows[0].share, report.unknown], [100, .9, ["round"]]);
});

test("a feature taken from the cache keeps its last real time", () => {
  const def = model("b");
  noteRebuildTimes(def, { buildMs: { boss: 300, cut: 90 } });
  noteRebuildTimes(def, { buildMs: { "boss:tool": .2, boss: .1, cut: 40 }, reused: ["boss", "boss:tool"] });
  const [boss, cut] = rebuildTimeReport(def).rows;
  assert.deepEqual([boss.ms, boss.builds, boss.reused], [300, 1, true]);
  assert.deepEqual([cut.ms, cut.longest, cut.builds, cut.reused], [40, 90, 2, false]);
  noteRebuildTimes(def, { buildMs: { "boss:tool": .2, boss: 20 }, reused: ["boss:tool"] });
  assert.equal(rebuildTimeReport(def).rows.find(row => row.id === "boss").ms, 20.2, "only the tool was cached");
});

test("Undo's copy of the document keeps the times; other documents, deleted and suppressed features stay out", () => {
  const def = model("c");
  noteRebuildTimes(def, { buildMs: { boss: 5, cut: 7, round: 9 } });
  const copy = structuredClone(def);
  copy.features[2].suppressed = true;
  copy.features.splice(0, 1);
  assert.deepEqual(order(rebuildTimeReport(copy)), [["cut", 7]]);
  assert.deepEqual(rebuildTimeReport(model("other")).rows, []);
});

test("runs without usable times are ignored, and old documents are forgotten", () => {
  const def = model("d"), before = JSON.stringify(def);
  for (const run of [null, {}, { buildMs: {} }, { buildMs: { boss: NaN } }, { buildMs: { gone: 5 } }]) assert.equal(noteRebuildTimes(def, run), false);
  noteRebuildTimes(def, { buildMs: { boss: 5 } });
  for (let n = 0; n < 8; n++) noteRebuildTimes(model("x" + n), { buildMs: { boss: 1 } });
  assert.deepEqual(rebuildTimeReport(def).rows, []);
  assert.equal(JSON.stringify(def), before);
});

test("waiting for the CAD kernel to load is not a feature's time", async () => {
  let time = 0, loaded;
  const now = () => time, clock = featureBuildClock(undefined, now), start = id => clock.onProgress({ stage: "rebuild", featureId: id });
  start("boss");
  time = 10;
  const load = timeKernelLoad(new Promise(done => { loaded = done; }), now);
  time = 8010;
  loaded();
  await load;
  await null;
  time = 8040;
  start("cut");
  time = 8100;
  assert.deepEqual(clock.finish(), { boss: 40, cut: 60 });
});
