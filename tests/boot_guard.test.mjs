import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { inspectModule, parseHtmlModuleEntries } from "../tools/link_check.mjs";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const main = await readFile(new URL("../js/main.js", import.meta.url), "utf8");
const chrome = await readFile(new URL("../js/planner_chrome.js", import.meta.url), "utf8");

test("index.html shows a banner for file:// and pre-boot module errors", () => {
  const boot = html.slice(0, html.indexOf("</head>"));
  assert.match(boot, /location\.protocol === "file:"/);
  assert.match(boot, /npm start/);
  assert.match(boot, /http:\/\/localhost:8765/);
  assert.match(boot, /window\.__home3dBooted/);
  assert.match(boot, /addEventListener\("error"/);
  assert.ok(
    html.indexOf('location.protocol === "file:"') < html.indexOf('src="js/main.js'),
    "file:// guard must run before main.js",
  );
});

test("main.js signals readiness after installing persistence and finishing its final render", () => {
  assert.match(main, /chromeCustomizationReady\.then/);
  const ready = main.indexOf('new CustomEvent("planner-boot-ready", { detail: "main" })');
  assert.ok(main.lastIndexOf("render2D();") < ready);
  assert.ok(main.lastIndexOf("initPersistence(") < ready);
});

test("both app entries await the non-render-blocking layout sheets before initialization", () => {
  const links = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)];
  assert.ok(links.length > 0);
  for (const [link] of links) {
    assert.match(link, /\bmedia="print"/);
    assert.match(link, /\bdata-boot-style\b/);
  }
  for (const [source, initialization] of [[main, "initLayers();"], [chrome, 'if (document.readyState === "loading")']]) {
    const styleGate = source.indexOf("await window.__home3dStylesReady");
    assert.ok(styleGate >= 0 && styleGate < source.indexOf(initialization));
  }
});

function target() {
  const listeners = new Map();
  return {
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    dispatch(name, event = {}) {
      for (const listener of [...(listeners.get(name) || [])]) listener({ ...event, type: name });
    },
    listening(name) { return listeners.get(name)?.size || 0; },
  };
}

function bootstrap(saved = {}, protocol = "http:") {
  const attributes = new Map();
  const timers = new Set();
  const preloads = [];
  const styleLinks = Array.from({ length: 2 }, () => ({
    tagName: "LINK", rel: "stylesheet", media: "print",
    hasAttribute: key => key === "data-boot-style",
  }));
  const elements = new Map([
    ["boot-progress", { value: 2 }],
    ["boot-percent", { textContent: "2%" }],
    ["boot-status", { textContent: "" }],
  ]);
  const root = {
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: key => attributes.delete(key),
    appendChild: node => elements.set(node.id, node),
  };
  const document = {
    ...target(),
    head: { appendChild: node => preloads.push(node), querySelectorAll: () => styleLinks },
    documentElement: root,
    body: root,
    baseURI: "http://localhost:8765/",
    readyState: "loading",
    getElementById: id => elements.get(id),
    createElement: () => ({ setAttribute() {} }),
  };
  const window = target();
  let observer = null;
  class PerformanceObserver {
    constructor(callback) { this.callback = callback; }
    observe() { observer = this.callback; }
    disconnect() { observer = null; }
  }
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], {
    document, window, localStorage: { getItem: key => saved[key] || null },
    location: { protocol }, URL, PerformanceObserver,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  return {
    attributes, document, elements, window, preloads, styleLinks, timers,
    observe: entries => observer?.({ getEntries: () => entries }),
    percent: () => elements.get("boot-progress").value,
    status: () => elements.get("boot-status").textContent,
    finishParsing() {
      document.readyState = "interactive";
      document.dispatch("readystatechange");
    },
    stall() { for (const fn of [...timers]) { timers.delete(fn); fn(); } },
  };
}

test("boot preloads only the selected locale and normalized icon theme", () => {
  for (const [saved, expected] of [
    [{}, ["js/icon_themes/lucide.js", "js/i18n/en.js", "js/i18n/en_import.js", "js/i18n/en_ui2.js"]],
    [{home3d_lang:"he", home3d_icon_theme:"technical"}, ["js/icon_themes/tabler.js", "js/i18n/he.js", "js/i18n/he_import.js", "js/i18n/he_ui2.js"]],
    [{home3d_lang:"invalid", home3d_icon_theme:"invalid"}, ["js/icon_themes/lucide.js", "js/i18n/en.js", "js/i18n/en_import.js", "js/i18n/en_ui2.js"]],
  ]) {
    const {preloads} = bootstrap(saved);
    assert.deepEqual(preloads.map(node => node.href), expected);
    assert.ok(preloads.every(node => node.rel === "modulepreload"));
  }
});

test("optional preload failure preserves loading and leaves fallback to the actual import", () => {
  const { attributes, window } = bootstrap();
  window.dispatch("error", { target: { tagName: "LINK", rel: "modulepreload" } });
  assert.equal(attributes.get("data-boot"), "loading");
  window.dispatch("error", { target: { tagName: "SCRIPT" } });
  assert.equal(attributes.has("data-boot"), false);
});

test("completed sheets, modules and app milestones advance the meter monotonically", async () => {
  const boot = bootstrap({ home3d_lang: "he" });
  const { document, elements, window, styleLinks } = boot;
  const values = [boot.percent()];
  let stylesReady = false;
  window.__home3dStylesReady.then(() => { stylesReady = true; });
  document.dispatch("load", { target: styleLinks[0] });
  assert.equal(styleLinks[0].media, "print");
  boot.finishParsing();
  values.push(boot.percent());
  assert.match(boot.status(), /טוען/);
  await Promise.resolve();
  assert.equal(stylesReady, false);
  document.dispatch("load", { target: styleLinks[1] });
  await window.__home3dStylesReady;
  assert.equal(stylesReady, true);
  assert.ok(styleLinks.every(link => link.media === "all"));
  values.push(boot.percent());

  const resources = Array.from({ length: 150 }, (_, i) => ({ name: document.baseURI + "js/part-" + i + ".js" }));
  boot.observe(resources);
  values.push(boot.percent());
  boot.observe(resources);
  assert.equal(boot.percent(), values.at(-1));
  window.dispatch("planner-boot-start", { detail: "main" });
  assert.match(boot.status(), /מכין/);
  values.push(boot.percent());
  window.dispatch("planner-boot-ready", { detail: "main" });
  values.push(boot.percent());
  assert.ok(values.every((value, i) => value < 100 && (!i || value > values[i - 1])), values.toString());
  assert.equal(elements.get("boot-percent").textContent, boot.percent() + "%");
});

test("a stall holds the current percentage until actual work resumes", () => {
  const boot = bootstrap();
  boot.finishParsing();
  const previous = boot.percent();
  boot.stall();
  assert.match(boot.status(), /longer than usual/);
  assert.equal(boot.percent(), previous);
  boot.observe([{ name: boot.document.baseURI + "js/main.js" }]);
  assert.match(boot.status(), /Loading planner files/);
  assert.equal(boot.timers.size, 1);
});

test("startup withholds the editor until both layout entry points finish in either order", () => {
  for (const order of [["main", "chrome"], ["chrome", "main"]]) {
    const boot = bootstrap();
    const { attributes, window } = boot;
    assert.equal(attributes.get("data-boot"), "loading");
    window.dispatch("planner-boot-ready", { detail: order[0] });
    window.dispatch("planner-boot-ready", { detail: order[0] });
    assert.equal(attributes.get("data-boot"), "loading");
    assert.notEqual(window.__home3dBooted, true);
    assert.ok(boot.percent() < 100);
    window.dispatch("planner-boot-ready", { detail: order[1] });
    assert.equal(boot.percent(), 100);
    assert.equal(attributes.has("data-boot"), false);
    assert.equal(window.__home3dBooted, true);
    assert.equal(window.listening("planner-boot-ready"), 0);
    assert.equal(boot.timers.size, 0);
  }
});

test("a boot failure releases the loading screen so the error remains visible", () => {
  for (const [name, event] of [
    ["error", { message: "Module failed" }],
    ["unhandledrejection", { reason: new Error("Module failed") }],
  ]) {
    const { attributes, elements, timers, window } = bootstrap();
    window.dispatch("planner-boot-ready", { detail: "main" });
    window.dispatch(name, event);
    assert.equal(attributes.has("data-boot"), false);
    assert.equal(elements.get("fatal-banner").textContent, "Module failed");
    assert.equal(timers.size, 0);
    assert.equal(window.listening("planner-boot-ready"), 0);
  }
});

test("file opens display a local launch hint", () => {
  const { attributes, elements, timers } = bootstrap({}, "file:");
  assert.equal(attributes.has("data-boot"), false);
  assert.match(elements.get("fatal-banner").textContent, /npm start/);
  assert.equal(timers.size, 0);
});

test("initial planner module graph excludes video modules and Hole Wizard authoring data", () => {
  const repo = new URL("../", import.meta.url);
  const seen = new Set();
  function visit(url) {
    const file = url.href.slice(repo.href.length);
    if (seen.has(file) || !file.startsWith("js/")) return;
    seen.add(file);
    const module = inspectModule(readFileSync(url, "utf8"));
    for (const dependency of [...module.imports, ...module.reexports]) {
      if (!dependency.dynamic && dependency.source.startsWith(".")) visit(new URL(dependency.source, url));
    }
  }
  for (const entry of parseHtmlModuleEntries(html)) visit(new URL(entry, repo));
  assert.ok(seen.has("js/core/hole_wizard_sketch_solver.js"));
  for (const file of [
    "js/cad_hole_wizard.js", "js/planner_tutorial/diagrams.js", "js/video_presets.js", "js/video_studio.js",
  ]) {
    assert.ok(!seen.has(file), file + " should load only when needed");
  }
});
