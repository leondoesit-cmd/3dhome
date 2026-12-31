import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp();
const { S, load, pointer, history } = app;
const { t } = await load("i18n");
const { runAction } = await load("ui/run_action");
const { pendingRoomPrompts, ensureFloors, captureFloor } = await load("floors");
after(() => app.close());

test("C46/C47. Repeated Save waits once for the drop or cancellation and writes the settled geometry", async ctx => {
  const writes = [];
  ctx.mock.method(localStorage, "setItem", (key, value) => {
    if (key === "home3d") writes.push(JSON.parse(value).spatial);
  });
  (await load("ui/keyboard")).wireKeyboardShortcuts();
  for (const end of ["pointerup", "pointercancel"]) {
    seed(S);
    Object.assign(S, { SC:1, OX:0, OY:0, planRot:0, tool:"select", gsnap:false, osnap:false, workSet:"all" });
    history.resetSharedDocumentHistory();
    writes.length = 0;
    pointer("pointerdown", 300, 0);
    pointer("pointermove", 300, 60);
    assert.equal(S.nodes[0].z, 60);
    for (let i = 0; i < 4; i++) {
      document.dispatchEvent(Object.assign(new Event("keydown", {cancelable:true}), {key:"s", code:"KeyS", ctrlKey:true, repeat:i > 0}));
    }
    assert.deepEqual(S.notices, [t("f_saveOnRelease")]);
    const pending = runAction("save");
    await Promise.resolve();
    assert.equal(writes.length, 0);
    pointer("pointermove", 300, 100);
    pointer(end, 300, 100);
    await pending;
    assert.equal(writes.length, 1);
    assert.equal(writes[0].nodes[0].z, end === "pointerup" ? 100 : 0);
    assert.deepEqual(S.notices.filter(text => text === t("f_saved")), [t("f_saved")]);
  }
});

test("M66. Access review survives floor capture but expires when an enclosure is declined", async ctx => {
  const { accessReviewSection } = await load("ui_access_review");
  const { reviewAccess } = await load("access_review");
  const { planningVersion } = await load("planning_activity");
  seed(S);
  S.nodes = [0, 400].flatMap(x => [{x,z:0},{x:x+300,z:0},{x:x+300,z:300},{x,z:300}]);
  S.walls = S.nodes.map((_, i) => ({id:i+1, a:i, b:i%4===3 ? i-3 : i+1, thickness:10, height:270}));
  S.openings = [{id:11, type:"door", wall:1, s:150, width:90, height:205}];
  ensureFloors();
  const guide = { details:{ entrances:{[S.workspace.activeFloor]:11}, routeWidth:60 } };
  const counts = [];
  globalThis.Worker = class {
    terminate() {}
    postMessage({snapshot}) {
      const review = reviewAccess(snapshot);
      counts.push(review.disconnected.length);
      this.onmessage({data:{result:{review}}});
    }
  };
  ctx.after(() => { delete globalThis.Worker; });
  const section = () => {
    const rows = [];
    const helpers = {
      section:() => ({append:row => rows.push(row)}),
      el:(_, text) => ({text, append(){}, addEventListener(){}}),
      button:(id, click) => ({id, click}), field:() => ({})
    };
    accessReviewSection(helpers, guide, () => {});
    return rows;
  };
  const check = () => section().find(row => row.id === "access_check").click();
  const shows = count => section().some(row => row.text === t("access_disconnected").replace("{n}", count));
  check();
  assert.ok(shows(1));
  const version = planningVersion();
  captureFloor();
  assert.equal(planningVersion(), version);
  assert.ok(shows(1));
  const other = app.geometry.detectRooms().find(r => r.cx > 400);
  S.roomMeta[other.key] = {noRoom:true};
  captureFloor();
  assert.notEqual(planningVersion(), version);
  assert.equal(shows(1), false);
  check();
  assert.ok(shows(0));
  assert.deepEqual(counts, [1, 0]);
});

test("C48. Disposing a furniture tab unregisters only its own floor callback", async ctx => {
  const { furnitureTab } = await load("ui_finish_piece");
  seed(S);
  const { makeSpec } = await load("cabinet");
  S.items = [{id:3, type:"cabsys", x:40, z:40, w:120, d:60, h:240, rot:0, cab:makeSpec("w_classic",120,240,60)}];
  S.sel = {kind:"item", ref:S.items[0]};
  globalThis.Option = class {};
  globalThis.Image = class {};
  ctx.after(() => { delete globalThis.Option; delete globalThis.Image; });
  const create = document.createElement;
  const element = () => Object.assign(create(), {
    children:[], dataset:{}, append(...children){this.children.push(...children);},
    replaceChildren(...children){this.children = children;},
    getContext:() => ({createImageData:() => ({data:new Uint8ClampedArray(72*72*4)}), putImageData(){}})
  });
  ctx.mock.method(document, "createElement", element);
  const open = () => furnitureTab(element(), {apply:element(), note:element(), close(){}});
  const before = pendingRoomPrompts.size, stop = open();
  for (let i = 0; i < 3; i++) {
    const close = open();
    assert.equal(pendingRoomPrompts.size, before + 2);
    close();
    assert.equal(pendingRoomPrompts.size, before + 1);
  }
  stop();
  assert.equal(pendingRoomPrompts.size, before);
});

test("C49. The start screen yields deferred focus and retries to the open editor", async ctx => {
  const { registerEditor } = await load("pro_shell");
  const { startScreenOpened } = await load("start_screen");
  const { initStartPage } = await load("studio_shell/start_page");
  let active = "plan", studio = false, attempts = 0;
  for (const id of ["model","cab"]) registerEditor(id, {isOpen:() => active === id});
  const frames = [], retries = [];
  ctx.mock.method(globalThis, "requestAnimationFrame", fn => frames.push(fn));
  ctx.mock.method(globalThis, "setTimeout", fn => retries.push(fn));
  ctx.mock.method(globalThis, "getComputedStyle", () => ({visibility:"visible"}));
  const target = {offsetParent:{}, matches:() => false, focus(){ attempts++; }};
  const screen = {
    hidden:false, contains:() => false, append(){},
    querySelector:selector => selector === ".start-card" ? {querySelector:() => null, querySelectorAll:() => []} : null,
    querySelectorAll:() => [target]
  };
  globalThis.MutationObserver = class {observe(){}};
  document.body.matches = () => studio;
  ctx.after(() => { delete globalThis.MutationObserver; delete document.body.matches; });
  ctx.mock.method(document, "getElementById", id => id === "start-screen" ? screen : null);
  const create = document.createElement;
  ctx.mock.method(document, "createElement", () => Object.assign(create(), {
    append(){}, prepend(){}, replaceChildren(){}, querySelector:() => target
  }));
  startScreenOpened(screen);
  frames.shift()();
  assert.equal(attempts, 1);
  active = "cab";
  retries.shift()();
  assert.equal(retries.length, 0);
  assert.equal(attempts, 1);
  for (studio of [false,true]) {
    const open = studio ? initStartPage : () => startScreenOpened(screen);
    for (const editor of ["model","cab"]) {
      active = "plan";
      open();
      active = editor;
      frames.shift()();
      assert.equal(attempts, 1);
    }
  }
  active = "plan";
  initStartPage();
  frames.shift()();
  assert.equal(attempts, 2);
});
