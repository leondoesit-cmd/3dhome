import test from "node:test";
import assert from "node:assert/strict";
import { appendFrameCard, markCurrentFrame } from "../js/video_studio/frame_card.js";

let focused = null;
function element() {
  const classes = new Set();
  return {
    dataset: {}, children: [], attrs: {}, handlers: {}, disabled: false,
    set className(v) { classes.clear(); v.split(" ").forEach(c => classes.add(c)); },
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: c => classes.has(c) },
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); },
    append(...c) { this.children.push(...c); },
    addEventListener(type, run) { this.handlers[type] = run; },
    focus() { focused = this; },
    all() { return this.children.flatMap(c => [c, ...c.all()]); },
    querySelector(q) { const what = /data-do="(\w+)"/.exec(q)[1]; return this.all().find(e => e.dataset.do === what); },
    querySelectorAll() { return this.children; },
  };
}

function strip(labels) {
  globalThis.document = { createElement: element };
  const node = element();
  const studio = {
    frames: labels.map(label => ({ label, src: label + ".png" })), currentIndex: 0,
    draw() { node.children = []; this.frames.forEach((f, i) => appendFrameCard(node, this, f, i)); },
    goToFrame(i) { this.currentIndex = i; markCurrentFrame(node, i); },
    moveFrame(a, b) { this.frames.splice(b, 0, ...this.frames.splice(a, 1)); this.currentIndex = b; this.draw(); },
    removeFrame(i) { this.frames.splice(i, 1); this.currentIndex = Math.min(this.currentIndex, this.frames.length - 1); this.draw(); },
  };
  studio.draw();
  return { node, studio, press: (i, what) => node.children[i].querySelector(`[data-do="${what}"]`).handlers.click(),
    button: (i, what) => node.children[i].querySelector(`[data-do="${what}"]`) };
}

test("every picture control has a name and the ends cannot move past the strip", () => {
  const s = strip(["a", "b", "c"]);
  for (let i = 0; i < 3; i++) for (const what of ["pick", "earlier", "later", "remove"])
    assert.match(s.button(i, what).attrs["aria-label"], new RegExp("Picture " + (i + 1)));
  assert.deepEqual([0, 1, 2].map(i => [s.button(i, "earlier").disabled, s.button(i, "later").disabled]),
    [[true, false], [false, false], [false, true]]);
});

test("choosing, moving and removing keep the keyboard on the strip", () => {
  const s = strip(["a", "b", "c"]);
  s.press(1, "pick");
  assert.deepEqual([0, 1, 2].map(i => s.button(i, "pick").attrs["aria-pressed"]), ["false", "true", "false"]);
  s.press(0, "later");
  assert.deepEqual(s.studio.frames.map(f => f.label), ["b", "a", "c"]);
  assert.equal(focused, s.button(1, "later"));
  s.press(1, "later");
  assert.equal(focused, s.button(2, "pick"), "the button that ran out hands over to its picture");
  s.press(2, "remove");
  assert.equal(focused, s.button(1, "remove"));
  s.press(1, "remove");
  s.press(0, "remove");
  assert.equal(s.node.children.length, 0);
});
