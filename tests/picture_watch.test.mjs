import test from "node:test";
import assert from "node:assert/strict";
import { LATE_MS, canvasSampler, createPictureWatch, pictureEmpty } from "../js/view3d/picture_watch.js";

const black = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
const night = new Uint8ClampedArray([0, 0, 0, 255, 6, 8, 14, 255]);
const settle = async () => { for (let i = 0; i < 5; i++) await null; };

function rig(pictures, extra = {}) {
  const log = [], timers = new Map();
  let id = 0, now = 0;
  const watch = createPictureWatch({
    sample: () => { const p = pictures.length > 1 ? pictures.shift() : pictures[0]; return () => p; },
    remedies: ["repaint", "rebuild", "direct"].map(name => () => log.push(name)),
    notify: state => log.push("say:" + state),
    repaint: () => {},
    schedule: (fn, ms) => { timers.set(++id, [now + ms, fn]); return id; },
    cancel: key => timers.delete(key),
    ...extra,
  });
  const wait = ms => { now += ms; for (const [key, [at, fn]] of [...timers]) if (at <= now) { timers.delete(key); fn(); } };
  const draw = async (n = 2) => { for (let i = 0; i < n; i++) watch.frame(); await settle(); };
  return { watch, log, wait, draw };
}

test("only a picture without any light is empty", () => {
  assert.equal(pictureEmpty(black), true);
  assert.equal(pictureEmpty(night), false);
  assert.equal(pictureEmpty(new Uint8ClampedArray([255, 255, 255, 0])), true, "never painted");
  assert.equal(pictureEmpty(null), false, "no reading is no verdict");
});

test("a healthy view says nothing and is looked at once", async () => {
  let looks = 0;
  const { watch, log, wait, draw } = rig([night], { sample: () => { looks++; return () => night; } });
  watch.shown();
  await draw(6);
  wait(LATE_MS * 3);
  assert.deepEqual(log, []);
  assert.equal(looks, 1);
});

test("a late first frame is announced, and the notice goes when it comes", async () => {
  const { watch, log, wait, draw } = rig([night]);
  watch.shown();
  wait(LATE_MS);
  assert.deepEqual(log, ["say:late"]);
  await draw();
  assert.deepEqual(log, ["say:late", "say:null"]);
});

test("an empty picture gets the remedies in order and stops at the one that works", async () => {
  const { watch, log, draw } = rig([black, black, night]);
  watch.shown();
  await draw(); await draw(); await draw();
  assert.deepEqual(log, ["say:late", "repaint", "rebuild", "say:null"]);
});

test("when nothing helps the user is told, and Try again starts over", async () => {
  const pictures = [black];
  const { watch, log, draw } = rig(pictures);
  watch.shown();
  for (let i = 0; i < 6; i++) await draw();
  assert.deepEqual(log, ["say:late", "repaint", "rebuild", "direct", "say:empty"], "no endless loop");
  pictures[0] = night;
  watch.retry();
  await draw();
  assert.deepEqual(log.slice(5), ["say:late", "repaint", "say:null"]);
});

test("a reading from before the view was hidden or resized is ignored", async () => {
  const { watch, log } = rig([black]);
  let done;
  watch.shown();
  watch.frame(); watch.frame(new Promise(r => { done = r; }));
  watch.hidden();
  done();
  await settle();
  assert.deepEqual(log, []);
});

test("walks and games may be black: they are exempt", async () => {
  const { watch, log, wait, draw } = rig([black], { exempt: () => true });
  watch.shown();
  await draw(4);
  wait(LATE_MS * 2);
  assert.deepEqual(log, []);
});

test("the canvas is copied at once and read later", () => {
  const calls = [];
  const context = { clearRect() {}, drawImage: () => calls.push("copy"), getImageData: () => (calls.push("read"), { data: night }) };
  const read = canvasSampler({}, () => ({ getContext: () => context }))();
  assert.deepEqual(calls, ["copy"]);
  assert.equal(read(), night);
});
