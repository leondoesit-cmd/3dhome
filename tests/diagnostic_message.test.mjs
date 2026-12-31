import test from "node:test";
import assert from "node:assert/strict";
import { diagnosticText } from "../js/modeler/diagnostic_message.js";

test("rebuild problems are worded in the language of the editor", () => {
  const loose = { code: "under-constrained-sketch", dof: 23, message: "Outline has 23 degrees of freedom" };
  assert.equal(diagnosticText(loose, "Outline", false), "Outline has 23 degrees of freedom");
  assert.equal(diagnosticText({ ...loose, dof: 1 }, "Outline", false), "Outline has 1 degree of freedom");
  assert.match(diagnosticText(loose, "Outline", true), /Outline.*נותרו 23 דרגות חופש/);
  const lost = { code: "missing-topology-reference", message: "Fillet 1 has a missing topology reference face_9" };
  assert.equal(diagnosticText(lost, "", false), "Fillet 1 lost a selected face or edge");
  assert.doesNotMatch(diagnosticText(lost, "", true), /face_9|lost/);
  assert.equal(diagnosticText({ code: "other", message: "As said" }, "", true), "As said");
});
