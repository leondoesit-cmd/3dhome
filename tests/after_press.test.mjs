import test from "node:test";
import assert from "node:assert/strict";
import { afterPress } from "../js/interaction/after_press.js";

function press(t, ...events) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = new EventTarget();
  let opened = 0;
  afterPress(() => opened++, target, setTimeout);
  for (const [type, pointerType] of events) target.dispatchEvent(Object.assign(new Event(type), { pointerType }));
  assert.equal(opened, 0, "never inside the event itself");
  return ms => { t.mock.timers.tick(ms); return opened; };
}

test("a window opens once, after the press is over", t => {
  assert.equal(press(t)(5000), 0, "still held");
  assert.equal(press(t, ["pointerup", "mouse"], ["click", "mouse"])(5000), 1);
  const tap = press(t, ["pointerup", "touch"]);
  assert.equal(tap(100), 0, "a tap waits for the click it is about to send");
  assert.equal(tap(5000), 1, "a long tap sends none");
  assert.equal(press(t, ["pointerup", "touch"], ["click"])(5000), 1);
});
test("a second finger or a lost press opens nothing", t => {
  assert.equal(press(t, ["pointercancel", "touch"], ["pointerup", "touch"], ["click"])(5000), 0);
  assert.equal(press(t, ["pointerdown", "touch"], ["pointerup", "touch"], ["click"])(5000), 0);
});
