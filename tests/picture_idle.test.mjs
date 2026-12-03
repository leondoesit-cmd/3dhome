import assert from "node:assert/strict";
import test from "node:test";
import { S } from "../js/state.js";

test("an item edit retains its held state across pointer capture changes", async () => {
  const viewport = new EventTarget();
  const oldAction = S.action, oldSelection = S.sel;
  globalThis.window = viewport;
  try {
    const { itemTransformHeld } = await import("../js/picture_idle.js");
    const send = (type, buttons) => {
      viewport.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, buttons }));
    };
    S.action = "item";
    S.sel = { kind: "item" };

    send("pointerdown", 1);
    assert.equal(itemTransformHeld(), true);
    send("lostpointercapture", 1);
    assert.equal(itemTransformHeld(), true);
    send("pointerup", 0);
    assert.equal(itemTransformHeld(), false);

    send("pointermove", 1);
    assert.equal(itemTransformHeld(), true);
    send("pointermove", 0);
    assert.equal(itemTransformHeld(), false);
    send("pointermove", 1);
    send("pointercancel", 0);
    assert.equal(itemTransformHeld(), false);
  } finally {
    delete globalThis.window;
    S.action = oldAction;
    S.sel = oldSelection;
  }
});
