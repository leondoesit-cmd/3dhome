import { test } from "node:test";
import assert from "node:assert/strict";
import { setLang } from "../js/i18n.js";
import { projectTitle } from "../js/project_title.js";

const nothing = new Proxy(function () {}, { get: (o, k) => k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === "forEach" ? () => {} : nothing, set: () => true, apply: () => nothing });
globalThis.document ??= nothing;

test("only the default project name follows the language", async () => {
  await setLang("he");
  assert.equal(projectTitle({ name: "Home project" }), "פרויקט הבית");
  assert.equal(projectTitle({ name: "Dana's flat" }), "Dana's flat");
  await setLang("en");
  assert.equal(projectTitle(null), "Home project");
});
