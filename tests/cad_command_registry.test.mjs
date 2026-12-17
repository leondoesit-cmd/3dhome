import test from "node:test";
import assert from "node:assert/strict";
import { buildCommandCatalog, FEATURE_COMMAND } from "../js/modeler_commands.js";
import { CAD_CAPABILITY_PREFIX, cadCommandCapabilities, featureParameterSchema, registerCadCommands } from "../js/modeler/cad_command_registry.js";
import { getCapability, listCapabilities } from "../js/core/tool_registry.js";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const catalog = () => buildCommandCatalog({
  t: (key) => key,
  editor: { docType: "part", def: { parts: [] }, kernelBusy: false, assembly: null },
  closedSketchProfile: () => null,
  activeParts: () => [],
});

test("every catalog command becomes one capability with a label and a place", () => {
  const commands = catalog(), caps = cadCommandCapabilities(commands, () => "");
  assert.ok(caps.filter((c) => c.help).length >= 40, "the written help travels with the commands");
  assert.equal(caps.length, new Set(commands.map((c) => c.id)).size);
  caps.forEach((cap) => {
    assert.ok(cap.id.startsWith(CAD_CAPABILITY_PREFIX));
    assert.equal(cap.target.kind, "cad-command");
    assert.ok(cap.label.en, cap.id + " has a label");
    assert.match(cap.location, /^Model editor/);
    if (cap.help) assert.ok(cap.help.en && cap.help.he, cap.id + " carries both languages");
  });
});

test("feature commands carry their parameter schema from the feature catalog", () => {
  const caps = cadCommandCapabilities(catalog(), () => "");
  const extrude = caps.find((c) => c.target.id === "extrude");
  assert.equal(extrude.featureType, "extrude");
  assert.equal(extrude.parameters.depth.type, "number");
  assert.equal(extrude.parameters.depth.default, 10);
  assert.deepEqual(extrude.parameters.endCondition.values.slice(0, 2), ["blind", "through-all"]);
  const inCatalog = new Set(catalog().map((c) => c.id));
  Object.entries(FEATURE_COMMAND).filter(([, id]) => inCatalog.has(id)).forEach(([type, id]) => {
    const cap = caps.find((c) => c.target.id === id);
    assert.equal(cap.featureType, type);
    assert.ok(cap.parameters && Object.keys(cap.parameters).length, id + " has parameters");
  });
  assert.equal(featureParameterSchema("no-such-feature"), null);
});

test("registering replaces the previous CAD set", () => {
  registerCadCommands(catalog(), (id) => (id === "extrude" ? "Features › Start" : ""));
  registerCadCommands(catalog(), (id) => (id === "extrude" ? "Features › Start" : ""));
  const cad = listCapabilities().filter((c) => c.source === "cad-command-catalog");
  assert.equal(cad.length, new Set(catalog().map((c) => c.id)).size, "no duplicates after a second registration");
  assert.equal(getCapability("cad.extrude").location, "Model editor › Features › Start");
  assert.equal(getCapability("cad.pushpull").help.en.split(". ").length, 2, "help travels with the capability");
});

test("agent tool search finds keyword-only CAD matches and returns their metadata", () => {
  registerCadCommands([{ id: "extrude", label: "Extrude", terms: "keyword-only query", shortcut: "E" }], () => "Features");
  const source = readFileSync(new URL("../js/agent_context.js", import.meta.url), "utf8");
  const search = new Function("listCapabilities", `${sourceFunctionText(source, "capabilityProjection")}\n${sourceFunctionText(source, "searchAgentTools")}\nreturn searchAgentTools;`)(listCapabilities);
  const result = search({ query: "keyword-only query" });
  assert.equal(result.total, 1);
  const [tool] = result.tools;
  assert.equal(tool.id, "cad.extrude");
  assert.equal(tool.keywords, "keyword-only query");
  assert.equal(tool.shortcut, "E");
  assert.equal(tool.parameters.depth.type, "number");
});
