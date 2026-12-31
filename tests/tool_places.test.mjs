/* Where a tool is, as the rail shows it: one answer for search, the AI's
   command map and the model editor's command list. */
import test from "node:test";
import assert from "node:assert/strict";
import { PRO_CATALOG, proTools } from "../js/pro_catalog.js";
import { studioTasks, taskPlaces, toolPlace } from "../js/studio_tasks.js";
import { commandLocationIndex, proRibbonLocationEntries } from "../js/modeler_command_search.js";
import { taskLocator } from "../js/modeler/cad_command_registry.js";
import { commandMap } from "../js/agent/command_map.js";
import { searchEditorCommands } from "../js/editor_agent.js";
import { searchPlace, TOOL_SEARCH_ENTRIES } from "../js/tool_search.js";

test("search distinguishes catalog labels sharing a binding in English and Hebrew", () => {
  const cases = [
    ["modeler", "mcmd:equations", "Variables", "Model editor › Reference", "עורך המודלים › ייחוס"],
    ["modeler", "mcmd:equations", "Equations", "Model editor › Sketch › Relations", "עורך המודלים › סקיצה › יחסים"],
    ["ribbon", "tool:point", "Reference point", "Measure", "מידות"],
    ["ribbon", "tool:point", "Point", "Draw › Rooms", "ציור › חדרים"],
    ["ribbon", "reveal:#warnPanel", "Warnings", "Check", "בדיקה"],
    ["ribbon", "reveal:#warnPanel", "Warnings & DOF", "Measure › Solve", "מידות › פתרון"],
    ["ribbon", "act:importjson", "Import JSON", "Project › File", "פרויקט › קובץ"],
    ["ribbon", "act:importjson", "GeoJSON", "Draw › Site", "ציור › אתר"],
  ];
  for (const [location, bind, catalogLabel, en, he] of cases) {
    const entry = { location, bind, catalogLabel, label: { en: catalogLabel + " · Editor", he: "כלי" } };
    assert.equal(searchPlace(entry, "en"), en, catalogLabel);
    assert.equal(searchPlace(entry, "he"), he, catalogLabel);
  }
  const point = TOOL_SEARCH_ENTRIES.find(entry => entry.id === "measure");
  assert.equal(point.place, "Measure");
  assert.equal(searchPlace(point, "he"), "מידות");
});

test("AI command search accepts renamed tasks in both languages and keeps catalog aliases", () => {
  const inspect = searchEditorCommands("model", "Inspect");
  assert.ok(inspect.some(hit => hit.label === "Mass props" && hit.place === "Inspect"));
  assert.deepEqual(searchEditorCommands("model", "בחינה"), inspect);
  assert.ok(searchEditorCommands("model", "Evaluate").some(hit => hit.label === "Mass props"));
  assert.ok(searchEditorCommands("model", "Custom props").some(hit => hit.label === "Custom properties"));
  assert.ok(searchEditorCommands("model", "משתנים").some(hit => hit.label === "Variables" && hit.place === "Reference"));
});

test("every tool of every editor has a place that starts with a task", () => {
  for (const editor of Object.keys(PRO_CATALOG)) for (const lang of ["en", "he"]) {
    const names = studioTasks(editor).map(task => task.name[lang]);
    for (const tool of proTools(editor)) {
      if (!tool.bind) continue;
      const place = toolPlace(editor, tool, lang);
      assert.ok(names.includes(place.split(" › ")[0]), `${editor} ${tool.label}: "${place}"`);
    }
  }
});

test("a main tool's place is its task alone, never “undefined”", () => {
  for (const lang of ["en", "he"]) {
    const index = commandLocationIndex(proRibbonLocationEntries(taskPlaces("model", lang)));
    assert.ok(Object.keys(index).length > 50);
    for (const [id, place] of Object.entries(index)) assert.doesNotMatch(place, /undefined/, id);
  }
  assert.equal(taskLocator()("extrude"), "Features");
  assert.equal(taskLocator()("no-such-command"), "");
});

test("the AI's directions name tasks, not the tabs of the old ribbon", () => {
  const names = { plan: studioTasks("plan"), model: studioTasks("model"), cab: studioTasks("cab") };
  for (const entry of commandMap()) {
    if (!entry.run.how) continue;
    for (const how of [entry.run.how, ...(entry.run.also || [])])
      assert.ok(names[entry.editor].some(task => how.startsWith(task.name.en + " › ")), entry.id + ": " + how);
  }
  for (const hit of searchEditorCommands("model", "extrude")) assert.match(hit.place, /^Features/);
});
