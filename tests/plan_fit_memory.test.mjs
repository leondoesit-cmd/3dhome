import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { rememberFit, viewIsFitted } from "../js/plan_view.js";

test("the view counts as fitted until the user pans or zooms", () => {
  Object.assign(S, { SC: 0.5, OX: 10, OY: 20 });
  assert.equal(viewIsFitted(), false, "nothing was fitted yet");
  rememberFit();
  assert.equal(viewIsFitted(), true);
  S.OX += 5;
  assert.equal(viewIsFitted(), false, "panned");
  S.OX -= 5;
  S.SC = 0.8;
  assert.equal(viewIsFitted(), false, "zoomed");
  rememberFit();
  assert.equal(viewIsFitted(), true, "fitted again");
});
