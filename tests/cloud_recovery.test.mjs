import test from "node:test";
import assert from "node:assert/strict";
import * as persist from "../js/persist.js";

test("in the cloud, replaced work is asked about and never written to this computer", async t => {
  const asked = [], writes = [];
  let answer = false;
  globalThis.__modelForgeCloud = true;
  globalThis.window = { confirm: text => { asked.push(text); return answer; } };
  globalThis.localStorage = { length: 0, key: () => null, getItem: () => null, removeItem() {}, setItem: key => writes.push(key) };
  globalThis.indexedDB = { open: name => { writes.push(name); throw new Error("no storage"); } };
  t.after(() => { for (const key of ["__modelForgeCloud", "window", "localStorage", "indexedDB"]) delete globalThis[key]; });
  const serialize = () => '{"walls":[]}';

  assert.equal(await persist.keepHome(serialize), true, "nothing to lose, nothing to ask");
  assert.equal(asked.length, 0);
  persist.markDirty();
  assert.equal(await persist.keepHome(serialize), false, "a refusal keeps the project open");
  answer = true;
  assert.equal(await persist.keepHome(serialize), true);
  assert.equal(asked.length, 2);
  // opening a project asks once for the whole replacement
  assert.equal(await persist.replaceUnsaved(() => persist.keepHome(serialize)), true);
  assert.equal(asked.length, 3);
  // the opening failed: the work is still here, and leaving asks again
  await assert.rejects(persist.replaceUnsaved(async () => { throw new Error("offline"); }));
  answer = false;
  assert.equal(persist.confirmDiscard(), false);
  assert.equal(asked.length, 5);
  assert.equal(persist.keepBeforeNavigation(serialize), true);
  assert.deepEqual(writes, []);
});

test("a home left for a visit still counts as unsaved after the visit is saved", () => {
  persist.markDirty();
  persist.parkPersonalHome("{}");
  persist.markSaved();
  assert.equal(persist.isDirty(), false);
  assert.equal(persist.hasUnsavedWork(), true);
  persist.resumePersonalHome();
  assert.equal(persist.isDirty(), true);
  persist.parkPersonalHome("{}");
  persist.abandonWork();
  assert.equal(persist.hasUnsavedWork(), false, "signing out after a yes asks nothing more");
});
