import test from "node:test";
import assert from "node:assert/strict";
import { findResults, matchRank, remembered, initialRow, prepareQuery, filletPriority, wireOptions, pickerRows } from "../js/studio_shell/find_rank.js";
import { FIND_WORDS, FIND_PHRASES } from "../js/studio_shell/find_words.js";
import { searchLibrary } from "../js/library_search.js";
import { studioTasks } from "../js/studio_tasks.js";
import { proLabel } from "../js/pro_catalog.js";

const tools = (editor, sketching = false) => studioTasks(editor).flatMap(task => task.main.concat(...task.more.map(g => g.tools)))
  .map(tool => ({ label: tool.label, bind: tool.bind, names: [proLabel(tool.label, "he")],
    aliases: tool.aliases, words: FIND_WORDS[editor][tool.label], phrases: FIND_PHRASES[editor][tool.label],
    priority: filletPriority(tool.bind, sketching) }));
import { FURN } from "../js/furniture_models.js";
import { CATALOG, SEARCH_ALIASES, flabels, furnitureNames, clabel, flabel } from "../js/furniture_meta.js";
import { registerShell, askShell, wireVoice } from "../js/pro_shell.js";

const first = (query, editor = "plan") => findResults(query, [{ id: "tools", rows: tools(editor) }])[0]?.rows[0].label;

test("touching and scrolling the list never activates an option, click activates once", () => {
  const list = new EventTarget(), option = {}, actions = [];
  wireOptions(list, target => target === option ? "Delete" : null, row => actions.push(row));
  const send = type => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, "target", { value: { closest: () => option } });
    list.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.ok(send("pointerdown"));
  send("pointermove");
  send("pointercancel");
  assert.deepEqual(actions, []);
  send("click");
  assert.deepEqual(actions, ["Delete"]);
});

test("cabinet picker includes hidden secondary types and skips disabled choices", () => {
  const chosen = [];
  const button = (text, disabled, hidden) => ({
    disabled, hidden, querySelector: tag => tag === "span" ? { textContent: text } : null,
    click: () => chosen.push(text),
  });
  const rows = pickerRows([button("Shelf"), button("TV", false, true), button("Drawer", true)]);
  assert.deepEqual(rows.map(row => row.label), ["Shelf", "TV"]);
  rows[1].run();
  assert.deepEqual(chosen, ["TV"]);
});

test("cancelling voice ignores late results and leaves a new session intact", t => {
  const sessions = [];
  class Recognition {
    constructor() { sessions.push(this); }
    start() {}
    abort() { this.aborted = true; }
  }
  const mic = new EventTarget(), holder = new EventTarget(), input = { value: "" }, final = [];
  mic.setAttribute = () => {};
  holder.classList = new Set();
  holder.classList.remove = holder.classList.delete;
  globalThis.window = { SpeechRecognition: Recognition };
  t.after(() => { delete globalThis.window; });
  wireVoice(input, mic, holder, text => final.push(text), () => "Find");
  mic.dispatchEvent(new Event("click"));
  holder.dispatchEvent(new Event("cancel-voice"));
  assert.ok(sessions[0].aborted);
  mic.dispatchEvent(new Event("click"));
  const result = { resultIndex: 0, results: [Object.assign([{ transcript: "wall" }], { isFinal: true })] };
  sessions[0].onresult(result);
  sessions[0].onend();
  assert.equal(input.value, "");
  assert.ok(holder.classList.has("listening"));
  sessions[1].onresult(result);
  sessions[1].onend();
  assert.deepEqual(final, ["wall"]);
});

test("ordinary queries precede Ask and a solid uses feature fillet", () => {
  const library = { catalog: CATALOG, furn: FURN, label: flabel, labels: flabels, shelf: clabel, aliases: SEARCH_ALIASES };
  const ask = { label: "Ask" };
  for (const query of ["כיסא", "chairs"]) {
    const parts = searchLibrary(query, library, true).map(type => ({ label: flabel(type), names: [type, ...furnitureNames(type)], rank: 6 }));
    const groups = findResults(query, [{ id: "tools", rows: tools("plan") }, { id: "parts", rows: parts }], ask);
    assert.equal(groups[0].id, "parts", query);
    assert.equal(groups[0].rows[0].names[0], "chair", query);
  }
  const cases = [
    ["plan", "add wall", "tool:wall"], ["plan", "הוסף קיר", "tool:wall"],
    ["plan", "new wall", "tool:wall"], ["plan", "insert wall", "tool:wall"], ["plan", "להוסיף קיר", "tool:wall"],
    ["model", "round edge", "mcmd:filletfeature"], ["model", "bill of materials", "mcmd:bom"],
    ["model", "open step file", "mcmd:stepin"], ["cab", "side by side", "cab:tool:vwall"],
    ["cab", "add shelf", "cab:tool:hwall"], ["cab", "הוסף מדף", "cab:tool:hwall"],
  ];
  for (const [editor, query, bind] of cases) {
    const groups = findResults(query, [{ id: "tools", rows: tools(editor) }], ask);
    assert.equal(groups[0].rows[0].bind, bind, query);
  }
  const sketch = findResults("round edge", [{ id: "tools", rows: tools("model", true) }], ask);
  assert.equal(sketch[0].rows[0].bind, "mcmd:sketchfillet");
});

test("manual Ask takes an explicit choice, and assistant requests bypass command recognition", () => {
  const manual = { label: "Ask", manual: true };
  const groups = findResults("nothing here today", [{ id: "tools", rows: tools("plan") }], manual);
  assert.deepEqual(groups.map(group => group.id), ["noMatch", "ask"]);
  assert.equal(initialRow(groups.flatMap(group => group.rows), true), -1);
  assert.equal(initialRow([{ label: "Wall" }, manual], true), 0);
  const asked = [];
  registerShell({ ask: () => assert.fail("command recognition"), askAssistant: text => asked.push(text) });
  for (const text of ["Delete", "W12"]) assert.equal(askShell("plan", text), true);
  assert.deepEqual(asked, ["Delete", "W12"]);
});

test("a long specification keeps its full assistant text and a bounded preview and match", () => {
  const text = "מידה 120.5 ".repeat(500).trim();
  const { original, preview, query } = prepareQuery(text);
  assert.equal(original, text);
  assert.ok(preview.length <= 96);
  assert.ok(query.length <= 128);
});

test("home objects match their bilingual names, room and part code", () => {
  const sofa = { label: "Sofa", names: [flabels("sofa")], context: "Living room", aliases: ["F2"] };
  for (const query of ["sofa living room", "ספה", "F2"]) assert.ok(matchRank(query, sofa) >= 0, query);
  for (const name of ["Wall", "Door", "Window"]) {
    const row = { label: "W12", names: [name, proLabel(name, "he")] };
    assert.equal(matchRank(name, row), 0);
    assert.equal(matchRank(proLabel(name, "he"), row), 0);
  }
});

test("everyday words find the tool a newcomer means, in both languages", () => {
  const wanted = {
    plan: { "wall": "Wall", "add room": "Rectangle", "socket": "Electrical", "print": "Print sheet", "price": "Cost estimate", "flooring": "Room floor", "copy": "Duplicate", "measure": "Distance",
      "קיר": "Wall", "שקע": "Electrical", "מחיר": "Cost estimate", "מזגן": "Air con", "autocad": "DXF", "sockets": "Electrical", "pipes": "Water", "wheelchair": "Code check", "north": "Sun & sky", "new project": "New plan", "להרוס קיר": "Erase", "קנה מידה": "Professional drawing" },
    model: { "hole": "Hole wizard", "round edge": "Fillet", "weight": "Mass props", "hollow": "Shell", "extrude": "Extrude", "cut": "Extrude cut", "dimension": "Smart dimension", "פרמטרים": "Variables" },
    cab: { "shelf": "Horizontal partition", "hinges": "Hardware", "quote": "Quote", "shelves": "Horizontal partition", "plinth": "Inspector", "cutting plan": "Cut plan & production", "קנט": "Materials" },
  };
  for (const [editor, words] of Object.entries(wanted)) for (const [query, label] of Object.entries(words)) assert.equal(first(query, editor), label, `${editor}: ${query}`);
});

test("the Parts list is searchable by BOM and its Hebrew name", () => {
  for (const query of ["BOM", "bill of materials", "רשימת חלקים"]) {
    assert.equal(first(query, "model"), "Parts list");
  }
});

test("a slip of the finger still finds the tool; nonsense finds nothing", () => {
  assert.equal(first("widnow"), "Window");
  assert.equal(first("dimenson"), "Dimension");
  assert.equal(first("qqqq"), undefined);
  assert.equal(first("zoom"), undefined, "not Room presets");
  assert.equal(first("cut", "model"), "Extrude cut", "a whole word before the start of another");
  // a guess is not listed beside a real match
  const sources = [{ id: "parts", rows: [{ label: "Mirror" }] }, { id: "tools", rows: [{ label: "Mirrow" }] }];
  assert.deepEqual(findResults("mirror", sources).map(g => g.id), ["parts"]);
  assert.equal(matchRank("", { label: "Wall" }), -1);
});

test("the exact name comes first, whatever group it is in", () => {
  const sources = [{ id: "tools", rows: [{ label: "Sofa check" }] }, { id: "parts", rows: [{ label: "Sofa" }] }];
  assert.deepEqual(findResults("sofa", sources).map(g => g.id), ["parts", "tools"]);
});

test("the assistant is always a visible row: last for a name, first for a request", () => {
  const sources = [{ id: "tools", rows: tools("plan") }], ask = { label: "ask" };
  const ids = query => findResults(query, sources, ask).map(g => g.id);
  assert.deepEqual(ids("wall"), ["tools", "ask"]);
  assert.deepEqual(ids("make the living room bigger"), ["noMatch", "ask"]);
  assert.deepEqual(ids("zzzz"), ["noMatch", "ask"]);
  assert.equal(ids("PDF plan → walls")[0], "tools");
  assert.deepEqual(findResults("zzzz", sources), []);
});

test("every tool given everyday words exists", () => {
  for (const [editor, words] of Object.entries(FIND_WORDS)) {
    const names = new Set(tools(editor).map(row => row.label));
    for (const name of Object.keys(words)) assert.ok(names.has(name), `${editor}: ${name}`);
  }
});

test("recent tools: newest first, no repeats, a short list", () => {
  assert.deepEqual(remembered(["a", "b", "c"], "c"), ["c", "a", "b"]);
  assert.equal(remembered(["a", "b", "c", "d", "e", "f"], "g").length, 6);
});

test("the parts search matches names, shelves and everyday names", () => {
  const given = {
    furn: { sofa: { label: "ספה" }, armChair: { label: "כורסה" } }, aliases: { sofa: "couch" },
    label: type => ({ sofa: "Sofa", armChair: "Armchair" })[type], shelf: x => x.en,
    catalog: [{ en: "Living room", label: "סלון", sub: [{ en: "Seats", label: "ישיבה", items: ["sofa", "armChair", "gone"] }] }],
  };
  assert.deepEqual(searchLibrary("couch", given), ["sofa"]);
  assert.deepEqual(searchLibrary("living seats", given), ["sofa", "armChair"]);
  assert.deepEqual(searchLibrary("כורסה", given), ["armChair"]);
  assert.deepEqual(searchLibrary(" ", given), []);
  assert.deepEqual(searchLibrary("oom", given), ["sofa", "armChair"]);
  assert.deepEqual(searchLibrary("oom", given, true), []);
  assert.deepEqual(searchLibrary("room", given, true), ["sofa", "armChair"]);
});

test("another editor's tools show only when this one has nothing as close", () => {
  const rows = names => names.map(label => ({ label }));
  const ids = q => findResults(q, [
    { id: "tools", rows: rows(["Wall", "Wall texture"]) },
    { id: "elsewhere", rows: rows(["Sloped ceiling", "Wall mount"]), fallback: true },
  ]).map(g => g.id);
  assert.deepEqual(ids("sloped ceiling"), ["elsewhere"]);
  assert.deepEqual(ids("wall"), ["tools"]);
  assert.deepEqual(ids("wall mount"), ["elsewhere"]);
  assert.deepEqual(ids("slopde ceiling"), [], "a guess at a typo stays with this editor");
});

test("a question goes to the assistant and shows the tools it is about below", () => {
  const ask = { label: "Ask" };
  for (const [question, tool] of [["כמה עולה הדירה", "Cost estimate"], ["איפה אפשר לשנות צבע של קיר", "Wall texture"],
    ["how much does the flat cost", "Cost estimate"], ["how do I print the plan?", "Print sheet"]]) {
    const groups = findResults(question, [{ id: "tools", rows: tools("plan") }], ask);
    assert.equal(groups[0].id, "ask", question);
    assert.ok(groups[1]?.rows.some(r => r.label === tool), question + ": " + groups[1]?.rows.map(r => r.label));
  }
  assert.deepEqual(findResults("תוסיף ענן ורוד לסלון", [{ id: "tools", rows: tools("plan") }], ask).map(g => g.id), ["noMatch", "ask"]);
});

test("a room named inside a request is offered below the assistant", () => {
  const ask = { label: "Ask" };
  const rooms = [["Kitchen", "Living Room", "Bedroom 2"], ["מטבח", "סלון", "חדר שינה 2"]].map(names => names.map(label => ({ label, subject: true })));
  const named = (text, list) => findResults(text, [{ id: "tools", rows: [{ label: "Wall" }] }, { id: "home", rows: [...list, { label: "Chair" }] }], ask);
  for (const [text, list, room] of [["make the kitchen 30 cm wider", rooms[0], "Kitchen"], ["put a big plant in the living room please", rooms[0], "Living Room"],
    ["תרחיב את המטבח ב-30", rooms[1], "מטבח"], ["תוסיף ענן ורוד לסלון", rooms[1], "סלון"], ["שים שולחן בחדר שינה 2", rooms[1], "חדר שינה 2"]]) {
    const groups = named(text, list);
    assert.deepEqual(groups.map(g => g.id), ["ask", "home"], text);
    assert.deepEqual(groups[1].rows.map(r => r.label), [room], text);
  }
  assert.deepEqual(named("make everything nicer today", rooms[0]).map(g => g.id), ["noMatch", "ask"]);
});
