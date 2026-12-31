import { openLayers, openCabinetTabDrawer } from '../js/pro_drawers.js';
import { openToolsSheet } from '../js/pro_compact.js';
import { unitFor } from '../js/ui_dim_knob.js';
import { unitLabel } from '../js/display_units.js';
import test from "node:test";
import assert from "node:assert/strict";
import { commitSheetSize, sheetLift, besideShift, phoneState, hideUndo, coveredBy, choosePlace, placeBar, selectionBox, selectionKey, pinsFit, pendingClearance } from "../js/studio_shell/place_bar.js";
import { SELECTION_ACTIONS, selectionActions, selectionKind } from "../js/studio_tasks.js";

const at = (x, z) => [x, z], bar = { width: 200, height: 40 }, region = { left: 100, top: 50, right: 900, bottom: 700 };
const doc = { nodes: { a: { x: 0, z: 0 }, b: { x: 400, z: 0 } }, walls: [{ id: 7, a: "a", b: "b" }] };

test("phone sizes use the original selection, one inspector edit apiece, and drop a removed target", () => {
  for (const [kind, list] of [["item", "items"], ["wall", "walls"], ["opening", "openings"], ["room", null]]) {
    const ref = kind === "room" ? "a" : { id: 1 };
    const target = { kind, ref }, next = { kind, ref: kind === "room" ? "b" : { id: 2 } };
    const doc = { sel: next, [list]: [ref, next.ref] };
    const source = new EventTarget(), events = [];
    source.value = "42";
    for (const type of ["focus", "input", "change", "blur"]) source.addEventListener(type, () => {
      assert.equal(doc.sel, target);
      events.push(type);
    });
    assert.equal(commitSheetSize(doc, target, source, "74", () => true), "74");
    assert.deepEqual(events, ["focus", "input", "change", "blur"]);
    assert.equal(doc.sel, next);
    assert.equal(source.value, "42");
    doc[list].shift();
    assert.equal(commitSheetSize(doc, target, source, "55", () => false), undefined);
    assert.equal(events.length, 4);
  }
});

test("phone fields use the inspector unit for each domain", () => {
  for (const [id, domain] of [["i_w", "furniture"], ["w_len", "rooms"], ["w_th", "details"], ["o_h", "openings"], ["r_d", "rooms"]]) {
    assert.equal(unitFor({ id, getAttribute: () => null }), unitLabel(domain));
  }
});

test("phone layout reserves idle 3D navigation and restores the sheet after a hold", () => {
  const state = { editor: "plan", view: "3d", overlay: false, busy: false, held: false, selected: false };
  assert.deepEqual(phoneState(state), { armed: true, pick: false });
  state.view = "plan";
  state.selected = true;
  assert.equal(phoneState(state).pick, true);
  assert.equal(phoneState({ ...state, held: true }).pick, false);
  assert.equal(phoneState({ ...state, overlay: true, busy: true }).armed, false);
  assert.equal(phoneState({ ...state, editor: "cab" }).pick, false);
  assert.equal(sheetLift({ top: 160, bottom: 490 }, 430), 60);
  assert.equal(sheetLift({ top: 160, bottom: 490 }, 310), 104);
  assert.equal(sheetLift({ top: 160, bottom: 310 }, 430), 0);
  assert.equal(hideUndo(89, false, 42), true);
  assert.equal(hideUndo(131, true, 42), true);
  assert.equal(hideUndo(132, true, 42), false);
});

test("compact navigation opens the editor grid, layers and the cabinet tab's owning drawer", t => {
  const clicks = [], classes = new Set(["pro-compact"]);
  classes.contains = classes.has;
  const button = key => ({ classList: { contains: () => false }, click: () => clicks.push(key) });
  globalThis.document = {
    body: { classList: classes },
    getElementById: id => button(id),
    querySelector: selector => selector.includes("data-pane") ?
      { closest: () => ({ dataset: { side: selector.includes("fams") ? "L" : "R" } }) } : button(selector),
  };
  globalThis.window = { __proShowLeftTab: id => clicks.push(id) };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  for (const editor of ["plan", "model", "cab"]) openToolsSheet(editor);
  openCabinetTabDrawer("fams");
  openCabinetTabDrawer("hw");
  openLayers();
  classes.add("ps-layers-open");
  openLayers();
  classes.delete("pro-compact");
  openLayers();
  assert.deepEqual(clicks, [
    '#mobile-nav [data-mnav="tools"]', '#md-nav [data-mdnav="cmd"]', '#cabdes .cb-m-nav [data-cbnav="tools"]',
    '#cabdes.cb-compact [data-cbnav="design"]', '#cabdes.cb-compact [data-cbnav="props"]', "psLayersChip", "layers",
  ]);
});

test("automatic clearance waits for release and checks the selected object", () => {
  const pan = pendingClearance();
  const sofa = { kind: "item", ref: { id: 1 } };
  pan.begin(1);
  pan.request(sofa);
  assert.equal(pan.take(sofa), false);
  pan.begin(2);
  pan.end(1);
  assert.equal(pan.take(sofa), false);
  pan.end(2);
  assert.equal(pan.take(sofa), true);
  assert.equal(pan.take(sofa), false);
  pan.request(sofa);
  assert.equal(pan.take({ kind: "item", ref: { id: 2 } }), false);
  assert.equal(pan.take(sofa), false);
});

test("the pin threshold counts only the columns that take drawing space", () => {
  assert.equal(pinsFit(1060, 80, 260, 300), true);
  assert.equal(pinsFit(1059, 80, 260, 300), false);
  assert.equal(pinsFit(800, 80, 260, 0), true);
});

test("selection identity follows members, not just their count", () => {
  const key = (...ids) => selectionKey({ kind: "items", refs: ids.map(id => ({ id })) });
  assert.equal(key(1, 2), key(2, 1));
  assert.notEqual(key(1, 2), key(1, 3));
  assert.notEqual(selectionKey({ kind: "node", ref: 1 }), selectionKey({ kind: "node", ref: 2 }));
});

test("the bar offers quarter turns for both kinds of furniture selection", () => {
  for (const kind of ["item", "items"]) assert.equal(selectionActions(kind)[0].tool.bind, "act:rotSel90");
});

test("the box follows a turned item, a wall and a door", () => {
  const turned = selectionBox({ kind: "item", ref: { x: 100, z: 100, w: 200, d: 80, rot: 90 } }, doc, at);
  assert.deepEqual([turned.left, turned.top, turned.right, turned.bottom].map(v => Math.round(v) + 0), [60, 0, 140, 200]);
  assert.equal(selectionBox({ kind: "wall", ref: doc.walls[0] }, doc, at).right, 400);
  const door = selectionBox({ kind: "opening", ref: { wall: 7, s: 200, width: 90 } }, doc, at);
  assert.deepEqual([door.left, door.right], [155, 245]);
  assert.equal(selectionBox({ kind: "opening", ref: { wall: 99, s: 1, width: 1 } }, doc, at), null);
  assert.equal(selectionBox(null, doc, at), null);
});
test("an opening follows the arc length of its curved wall", () => {
  const curved = { ...doc, walls: [{ ...doc.walls[0], bulge: 1 }] };
  const box = selectionBox({ kind: "opening", ref: { wall: 7, s: Math.PI * 100, width: 100 } }, curved, at);
  assert.equal(Math.round(box.top), -200);
  assert.equal(Math.round(box.left), 151);
  assert.equal(Math.round(box.right), 249);
});

test("the bar refuses a region smaller than its controls", () => {
  const box = { left: 100, right: 200, top: 100, bottom: 200 };
  assert.equal(placeBar(box, bar, { ...region, right: 299 }), null);
  assert.equal(placeBar(box, bar, { ...region, bottom: 89 }), null);
});

test("the bar stands under the object, over it near the bottom, inside when it fills the view", () => {
  assert.deepEqual(placeBar({ left: 400, right: 500, top: 100, bottom: 200 }, bar, region), { left: 350, top: 228 });
  assert.deepEqual(placeBar({ left: 400, right: 500, top: 500, bottom: 690 }, bar, region), { left: 350, top: 432 });
  assert.equal(placeBar({ left: 0, right: 1000, top: 0, bottom: 800 }, bar, region).top, 660);
});
test("the bar never leaves the free region and hides with an object that is out of view", () => {
  assert.equal(placeBar({ left: 90, right: 130, top: 100, bottom: 200 }, bar, region).left, 100);
  assert.equal(placeBar({ left: 860, right: 890, top: 100, bottom: 200 }, bar, region).left, 700);
  assert.equal(placeBar({ left: 0, right: 60, top: 100, bottom: 200 }, bar, region), null);
});
test("each kind of selection offers up to five working tools", () => {
  for (const [kind, wanted] of Object.entries(SELECTION_ACTIONS)) {
    const got = selectionActions(kind);
    assert.equal(got.length, wanted.length, kind);
    assert.ok(got.length >= 2 && got.length <= 5, kind);
  }
  assert.deepEqual(selectionActions("nothing"), []);
  // the bar of a wall or door lies over the room beside it, where the next click goes
  for (const kind of ["wall", "opening"])
    for (const a of selectionActions(kind)) assert.equal(!!a.menu, /Delete|Demolish/.test(a.path), kind + " " + a.path);
});
test("a piece under the panel moves clear of it, never past the other side", () => {
  assert.equal(coveredBy({ left: 850, right: 950 }, region), 50);
  assert.equal(coveredBy({ left: 200, right: 300 }, region), 0);
  assert.equal(coveredBy({ left: 120, right: 1200 }, region), 20);
  assert.equal(coveredBy(null, region), 0);
});
test("casework offers its designer first; a sofa does not", () => {
  const first = ref => selectionActions(selectionKind({ kind: "item", ref }))[0].tool.bind;
  assert.equal(first({ type: "wardrobe" }), "click:#cabDesignBtn");
  assert.equal(first({ type: "sofa" }), "act:rotSel90");
  assert.equal(selectionKind({ kind: "wall", ref: {} }), "wall");
  assert.equal(selectionKind(null), undefined);
});
test("the bar steps past the distances painted beside the piece, and stays whole", () => {
  const free = { left: 0, top: 0, right: 1000, bottom: 700 }, box = { left: 480, right: 520, top: 300, bottom: 340 }, bar = { width: 400, height: 40 };
  const beside = { x: 510, y: 372, w: 60, h: 24 }, aside = { x: 900, y: 372, w: 60, h: 24 };
  assert.equal(placeBar(box, bar, free).top, 368);
  assert.equal(placeBar(box, bar, free, 28, [beside]).top, 392);
  assert.equal(placeBar(box, bar, free, 28, [aside]).top, 368);
  const low = { ...free, bottom: 410 };
  assert.ok(placeBar(box, bar, low, 28, [beside]).top + bar.height <= low.bottom);
});
test("a tall room with no space above or below gets the bar beside it, on whichever side is free", () => {
  const tall = { top: 60, bottom: 690 }, middle = r => r.top + bar.height / 2;
  const right = placeBar({ ...tall, left: 200, right: 400 }, bar, region);
  assert.ok(right.left >= 428 && right.left + bar.width <= region.right);
  assert.ok(Math.abs(middle(right) - 375) <= 1);
  const left = placeBar({ ...tall, left: 600, right: 850 }, bar, region);
  assert.ok(left.left + bar.width <= 572 && left.left >= region.left);
});
test("numbers stacked under a room send the bar over it, not far down onto the next rooms", () => {
  const free = { left: 0, top: 0, right: 1000, bottom: 800 }, box = { left: 300, right: 500, top: 300, bottom: 430 };
  const stacked = [470, 495, 520].map(y => ({ x: 400, y, w: 40, h: 24 }));
  assert.equal(placeBar(box, bar, free, 28, stacked).top, 300 - 28 - bar.height);
  // a number over it too: it still covers none of them
  const all = [...stacked, { x: 400, y: 250, w: 40, h: 24 }], at = placeBar(box, bar, free, 28, all);
  for (const n of all) assert.ok(clearOf(n, at), JSON.stringify([n, at]));
});
const clearOf = (n, at) => at.top >= n.y + n.h / 2 || at.top + bar.height <= n.y - n.h / 2 || at.left >= n.x + n.w / 2 || at.left + bar.width <= n.x - n.w / 2;
test("the bar slides a little sideways off a number rather than far from its room", () => {
  const free = { left: 0, top: 0, right: 1000, bottom: 800 }, box = { left: 300, right: 500, top: 100, bottom: 430 };
  const wall = [470, 520, 570].map(y => ({ x: 310, y, w: 40, h: 30, cost: 45 })), at = choosePlace(box, bar, free, 28, wall);
  assert.ok(wall.every(n => clearOf(n, at)), JSON.stringify(at));
  assert.deepEqual([at.side, at.top], ["under", 458]);
});
test("a large room holds the bar itself when names fill everything around it", () => {
  const free = { left: 0, top: 0, right: 700, bottom: 600 }, box = { left: 20, right: 680, top: 60, bottom: 500 };
  const under = [60, 160, 260, 360, 460, 560, 660].map(x => ({ x, y: 550, w: 90, h: 24 })), at = choosePlace(box, bar, free, 28, under);
  assert.equal(at.side, "within");
  assert.ok(at.top > box.top && at.top + bar.height < box.bottom);
  // a small one never does
  assert.notEqual(choosePlace({ left: 250, right: 450, top: 380, bottom: 500 }, bar, free, 28, under).side, "within");
});
test("the bar keeps its side while two places are about as good", () => {
  const free = { left: 0, top: 0, right: 1000, bottom: 800 }, box = { left: 300, right: 500, top: 300, bottom: 430 };
  const sides = y => ["under", "over"].map(last => choosePlace(box, bar, free, 28, [{ x: 400, y, w: 40, h: 24 }], last).side);
  assert.deepEqual(sides(470), ["under", "over"]);
  assert.deepEqual(sides(700), ["under", "under"]);
});

test("a panel beside the drawing moves the picked box clear of it, but never off the other side", () => {
  const right = { left: 500, right: 840 }, left = { left: 8, right: 400 };
  assert.equal(besideShift({ left: 100, right: 300 }, right, 844), 0, "already clear");
  assert.equal(besideShift({ left: 400, right: 560 }, right, 844), 72, "moves left, 12 px clear");
  assert.equal(besideShift({ left: 40, right: 700 }, right, 844), 28, "a wide piece stops at the edge");
  assert.equal(besideShift({ left: 300, right: 500 }, left, 844), -112, "a Hebrew panel on the left moves it right");
});
