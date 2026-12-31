import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("cold Planner loads export and survey code on use", async t => {
  const page = await openPage({ width: 1280, height: 900 });
  if (!page) return t.skip("Chrome not installed");
  try {
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `performance.setResourceTimingBufferSize(4096);
        window.loadedModule = file => performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname === '/js/' + file);
        window.testDownloads = {};
        const blobs = new Map(), makeURL = URL.createObjectURL, clickLink = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = function (blob) { const url = makeURL.call(this, blob); blobs.set(url, blob); return url; };
        HTMLAnchorElement.prototype.click = function () {
          if (!this.download || !blobs.has(this.href)) return clickLink.call(this);
          blobs.get(this.href).text().then(content => { window.testDownloads[this.download] = content; });
        };`,
    });
    await page.goto("/");
    const modules = ["sketch_solver/numeric.js", "core/parametric_document.js", "exports_pro.js", "survey_exchange.js", "survey_report.js"];
    assert.deepEqual(await page.eval(files => files.map(window.loadedModule), modules), [true, false, false, false, false]);
    assert.equal(await page.eval(async () => (await import("/js/pro_ribbon.js")).runProBinding("pro:sheetSvg")), true);
    await page.waitUntil(() => !!window.testDownloads["home3d-construction-plan.svg"], { what: "the first sheet export" });
    assert.match(await page.eval(() => window.testDownloads["home3d-construction-plan.svg"]), /<svg\b/);
    assert.equal(await page.eval(() => window.loadedModule("exports_pro.js")), true);

    await page.eval(() => {
      document.querySelector("#surveyBtn").click();
      document.querySelector('[data-survey-action="property"]').click();
      document.querySelector('[data-survey-action="export"]').click();
    });
    await page.waitUntil(() => !!window.testDownloads["property.mfsurvey.json"], { what: "the first survey export" });
    const survey = await page.eval(() => window.testDownloads["property.mfsurvey.json"]);
    assert.equal(JSON.parse(survey).format, "ModelForge.Survey");
    assert.equal(await page.eval(() => window.loadedModule("survey_report.js")), false);
    assert.equal(await page.eval(() => {
      let popupRequests = 0;
      window.open = () => { popupRequests++; return null; };
      document.querySelector('[data-survey-action="report"]').click();
      return popupRequests;
    }), 1);
    await page.waitUntil(() => !!window.testDownloads["property-survey.html"], { what: "the first survey report" });
    assert.match(await page.eval(() => window.testDownloads["property-survey.html"]), /<html\b/i);

    await page.goto("/");
    assert.equal(await page.eval(() => window.loadedModule("survey_exchange.js")), false);
    await page.eval(text => {
      const clickInput = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== "file") return clickInput.call(this);
        const transfer = new DataTransfer();
        transfer.items.add(new File([text], "test.mfsurvey.json", { type: "application/json" }));
        this.files = transfer.files;
        this.dispatchEvent(new Event("change"));
      };
      document.querySelector("#surveyBtn").click();
      document.querySelector('[data-survey-action="property"]').click();
      document.querySelector('[data-survey-action="import"]').click();
    }, survey);
    await page.waitUntil(() => !!document.querySelector("dialog.survey-dialog[open]"), { what: "the first survey import preview" });
    assert.equal(await page.eval(() => window.loadedModule("survey_exchange.js")), true);
    await page.eval(() => document.querySelector('dialog.survey-dialog [data-survey-action="apply"]').click());
    await page.waitUntil(() => !document.querySelector("dialog.survey-dialog[open]"), { what: "the imported survey was applied" });
  } finally { await page.close(); }
});

test("cold cabinet entry points open the correct workspace and dispatch the first command", async t => {
  const page = await openPage({ width: 1280, height: 900 });
  if (!page) return t.skip("Chrome not installed");
  try {
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "performance.setResourceTimingBufferSize(4096)",
    });
    for (const entry of ["inspector", "command", "switcher", "library"]) {
      await page.goto("/");
      const eager = await page.eval(() =>
        performance.getEntriesByType("resource").some(entry => new URL(entry.name).pathname === "/js/ui_cabinet.js"),
      );
      assert.equal(eager, false, entry);
      await page.eval(async entry => {
        const { S } = await import("/js/state.js");
        S.items = [];
        S.sel = null;
        if (entry === "inspector" || entry === "command") {
          const item = { id: "cold-cabinet", type: "cabsys", x: 100, z: 100, w: 120, d: 60, h: 240, rot: 0 };
          S.items.push(item);
          (await import("/js/ui.js")).select({ kind: "item", ref: item });
        }
        if (entry === "inspector") document.querySelector("#cabDesignBtn").click();
        if (entry === "command") {
          const { runProBinding } = await import("/js/pro_ribbon.js");
          if (!runProBinding("cab:tool:hwall")) throw new Error("cabinet command was rejected");
        }
        if (entry === "switcher") await (await import("/js/pro_shell.js")).switchEditor("cab");
        if (entry === "library") {
          document.querySelector("#cabNewBtn").click();
        }
      }, entry);
      if (entry === "library") {
        await page.waitUntil(async () => (await import("/js/state.js")).S.placeType === "cabsys");
        await page.eval(async () => { (await import("/js/ui.js")).placeFurnAt("cabsys", 100, 100); });
      }
      await page.waitUntil(() => document.querySelector("#cabdes")?.style.display === "flex", { what: entry });
      const opened = await page.eval(async () => {
        const { S } = await import("/js/state.js");
        const { E } = await import("/js/ui_cabinet_ctx.js");
        return { count: S.items.length, edited: E.it === S.items[0], tool: E.tool, draft: !!E.draft, type: E.it?.type };
      });
      if (entry === "switcher") {
        assert.deepEqual(opened, { count: 0, edited: false, tool: "vwall", draft: true, type: "cabsys" });
        const placed = await page.eval(async () => {
          const { S } = await import("/js/state.js");
          const { E } = await import("/js/ui_cabinet_ctx.js");
          const width = E.host.querySelector("#cbW");
          width.value = "125 cm";
          width.dispatchEvent(new Event("change", { bubbles: true }));
          return { count: S.items.length, edited: E.it === S.items[0], draft: !!E.draft, width: S.items[0]?.w };
        });
        assert.deepEqual(placed, { count: 1, edited: true, draft: false, width: 125 });
        continue;
      }
      assert.equal(opened.count, 1, entry);
      assert.equal(opened.edited, true, entry);
      assert.equal(opened.draft, false, entry);
      if (entry === "command") assert.equal(opened.tool, "hwall");
      if (entry === "library") assert.equal(opened.tool, "vwall", entry);
    }
  } finally { await page.close(); }
});

test("either map picker loads the shared assets on its first use", async t => {
  const page = await openPage({ width: 1280, height: 900 });
  if (!page) return t.skip("Chrome not installed");
  try {
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "performance.setResourceTimingBufferSize(4096)",
    });
    await page.send("Network.enable");
    await page.send("Network.setBlockedURLs", {
      urls: ["*://server.arcgisonline.com/*", "*://*.tile.openstreetmap.org/*"],
    });
    for (const first of ["site", "race"]) {
      await page.goto("/");
      assert.equal(await page.eval(() => typeof globalThis.L), "undefined");
      for (const picker of [first, first === "site" ? "race" : "site"]) {
        await page.eval(async picker => {
          if (picker === "site") {
            const button = document.querySelector("#site_pick");
            button.disabled = false;
            button.click();
          } else {
            (await import("/js/race.js")).openRaceModal();
            document.querySelector("#rcAddMap").click();
          }
        }, picker);
        await page.waitUntil(() => !!document.querySelector(".bp-overlay .leaflet-marker-pane"), { what: picker + " map" });
        const map = await page.eval(() => {
          const node = document.querySelector(".bp-overlay .leaflet-container");
          const entries = performance.getEntriesByType("resource");
          return {
            cssApplied: getComputedStyle(node.querySelector(".leaflet-marker-pane")).position === "absolute",
            requests: entries.filter(entry => /\/vendor\/leaflet\/leaflet\.(js|css)$/.test(entry.name)).length,
          };
        });
        assert.deepEqual(map, { cssApplied: true, requests: 2 });
        await page.eval(() => document.querySelector(".bp-overlay .bp-btnrow button").click());
        assert.equal(await page.eval(() => !!document.querySelector(".bp-overlay .leaflet-container")), false);
      }
    }
  } finally { await page.close(); }
});
