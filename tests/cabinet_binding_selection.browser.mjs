import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";

test("a wall-bound cabinet previews width updates and shares its physical board selection with the nesting sheet",
  await findChrome() ? { timeout: 150000 } : { skip: "Chrome unavailable" }, async () => {
    const page = await openPage({ width: 1400, height: 960, lang: "en" });
    try {
      await page.waitForBoot();
      await page.eval(async () => {
        const { S } = await import("/js/state.js");
        const { makeSpec } = await import("/js/cabinet.js");
        const { openCabinet } = await import("/js/ui_cabinet.js");
        S.nodes = [{ id: 31, x: 0, z: 0 }, { id: 32, x: 121, z: 0 }];
        S.walls = [{ id: 33, a: 31, b: 32, height: 260, thickness: 10 }];
        S.openings = [];
        const item = { id: "cabinet-a", type: "cabsys", w: 110, h: 220, d: 55, x: 55, z: 35, rot: 0,
          cab: makeSpec("w_classic", 110, 220, 55) };
        S.items = [item];
        openCabinet(item);
        document.querySelector('#cabdes [data-tab="checks"]').click();
        const form = document.querySelector("#cbWidthBinding");
        form.open = true;
        const input = (control, value) => {
          control.value = value;
          control.dispatchEvent(new Event("input", { bubbles: true }));
        };
        input(form.querySelector("input"), "Niche width");
        input(form.querySelectorAll("select")[1], "33");
        input(form.querySelectorAll("input")[1], "10 mm");
      });
      async function snapshot() {
        return page.eval(async () => {
          const { S } = await import("/js/state.js");
          return { width: S.items[0].w, binding: S.items[0].cabinetWidthBinding,
            state: document.querySelector("[data-cabinet-width-status]").dataset.cabinetWidthStatus };
        });
      }
      assert.equal((await snapshot()).width, 110);
      await page.eval(() => document.querySelector("[data-cabinet-width-accept]").click());
      const saved = await snapshot();
      assert.equal(saved.width, 120);
      assert.equal(saved.binding.name, "Niche width");
      assert.equal(saved.binding.clearanceCm, 1);
      await page.eval(async () => {
        const { S } = await import("/js/state.js");
        const { openCabinet } = await import("/js/ui_cabinet.js");
        document.querySelector("#cbClose").click();
        S.nodes[1].x = 131;
        openCabinet(S.items[0]);
        document.querySelector('#cabdes [data-tab="checks"]').click();
      });
      const pending = await snapshot();
      assert.equal(pending.state, "source-changed");
      assert.equal(pending.width, 120);
      await page.eval(() => document.querySelector("[data-cabinet-width-accept]").click());
      assert.equal((await snapshot()).width, 130);
      await page.eval(() => document.querySelector('#cabdes [data-tab="bom"]').click());
      const picked = await page.eval(() => {
        const list = document.querySelector("#cbBoardInstances");
        list.open = true;
        const boards = Array.from(list.querySelectorAll("button"));
        const first = boards.find(button => button.title.includes("Edge banding"));
        first.click();
        return first.dataset.cabinetPanelId;
      });
      await page.eval(async () => {
        const { openNest } = await import("/js/ui_nest.js");
        const { S } = await import("/js/state.js");
        openNest(S.items[0]);
      });
      await page.waitUntil(() => !!document.querySelector("#nestplan button[data-cabinet-panel-id]"),
        { what: "the nesting sheet to list physical boards" });
      const selection = await page.eval(() => {
        const nesting = Array.from(document.querySelectorAll("#nestplan button[data-cabinet-panel-id]"));
        const first = nesting.find(button => button.getAttribute("aria-pressed") === "true");
        const second = nesting.find(button => button.dataset.cabinetPanelId !== first?.dataset.cabinetPanelId);
        second.click();
        return { before: first?.dataset.cabinetPanelId, after: second.dataset.cabinetPanelId, cutList:
          document.querySelector('#cbBoardInstances button[aria-pressed="true"]')?.dataset.cabinetPanelId };
      });
      assert.equal(selection.before, picked);
      assert.notEqual(selection.after, picked);
      assert.equal(selection.cutList, selection.after);
    } finally {
      await page.close();
    }
  });
