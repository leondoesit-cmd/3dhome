import test from "node:test";
import assert from "node:assert/strict";
import { inspectTest, testFiles } from "../tools/comment_assertions.mjs";

function fixtureWithComment() {
  // sentinelForGate
  return true;
}
function fixtureWithCode() {
  return "sentinelForGate";
}

test("the gate discovers UIKit tests and checks comments within the extracted function", async () => {
  assert.ok((await testFiles()).includes("uikit/tests/document_ops.test.mjs"));
  const fixture = `
    const src = readFileSync(new URL("../../tests/comment_assertions.test.mjs", import.meta.url));
    {
      const body = sourceFunctionText(src, "fixtureWithComment");
      assert.match(body, /sentinelForGate/);
    }
    {
      const body = sourceFunctionText(src, "fixtureWithCode");
      assert.match(body, /sentinelForGate/);
    }`;
  const result = await inspectTest("uikit/tests/fixture.test.mjs", fixture);
  assert.equal(result.checked, 2);
  assert.equal(result.hits.length, 1);
  assert.match(result.hits[0], /#fixtureWithComment/);
});
