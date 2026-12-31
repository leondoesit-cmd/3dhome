import test from "node:test";
import assert from "node:assert/strict";
import { wireFieldUndo } from "../js/ui/keyboard_input.js";

function panel() {
  const handlers = {}, steps = [], field = { tagName: "INPUT", blurred: 0, blur() { this.blurred++; } };
  wireFieldUndo({ addEventListener: (type, run) => { handlers[type] = run; } }, step => steps.push(step));
  const press = (key, more = {}) => {
    const event = { key, target: field, ctrlKey: true, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...more };
    handlers.keydown(event);
    return event.prevented;
  };
  return { handlers, steps, field, press };
}

test("Ctrl+Z in a field whose value was entered undoes the change", () => {
  const { handlers, steps, field, press } = panel();
  handlers.input({ target: field });
  handlers.change({ target: field });
  assert.equal(press("z"), true);
  assert.equal(press("ז", { code: "KeyZ" }), true, "Hebrew keyboard");
  assert.equal(press("z", { shiftKey: true }), true);
  assert.deepEqual(steps, ["undo", "undo", "redo"]);
  assert.equal(field.blurred, 3);
});

test("text still being typed keeps its own undo, and other keys are left alone", () => {
  const { handlers, steps, field, press } = panel();
  handlers.input({ target: field });
  assert.equal(press("z"), false);
  handlers.focusout({ target: field });
  assert.equal(press("a"), false);
  assert.equal(press("z", { ctrlKey: false }), false);
  assert.deepEqual(steps, []);
});
