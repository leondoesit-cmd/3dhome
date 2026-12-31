import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "../js/core/uuid_fallback.js";

test("a page on the home network, without crypto.randomUUID, still gets valid ids", () => {
  const made = new Set(Array.from({ length: 200 }, () => randomUUID()));
  assert.equal(made.size, 200);
  for (const id of made) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("the fallback loads before every other module", () => {
  const first = fs.readFileSync(new URL("../js/main.js", import.meta.url), "utf8").match(/^import .*$/m)[0];
  assert.match(first, /uuid_fallback\.js/);
});
