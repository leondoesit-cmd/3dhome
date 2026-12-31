import test from "node:test";
import assert from "node:assert/strict";
import { trackMouseRelease } from "../js/interaction/lost_release.js";

const mouse = (buttons, extra = {}) => ({ isTrusted: true, pointerType: "mouse", pointerId: 1, buttons, ...extra });

test("a move with no button down ends a press whose release never arrived, once", () => {
  const release = trackMouseRelease();
  assert.equal(release.lost(mouse(0)), false, "plain hover");
  release.down(mouse(1));
  assert.equal(release.lost(mouse(1)), false, "still dragging");
  assert.equal(release.lost(mouse(0)), true);
  assert.equal(release.lost(mouse(0)), false, "only once");
});

test("a normal release, a finger and a scripted press leave later moves alone", () => {
  const release = trackMouseRelease();
  release.down(mouse(1));
  release.ended();
  assert.equal(release.lost(mouse(0)), false);
  release.down(mouse(1, { pointerType: "touch" }));
  assert.equal(release.lost(mouse(0)), false);
  release.down(mouse(1, { isTrusted: false }));
  assert.equal(release.lost(mouse(0)), false);
});
