import assert from "node:assert/strict";
import test from "node:test";
import { openPage } from "../tools/browser_harness.mjs";

test("track inspector aims each lens and its light together, retaining settings through a project round trip", async t => {
  const page = await openPage({ width: 1360, height: 900, lang: "en" });
  if (!page) return t.skip("Chrome required");
  try {
    const result = await page.eval(async () => {
      const { S } = await import("/js/state.js");
      const { applyData, serialize } = await import("/js/ui.js");
      const { select } = await import("/js/ui_props.js");
      const { undo, redo } = await import("/js/history.js");
      const { FURN, mkItem, itemVSpan } = await import("/js/furniture.js");
      const { loadThree, THREE } = await import("/js/three_lazy.js");
      await loadThree();
      const view = await import("/js/view3d.js");
      const { buildItem } = await import("/js/view3d/wall_build.js");
      document.getElementById("start-screen").hidden = true;
      await applyData({ idc: 10, nodes: [], walls: [], openings: [], roomMeta: {}, items: [
        { ...mkItem("trackLight", 100, 100, 35), id: 1, elev: 205 },
        { ...mkItem("laptop", 100, 140, 0), id: 2 },
      ] });
      const field = (name, root = document) => root.querySelector(`[aria-label="${name} (°)"][type="number"]`);
      const change = (input, value, event = "change") => {
        input.value = value;
        input.dispatchEvent(new Event(event, { bubbles: true }));
      };
      select({ kind: "item", ref: S.items[0] });
      const railTop = itemVSpan(S.items[0]).hi;
      const bulbs = document.getElementById("bulbControls");
      const head = () => bulbs.querySelector(":scope > label select");
      const type = () => bulbs.querySelector('select[data-bulb="type"]');
      change(head(), "1");
      change(field("Swivel", bulbs), -90);
      change(field("Tilt from vertical", bulbs), 60);
      change(field("Beam angle", bulbs), 24);
      change(type(), "fixed");
      change(bulbs.querySelector('input[type="color"]'), "#ff6040");
      undo();
      const undone = S.items[0].configuration.bulbs[1].color == null;
      redo();
      select({ kind: "item", ref: S.items[1] });
      const laptop = S.items[1], laptopTop = itemVSpan(laptop).hi;
      change(field("Lid opening"), 0);
      const closedLaptopTop = itemVSpan(laptop).hi;
      const saved = serialize();
      await applyData(saved);
      const track = S.items[0];
      select({ kind: "item", ref: track });
      change(head(), "1");
      view.set_itemsRoot(new THREE.Group());
      const fixture = buildItem(track), { lights, surfaces } = fixture.fixture;
      const lamp = FURN.trackLight.lamp;
      const lens = fixture.children.find(mesh => mesh.material === surfaces[1].material);
      const direction = () => lights[1].target.getWorldPosition(new THREE.Vector3())
        .sub(lights[1].getWorldPosition(new THREE.Vector3())).normalize();
      const lensAxis = new THREE.Vector3(0, -1, 0).applyQuaternion(lens.getWorldQuaternion(new THREE.Quaternion()));
      const camera = new THREE.PerspectiveCamera(), initial = direction();
      camera.position.set(0, 100, 400);
      camera.lookAt(fixture.position);
      camera.updateMatrixWorld();
      camera.position.set(400, 100, 0);
      camera.lookAt(fixture.position);
      camera.updateMatrixWorld();
      const sameAfterOrbit = direction().distanceTo(initial);
      const colorBefore = lights[1].color.clone();
      const sharedBefore = lights[0].color.clone();
      const { driveFixture } = await import("/js/view3d/lighting.js");
      driveFixture(fixture, { ...track, lightColor: 0x80ccff }, lamp);
      const result = {
        railShift: itemVSpan(track).hi - railTop, undone,
        edit: ["Swivel", "Tilt from vertical", "Beam angle"].map(key => field(key, bulbs).valueAsNumber),
        movedLaptop: laptopTop - closedLaptopTop,
        aligned: lensAxis.distanceTo(direction()), sameAfterOrbit,
        angles: lights.map(light => light.angle * 360 / Math.PI),
        fixedColor: lights[1].color.equals(colorBefore),
        sharedColorChanged: !lights[0].color.equals(sharedBefore),
        matchingLens: surfaces[1].material.emissive.equals(lights[1].color),
        restoredType: type().value,
      };
      const { setLang } = await import("/js/i18n.js");
      await setLang("he");
      result.translated = field("זווית אלומה", bulbs).valueAsNumber === 24;
      return result;
    });
    assert.deepEqual(result.edit, [-90, 60, 24]);
    assert.deepEqual(result.angles, [72, 24, 72]);
    assert.ok(Math.abs(result.railShift) < 1e-6);
    assert.ok(result.movedLaptop > 10);
    assert.ok(result.aligned < 1e-6);
    assert.equal(result.sameAfterOrbit, 0);
    assert.ok(result.fixedColor && result.sharedColorChanged && result.matchingLens && result.undone);
    assert.equal(result.translated, true);
    assert.equal(result.restoredType, "fixed");
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
