import test from "node:test";
import assert from "node:assert/strict";
import {
  RECENT_COMMANDS_KEY, RECENT_COMMANDS_LIMIT, commandLocation, commandLocationIndex, commandSearchRows,
  commandSearchText, highlightSegments, matchCommands, proRibbonLocationEntries, pushRecentCommand,
  readRecentCommands, rememberRecentCommand, shortcutKeys,
  withRibbonNames,
} from "../js/modeler_command_search.js";
import { proLabel, proTools } from "../js/pro_catalog.js";

const CATALOG = [
  { id: "select", label: "Select", group: "Sketch", shortcut: "V", terms: "cursor move" },
  { id: "wall", label: "Line", group: "Sketch", shortcut: "L", terms: "line chain profile" },
  { id: "extrudecut", label: "Extruded cut", group: "Features", terms: "pocket remove" },
  { id: "extrude", label: "Extrude", group: "Features", terms: "boss pad" },
  { id: "filletfeature", label: "Fillet", group: "Features", terms: "round edge" },
  { id: "centerrectangle", label: "Center rectangle", group: "Sketch", terms: "symmetric" },
  { id: "measure", label: "Measure", group: "Evaluate", shortcut: "Ctrl+Shift+M" },
];
const LOCATIONS = commandLocationIndex([
  { id: "extrude", tab: "Features", group: "Start" },
  { id: "extrudecut", tab: "Features", group: "Start" },
  { id: "filletfeature", tab: "Features", group: "Finish" },
  { id: "wall", tab: "Sketch", group: "Sketch" },
  { id: "extrude", tab: "Evaluate", group: "Elsewhere" },
]);

function memoryStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
}

test("ranks exact, prefix, word-start, contains, then all-words matches", () => {
  const ids = (q) => matchCommands(CATALOG, q, LOCATIONS).map((h) => h.command.id);
  assert.deepEqual(ids("extrude"), ["extrude", "extrudecut"]);
  assert.deepEqual(ids("EXTR"), ["extrudecut", "extrude"], "same rank keeps catalog order");
  assert.deepEqual(ids("cut"), ["extrudecut"]);
  assert.deepEqual(ids("rect"), ["centerrectangle"]);
  assert.deepEqual(ids("ude"), ["extrudecut", "extrude"]);
  // every word somewhere: label + terms + ribbon place + shortcut
  assert.deepEqual(ids("fillet finish"), ["filletfeature"]);
  assert.deepEqual(ids("round"), ["filletfeature"]);
  assert.deepEqual(ids("shift+m"), ["measure"]);
  assert.deepEqual(ids("nothing like this"), []);
});

test("a match says which letters of the label to draw bold", () => {
  const [hit] = matchCommands(CATALOG, "cut", LOCATIONS);
  assert.deepEqual(highlightSegments(hit.command.label, hit.ranges), [
    { text: "Extruded ", hit: false }, { text: "cut", hit: true },
  ]);
  const [multi] = matchCommands(CATALOG, "rect cent", LOCATIONS);
  assert.deepEqual(highlightSegments(multi.command.label, multi.ranges).filter((s) => s.hit).map((s) => s.text), ["Cent", "rect"]);
  // a term-only match highlights nothing but still matches
  const [term] = matchCommands(CATALOG, "pocket", LOCATIONS);
  assert.deepEqual(highlightSegments(term.command.label, term.ranges), [{ text: "Extruded cut", hit: false }]);
  assert.deepEqual(highlightSegments("abc", [[1, 2], [0, 2], [5, 9]]), [{ text: "ab", hit: true }, { text: "c", hit: false }]);
});

test("location is the ribbon tab › group, else the catalog group", () => {
  assert.equal(commandLocation(CATALOG[3], LOCATIONS), "Features › Start", "first ribbon place wins");
  assert.equal(commandLocation(CATALOG[4], LOCATIONS), "Features › Finish");
  assert.equal(commandLocation(CATALOG[6], LOCATIONS), "Evaluate", "no ribbon button: catalog group");
  assert.equal(commandLocationIndex([{ id: "x", tab: " ", group: "" }]).x, undefined);
});

test("the pro ribbon's catalog gives model-editor commands their tab › group, in either language", () => {
  const en = commandLocationIndex(proRibbonLocationEntries(proTools("model")));
  assert.equal(en.wall, "Sketch › Draw");
  assert.equal(en.extrude, "Features › Add");
  assert.equal(en.filletfeature, "Features › Edit");
  const he = commandLocationIndex(proRibbonLocationEntries(proTools("model"), (text) => proLabel(text, "he")));
  assert.equal(he.extrude, proLabel("Features", "he") + " › " + proLabel("Add", "he"));
  assert.notEqual(he.extrude, en.extrude);
  // planner tools and sketch relations are not model-editor commands
  assert.deepEqual(proRibbonLocationEntries([
    { bind: "tool:wall", tab: "Draw", group: "Walls" }, { bind: "mrel:equal", tab: "Sketch", group: "Relations" }, {},
  ]), []);
});

test("shortcuts split into key caps", () => {
  assert.deepEqual(shortcutKeys("Ctrl+Shift+M"), ["Ctrl", "Shift", "M"]);
  assert.deepEqual(shortcutKeys("L"), ["L"]);
  assert.deepEqual(shortcutKeys("Ctrl++"), ["Ctrl", "+"]);
  assert.deepEqual(shortcutKeys(""), []);
  assert.deepEqual(shortcutKeys(undefined), []);
});

test("recent commands: most recent first, unique, capped, Select skipped", () => {
  const storage = memoryStorage();
  assert.deepEqual(readRecentCommands(storage), []);
  rememberRecentCommand(storage, "extrude");
  rememberRecentCommand(storage, "filletfeature");
  rememberRecentCommand(storage, "select");
  assert.deepEqual(rememberRecentCommand(storage, "extrude"), ["extrude", "filletfeature"]);
  assert.equal(storage.map.get(RECENT_COMMANDS_KEY), JSON.stringify(["extrude", "filletfeature"]));
  let list = [];
  for (let i = 0; i < 20; i++) list = pushRecentCommand(list, "c" + i);
  assert.equal(list.length, RECENT_COMMANDS_LIMIT);
  assert.equal(list[0], "c19");
});

test("recent commands survive storage that is missing, throws or holds junk", () => {
  const throwing = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceeded"); } };
  assert.deepEqual(readRecentCommands(throwing), []);
  assert.deepEqual(rememberRecentCommand(throwing, "extrude"), []);
  assert.deepEqual(readRecentCommands(() => { throw new Error("no localStorage"); }), []);
  assert.deepEqual(rememberRecentCommand(null, "extrude"), []);
  assert.deepEqual(readRecentCommands(memoryStorage({ [RECENT_COMMANDS_KEY]: "{not json" })), []);
  assert.deepEqual(readRecentCommands(memoryStorage({ [RECENT_COMMANDS_KEY]: '{"a":1}' })), []);
  assert.deepEqual(readRecentCommands(memoryStorage({ [RECENT_COMMANDS_KEY]: '["wall",3,"wall","",null,"extrude"]' })), ["wall", "extrude"]);
  const readOnly = memoryStorage({ [RECENT_COMMANDS_KEY]: '["wall"]' });
  readOnly.setItem = () => { throw new Error("QuotaExceeded"); };
  assert.deepEqual(rememberRecentCommand(readOnly, "extrude"), ["wall"], "a failed write reports the stored list");
});

test("empty query lists recent commands first, then the catalog; a query lists matches", () => {
  const empty = commandSearchRows(CATALOG, "  ", { locations: LOCATIONS, recent: ["filletfeature", "gone", "wall"], limit: 5 });
  assert.deepEqual(empty.map((r) => [r.command.id, r.section]), [
    ["filletfeature", "recent"], ["wall", "recent"], ["select", "all"], ["extrudecut", "all"], ["extrude", "all"],
  ]);
  assert.equal(empty[0].location, "Features › Finish");
  assert.deepEqual(empty[1].keys, ["L"]);
  assert.deepEqual(empty[0].segments, [{ text: "Fillet", hit: false }]);

  const none = commandSearchRows(CATALOG, "", { limit: 3 });
  assert.deepEqual(none.map((r) => r.section), ["all", "all", "all"]);

  const found = commandSearchRows(CATALOG, "meas", { locations: LOCATIONS, recent: ["wall"] });
  assert.deepEqual(found.map((r) => r.command.id), ["measure"]);
  assert.equal(found[0].section, "match");
  assert.deepEqual(found[0].keys, ["Ctrl", "Shift", "M"]);
  assert.deepEqual(found[0].segments, [{ text: "Meas", hit: true }, { text: "ure", hit: false }]);
  assert.equal(commandSearchRows(CATALOG, "e", { limit: 2 }).length, 2);
});

test("headings follow the UI language", () => {
  assert.equal(commandSearchText("recent", "en"), "Recent");
  assert.equal(commandSearchText("recent", "he"), "אחרונים");
  assert.equal(commandSearchText("all", "en"), "Commands");
});

test("the name printed on a ribbon button finds its command, in Hebrew too", () => {
  const catalog = withRibbonNames([{ id: "patternfeature", label: "שכפול" }, { id: "other", label: "אחר" }],
    proTools("model"), (text) => proLabel(text, "he"));
  assert.deepEqual(matchCommands(catalog, "מערך").map((hit) => hit.command.id), ["patternfeature"]);
});

test("of two commands with the same name the one that can run now comes first", () => {
  const twins = [{ id: "direct", label: "Revolve", available: () => false }, { id: "feature", label: "Revolve", available: () => true }];
  assert.deepEqual(matchCommands(twins, "revolve").map((hit) => hit.command.id), ["feature", "direct"]);
});
