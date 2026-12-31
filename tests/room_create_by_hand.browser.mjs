/* A room drawn inside another with typed sizes: "Create room" is the only
   question, each Undo takes back one room, and the Hebrew panels read from the right. */
import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("two rooms by hand: one question each, one Undo each", { timeout: 120000 }, async () => {
  const page = await openPage({ width: 1360, height: 860, lang: "he" });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, clickCount: 1, buttons: type === "mousePressed" ? 1 : 0, button: type === "mouseMoved" ? "none" : "left" });
  const click = async (x, y) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await mouse(type, x, y); };
  const key = async (name, code, vk, text, modifiers = 0) => {
    for (const type of ["keyDown", "keyUp"])
      await page.send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: vk, modifiers, ...(text && type === "keyDown" ? { text } : {}) });
  };
  const digits = async s => { for (const c of s) await key(c, "Digit" + c, c.charCodeAt(0), c); };
  const areas = () => page.eval(async () => {
    const { S } = await import("/js/state.js"), g = await import("/js/geometry.js"), a = await import("/js/room_area.js");
    return g.detectRooms().map(r => a.roomClearArea(S, r).area);
  });
  const settle = async expected => {
    for (let i = 0; i < 40 && (await areas()).length !== expected.length; i++) await wait(100);
    assert.deepEqual(await areas(), expected);
  };
  try {
    await page.eval(() => { localStorage.setItem("mf.look", "friendly"); });
    await page.goto("/");
    await page.waitForBoot();
    await wait(800);
    await key("Escape", "Escape", 27);
    const box = await page.eval(async () => {
      const { S } = await import("/js/state.js");
      Object.assign(S, { nodes: [], walls: [], openings: [], roomMeta: {}, items: [], wallCons: [], roomCons: [] });
      (await import("/js/plan2d.js")).render2D();
      const r = document.querySelector("#view-2d canvas").getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    });
    const room = async (fx, fz, width, depth) => {
      const x = box[0] + box[2] * fx, y = box[1] + box[3] * fz;
      await page.eval(() => document.querySelector('[data-tool="rect"]').click());
      await click(x, y);
      await mouse("mouseMoved", x + 60, y + 50); await wait(100);
      await mouse("mouseMoved", x + 130, y + 110); await wait(250);
      await digits(width); await key("Tab", "Tab", 9); await wait(100); await digits(depth); await wait(250);
      await key("Enter", "Enter", 13, "\r");
    };
    await room(.36, .30, "600", "450"); await settle([27]);
    await room(.46, .42, "200", "150"); await settle([23.26, 3]);
    await wait(300);
    assert.equal(await page.eval(() => document.querySelectorAll(".bp-modal").length), 0, "a second question about the room just created");
    await key("z", "KeyZ", 90, undefined, 2); await settle([27]);
    await key("z", "KeyZ", 90, undefined, 2); await settle([]);

    const directions = await page.eval(() => ["#plan-room-palette", "#plan-wall-palette", "#planner-workflow", "#plan-hint"].map(s => getComputedStyle(document.querySelector(s)).direction));
    assert.deepEqual(directions, ["rtl", "rtl", "rtl", "rtl"]);
  } finally {
    await page.close();
  }
});
