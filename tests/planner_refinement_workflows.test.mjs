import test from "node:test";
import assert from "node:assert/strict";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { S, canEditPlan, allocatePlanId } from "../js/state.js";
import { applyAfterFloorSwitches, configureFloorIO, floorById, hasPlanFrameContent, switchFloor } from "../js/floors.js";
import { contentBounds, reconcileRoomMeta } from "../js/geometry.js";
import { matchRoomBoundaries } from "../js/room_identity.js";
import { fitPlanTransform, planBoundsHaveUsefulOverlap } from "../js/plan_view.js";
import { roomClearArea } from "../js/room_area.js";
import { plannerOwnsShortcut, plannerShortcutKey } from "../js/ui/keyboard_input.js";
import { setLang, t } from "../js/i18n.js";
import { roomAreaLabel } from "../js/display_units.js";
import { drawPngSheet } from "../js/ui/png_sheet.js";
import { csvCell } from "../js/wall_schedule.js";
import { dxfImportMode } from "../js/dxf_import.js";
import { generatedChangePermission } from "../js/redesign.js";
import { floorList, replaceFloorItems, sceneLists } from "../js/floor_scene.js";
import { installSpatialProject } from "../js/core/spatial_project.js";

const noop = () => {};
function loadFunction(file, name, context) {
  const source = sourceFunctionText(moduleSource("js/" + file + ".js"), name);
  return Function(...Object.keys(context), "return (" + source + ")")(...Object.values(context));
}

test("PDF page selection retries invalid input and can be cancelled", () => {
  const answers = ["30", "  ", "1.5", "2", "0", null];
  const prompts = [];
  const choose = loadFunction("ui_pdf_plan_import", "choosePdfPage", { t, window: {
    prompt(message, value) { prompts.push([message, value]); return answers.shift(); },
  } });
  assert.equal(choose(1), 1);
  assert.equal(prompts.length, 0);
  assert.equal(choose(3), 2);
  assert.equal(choose(3), null);
  assert.deepEqual(prompts.map(row => row[1]), ["1", "30", "  ", "1.5", "1", "0"]);
  assert.match(prompts[1][0], /whole page number between 1 and 3/);
});

test("PDF commit waits for a floor load already in flight and any switch that supersedes it", async () => {
  const ground = { id: "ground", scene: { walls: ["existing wall"] } };
  const upper = { id: "upper", scene: {} };
  const other = { id: "other", scene: {} };
  S.workspace = { activeFloor: upper.id, floors: [ground, upper, other] };
  S.walls = [];
  const pending = [];
  configureFloorIO({
    sceneObject: () => ({ walls: S.walls }),
    applyData(scene, { floorSwitch }) {
      const load = Promise.withResolvers();
      pending.push(load);
      return load.promise.then(() => {
        if (!floorSwitch.current()) return false;
        floorSwitch.activate();
        S.walls = scene.walls || [];
        return true;
      });
    },
  });
  switchFloor(other.id);
  let committed = false;
  const commit = applyAfterFloorSwitches(() => {
    assert.equal(S.workspace.activeFloor, ground.id);
    assert.deepEqual(S.walls, ["existing wall"]);
    S.walls.push("imported wall");
    committed = true;
  });
  switchFloor(ground.id);
  pending[0].resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(committed, false);
  pending[1].resolve();
  await commit;
  assert.deepEqual(S.walls, ["existing wall", "imported wall"]);
});

test("inactive DXF append preserves the live selection and checks the structure lock first", async () => {
  const scene = { idc: 80, spatial: {
    nodes: [{ x: -50, z: -50 }], walls: [], openings: [], instances: [{ id: 40 }],
    annotations: [{ id: 41 }], rooms: {},
  } };
  const floor = { id: "ground", scene };
  const sel = { kind: "item", ref: { id: 63, x: 255 } };
  const state = { workspace: { activeFloor: "upper", floors: [floor] }, idc: 90, sel, layers: {
    structure: { vis: "show", locked: true },
  } };
  let undo;
  const context = {
    S: state, allocatePlanId, canEditPlan: () => canEditPlan(state), floorById: id => floorById(id, state.workspace), dxfImportMode, generatedChangePermission,
    messageFor: key => key, t, floorList, replaceFloorItems, installSpatialProject, ensureWallTypes: noop, roomCyclesOf: () => [],
    pushHistory() { undo = floor.scene; },
    render2D() { assert.equal(state.sel, sel); },
  };
  const installDxf = loadFunction("ui_dxf_import", "installDxf", context);
  const prepareDxfScene = loadFunction("ui_dxf_import", "prepareDxfScene", {...context, sceneLists});
  const apply = loadFunction("ui_dxf_import", "applyDxf", {...context, installDxf, prepareDxfScene});
  const result = { graph: {
    nodes: [{ x: 0, z: 0 }, { x: 50, z: 0 }], walls: [{ id: 90, a: 0, b: 1 }],
    openings: [{ id: 91, wall: 90, type: "door" }], nextId: 92,
  }, texts: [], underlay: { ref: { name: "plan.pdf" } } };
  const target = { name: "plan.pdf", replace: false, firstId: 90, floorId: floor.id };
  assert.throws(() => apply(result, target), { code: "DXF_REFUSED", message: "dxf_err_locked" });
  assert.equal(undo, undefined);
  assert.equal(floor.scene, scene);
  state.layers.structure.locked = false;
  state.workspace.role = "viewer";
  assert.throws(() => apply(result, target), { code: "DXF_REFUSED" });
  assert.equal(undo, undefined);
  state.workspace.role = "editor";
  const window = new EventTarget();
  const events = [];
  window.addEventListener("plan-imported", event => events.push(event.detail));
  const applyPdf = loadFunction("ui_pdf_plan_import", "applyPdfPlan", { S: state, canEditPlan: () => canEditPlan(state), applyDxf: apply, window });
  const texts = [{ str: "Hall", x: 10, z: 10 }];
  await applyPdf(result.graph, texts, result.underlay.ref, target);
  assert.deepEqual(events, [{ floorId: "ground", wallIds: [80], texts }]);
  assert.deepEqual(floor.scene.blueprintTrace, result.underlay.ref);
  assert.equal(state.blueprintTrace, undefined);
  assert.equal(undo, scene);
  assert.equal(undo.spatial.walls.length, 0);
  assert.deepEqual(floor.scene.spatial.walls, [{ id: 80, a: 1, b: 2 }]);
  assert.deepEqual(floor.scene.spatial.openings, [{ id: 81, wall: 80, type: "door" }]);
  assert.deepEqual(floor.scene.spatial.instances, [{ id: 40 }]);
  assert.deepEqual(floor.scene.spatial.annotations, [{ id: 41 }]);
  assert.equal(state.sel, sel);
  assert.equal(state.workspace.activeFloor, "upper");
  assert.equal(state.idc, 90);
});

test("room names follow common boundaries outside the old centroid and only one split child inherits", () => {
  S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
  S.walls = S.nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 10 }));
  S.roomMeta = { "1,2,3,4": { name: "Office", hid: "original" } };
  const [before] = reconcileRoomMeta();
  S.walls[3].id = 5;
  S.nodes[0].x = S.nodes[3].x = 250;
  const [resized] = reconcileRoomMeta();
  assert.ok(resized.cx - before.cx > 40);
  assert.equal(S.roomMeta[resized.key].name, "Office");
  assert.equal(S.roomMeta[resized.key].hid, "original");

  S.nodes.push({ x: 320, z: 0 }, { x: 320, z: 300 });
  S.walls[0].b = 4;
  S.walls[2].a = 5;
  S.walls.push({ id: 6, a: 4, b: 1 }, { id: 7, a: 2, b: 5 }, { id: 8, a: 4, b: 5 });
  const split = reconcileRoomMeta();
  assert.equal(split.length, 2);
  assert.equal(split.filter(room => S.roomMeta[room.key]?.name === "Office").length, 1);
  const known = matchRoomBoundaries([{ ...resized, hid: "original" }], split, room => S.roomMeta[room.key]?.hid);
  assert.equal(known.size, 1);
  assert.ok(known.has(split.find(room => S.roomMeta[room.key]?.name === "Office").key));
});

test("a fresh blank plan starts at 13.5 metres across and saved plans use ordinary fit", () => {
  const state = { workspace: { guidance: { intention: "design" } } };
  const bounds = { minx:0, minz:0, maxx:400, maxz:300 };
  let content = false;
  const frame = loadFunction("plan2d/reference_floor", "planFrameBounds", {
    S: state, hasPlanFrameContent: () => content, contentBounds: () => bounds, referenceFloorScene: () => null,
  });
  assert.equal(frame(), bounds);
  const tx = fitPlanTransform(frame(true), 900, 600, 0, { worldPad:40 });
  assert.equal(900 / tx.sc, 1350);
  content = true;
  assert.equal(frame(true), bounds);
  assert.deepEqual(fitPlanTransform(frame(), 900, 600, 0, { worldPad:40 }),
    fitPlanTransform(bounds, 900, 600, 0, { worldPad:40 }));
});

test("the phone card shows the same usable area as the plan label", () => {
  const nodes = [{x:0,z:0},{x:600,z:0},{x:600,z:500},{x:0,z:500}];
  const walls = nodes.map((_,i) => ({ id:i+1, a:i, b:(i+1)%4, thickness:10 }));
  const room = { key:"1,2,3,4", pts:nodes, area:300000 };
  const state = { nodes, walls, slabOpenings:[] };
  const card = loadFunction("mobile_shell", "cardFacts", {
    S:state, KIND_ICON:{}, detectRooms:() => [room], roomClearArea, roomAreaLabel,
  });
  const clear = roomClearArea(state, room);
  assert.equal(clear.area, 28.91);
  assert.deepEqual(card({kind:"room",ref:room.key}).sub, [roomAreaLabel(room, clear)]);
});

test("a floor opening frames its own floor, while an empty floor frames its reference", () => {
  const reference = { minx: 0, minz: 0, maxx: 400, maxz: 300 };
  const bounds = loadFunction("plan2d/reference_floor", "planFrameBounds", {
    S, hasPlanFrameContent, contentBounds, referenceFloorScene: () => ({}), refFloorGeometry: () => ({ bounds: reference }),
  });
  S.nodes = []; S.items = []; S.walls = []; S.slabOpenings = [];
  assert.equal(bounds(), reference);
  S.slabOpenings = [{ x: 1700, z: 2000, w: 80, d: 200, rot: 90 }];
  assert.equal(bounds().cx, 1700);
  assert.equal(bounds().cz, 2000);
  assert.equal(bounds().w, 200);
});

test("storey framing measures the clipped rotated plan, including fully visible small plans", () => {
  Object.assign(S, { SC: 1, OX: 0, OY: 0, CW: 800, CH: 600, planRot: 0 });
  const box = (minx, minz, maxx, maxz) => ({ minx, minz, maxx, maxz });
  assert.equal(planBoundsHaveUsefulOverlap(box(120, 120, 500, 450)), true);
  assert.equal(planBoundsHaveUsefulOverlap(box(740, 100, 1200, 550)), false);
  assert.equal(planBoundsHaveUsefulOverlap(box(40, 30, 60, 45)), true);
  assert.equal(planBoundsHaveUsefulOverlap(box(-800, -600, 1600, 1200)), true);
  assert.equal(planBoundsHaveUsefulOverlap(box(300, 555, 400, 570), 90), false);
  S.planRot = 45;
  assert.equal(planBoundsHaveUsefulOverlap(box(180, 180, 640, 420)), true);
  assert.equal(planBoundsHaveUsefulOverlap(box(800, -200, 1200, 200)), false);
});

test("Hebrew physical shortcuts respect editing focus, modifiers and other editors", () => {
  const document = new EventTarget(), calls = [];
  let editor = "plan";
  const wire = loadFunction("ui/keyboard", "wireKeyboardShortcuts", {
    document, activeEditor: () => editor, isWalk: () => false, lavaModule: null,
    plannerOwnsShortcut, plannerShortcutKey, runAction: name => calls.push(name),
  });
  wire();
  const keydown = properties => document.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), properties));
  const frame = { code: "KeyF", key: "כ" };
  const save = { code: "KeyS", key: "ד", ctrlKey: true };
  assert.equal(keydown(frame), false);
  assert.equal(keydown(save), false);
  assert.equal(keydown({ ...save, ctrlKey: false, metaKey: true }), false);
  assert.equal(keydown({ key: "f", code: "KeyY" }), false, "a moved Latin letter still works");
  assert.equal(keydown({ ...frame, altKey: true }), true);
  assert.equal(keydown({ ...save, getModifierState: key => key === "AltGraph" }), true);
  assert.equal(keydown({ ...frame, isComposing: true }), true);
  document.activeElement = { tagName: "INPUT" };
  assert.equal(keydown(frame), true);
  document.activeElement = { tagName: "SPAN", isContentEditable: true };
  assert.equal(keydown(save), true);
  document.activeElement = null;
  editor = "cab";
  assert.equal(keydown(frame), true);
  assert.equal(keydown(save), false);
  editor = "model";
  assert.equal(keydown(save), true);
  assert.deepEqual(calls, ["frame", "save", "save", "frame", "save"]);
});

test("the naming prompt and draft area use the same translated area classification", async () => {
  const document = globalThis.document;
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  try {
    let paragraph;
    const make = (tag) => {
      const el = { appendChild: noop, addEventListener: noop, focus: noop, select: noop };
      if (tag === "p") paragraph = el;
      return el;
    };
    for (const lang of ["en", "he"]) {
      await setLang(lang);
      for (const area of [12, null]) {
        const offer = loadFunction("ui_tree", "offerNewRooms", {
          t, S, canEditPlan, roomAreaLabel, roomClearArea: () => ({ area }), autoRoomName: () => "Room 1",
          document: { createElement: make }, requestAnimationFrame: fn => fn(),
          openModal: () => ({ body: make("div"), actions: make("div"), onClose: noop }),
        });
        const room = { key: "1,2,3,4", area: 130000 };
        offer([room]);
        assert.ok(paragraph.textContent.includes(roomAreaLabel(room, { area })));
        assert.match(paragraph.textContent, area == null ? /reference-line|לפי קו ייחוס/ : /usable|שימושי/);
      }
    }
  } finally {
    await setLang("en");
    globalThis.document = document;
  }
});

test("PNG export paints clipped bilingual cells at narrow widths even with a very long title", async () => {
  const document = globalThis.document;
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  try {
    for (const lang of ["en", "he"]) {
      await setLang(lang);
      const painted = [], boxes = [];
      let measurements = 0;
      const ctx = {
        save: noop, restore: noop, strokeRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, clip: noop,
        rect(x, _y, width) { boxes.push({ x, width }); },
        measureText(value) { measurements++; return { width: value.length * 7 }; },
        fillText(value, x, _y, width) { painted.push({ value, x, width, align: this.textAlign, direction: this.direction }); },
      };
      const width = 240, he = lang === "he";
      drawPngSheet(ctx, { y: 120, width, height: 56, dpr: 1, title: "פרויקט Project ".repeat(10000), date: "2026-12-04" });
      assert.equal(measurements < 25, true);
      assert.equal(boxes.length, 4);
      assert.ok(Math.abs(boxes[0].x - (he ? width * 0.54 : 0)) < 1e-6);
      assert.match(painted[0].value, /…$/);
      assert.equal(painted[0].align, he ? "right" : "left");
      assert.equal(painted[0].direction, he ? "rtl" : "ltr");
      assert.equal(painted[2].value, he ? "קנה מידה" : "SCALE");
      assert.equal(painted[3].value, he ? "ללא קנ״מ" : "NTS");
      assert.ok(painted[2].width > 43);
      assert.equal(painted[5].direction, "ltr");
    }
  } finally {
    await setLang("en");
    globalThis.document = document;
  }
});
