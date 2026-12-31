import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { studioControl, withControlNames } from "../js/modeler/tour_names.js";
import { TXT } from "../js/modeler_strings.js";

const read = name => readFileSync(new URL("../js/" + name, import.meta.url), "utf8");
const tracks = read("modeler/guide_tracks.js") + read("modeler/guide_tracks_more.js") + read("modeler/sketch_guide.js");
const mobile = read("modeler_strings.js").split("\n").filter(line => /^\s*guideMobile/.test(line)).join("\n");

test("every control a tutorial names exists, in both languages and both layouts", () => {
  const names = new Set([...(tracks + mobile).matchAll(/\{\{([^}]+)\}\}/g)].map(m => m[1]));
  assert.ok(names.size > 20);
  for (const name of names) for (const lang of ["en", "he"]) for (const studio of [true, false]) {
    const text = withControlNames(`{{${name}}}`, { lang, studio, say: key => TXT[key]?.[lang === "he" ? 0 : 1] || "{{" + key });
    assert.doesNotMatch(text, /[{}]|undefined/, name);
    if (lang === "he") assert.match(text, /[א-ת]/, `${name} has a Hebrew name`);
  }
});

test("Hebrew steps carry no English control names", () => {
  const he = [...tracks.matchAll(/he:\s?"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]);
  assert.ok(he.length > 60);
  for (const text of he)
    assert.deepEqual((text.replace(/\{\{[^}]+\}\}/g, "").match(/[A-Za-z]{3,}/g) || []).filter(word => !["CAD", "ISO", "Ctrl", "Shift", "Enter", "STEP", "PDF"].includes(word)), [], text);
});

test("the studio layout is pointed at step by step: the task, a closed group, the tool, the canvas", () => {
  const rail = {}, summary = {}, canvas = {}, group = { open: false, querySelector: () => summary };
  const tool = { closest: () => group }, dock = { hidden: true, querySelector: () => tool };
  let picked = false;
  const root = { querySelector: q => q.startsWith(".st-rail") ? rail : q === ".st-dock" ? dock : q === ".md-mid" ? canvas : picked ? {} : null };
  assert.equal(studioControl(root, "mcmd:srect"), rail);
  dock.hidden = false;
  assert.equal(studioControl(root, "mcmd:srect"), summary);
  group.open = true;
  assert.equal(studioControl(root, "mcmd:srect"), tool);
  picked = true;
  assert.equal(studioControl(root, "mcmd:srect"), canvas);
});

test("a phone is pointed at its bottom bar, then at the tool in the open sheet", () => {
  const tab = {}, tool = { closest: () => null }, root = { querySelector: () => null };
  let sheet = null;
  const page = { querySelector: q => q.startsWith(".st-tabs") ? tab : sheet };
  assert.equal(studioControl(root, "mcmd:srect", page), tab);
  sheet = { hidden: false, querySelector: () => tool };
  assert.equal(studioControl(root, "mcmd:srect", page), tool);
});
