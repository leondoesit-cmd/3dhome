import test from "node:test";
import assert from "node:assert/strict";
import { memoryIDB, openDB, seed } from "./helpers/indexed_db.mjs";
import { openNamed } from "../js/core/project_databases.js";
import { loadLocalProject, saveLocalProject } from "../js/core/project_store.js";
import { listProjects, getProject, saveProject, deleteProject, restoreVersion } from "../js/project_store.js";
import { garbageCollectAttachments } from "../js/core/attachment_gc.js";
import { putAttachment, listAttachmentIds, clearMemoryAttachmentCache } from "../js/core/attachment_store.js";
import { encodeBinaryPayload } from "../js/core/binary_payload.js";

const legacy = "home3d_projects";
const named = "home3d_named_projects";
const record = { id: "p", name: "Old", createdAt: 1, updatedAt: 2, json: "old",
  versions: [{ id: "v1", at: 2, note: "first", json: "old" }] };

test("IDB enforces schema, version and rollback on a thrown success handler", async t => {
  memoryIDB(t);
  await seed(legacy, null, []);
  const db = await openDB(legacy, 1, () => assert.fail("second upgrade"));
  const tx = db.transaction("projects", "readwrite");
  const store = tx.objectStore("projects");
  assert.throws(() => store.put(record), { name: "DataError" });
  store.put("latest", "latest").onsuccess = () => { throw Error("rollback"); };
  await new Promise(resolve => { tx.onabort = resolve; });
  db.close();
  assert.equal(indexedDB.databases.get(legacy).stores.get("projects").records.size, 0);
  await seed(named, "id", [], 2);
  await assert.rejects(openDB(named, 1), { name: "VersionError" });
  const inline = await openDB(named, 2);
  const projects = inline.transaction("projects", "readwrite").objectStore("projects");
  assert.throws(() => projects.put("text", "latest"), { name: "DataError" });
  assert.throws(() => projects.put(record, "p"), { name: "DataError" });
  inline.close();
});

for (const first of ["local", "named"]) {
  test("fresh profile, " + first + " first", async t => {
    const db = memoryIDB(t);
    if (first === "local") await saveLocalProject("raw");
    await saveProject("p", "Home", "one");
    if (first === "named") await saveLocalProject("raw");
    await Promise.all([saveProject("p", "Home", "two"), saveProject("p", "Home", "three")]);
    assert.equal(await loadLocalProject(), "raw");
    const projects = await listProjects();
    assert.equal(projects.length, 1);
    assert.deepEqual(projects[0].versions.map(v => v.json), ["one", "two", "three"]);
    assert.equal(db.handles.size, 0);
  });
}

for (const path of [null, "id"]) {
  test("legacy " + path + " store preserves existing saves and stays at v1", async t => {
    const db = memoryIDB(t);
    await seed(legacy, path, path ? [["p", record]] : [["latest", "original"]]);
    if (!path) assert.equal(await loadLocalProject(), "original");
    else assert.deepEqual(await getProject("p"), record);
    await saveLocalProject("now");
    await saveProject("p", "Home", "new");
    assert.equal(await loadLocalProject(), "now");
    assert.deepEqual((await listProjects()).map(p => p.id), ["p"]);
    if (path) assert.equal(await restoreVersion("p", "v1"), "old");
    const old = db.databases.get(legacy);
    assert.equal(old.version, 1);
    assert.equal(old.stores.get("projects").keyPath, path);
    if (path) assert.deepEqual(old.stores.get("projects").records.get("p"), record);
    await deleteProject("p");
    assert.deepEqual(await listProjects(), []);
    assert.equal(db.handles.size, 0);
  });
}

test("interrupted migration retries without overwriting a newer copy", async t => {
  let fail = true;
  const db = memoryIDB(t, { beforeCommit(name) {
    if (name === named && fail) throw new Error("interrupted");
  } });
  await seed(legacy, "id", [["p", record]]);
  await assert.rejects(listProjects());
  assert.equal(db.handles.size, 0);
  fail = false;
  assert.deepEqual(await listProjects(), [record]);
  await saveProject("p", "New", "new");
  assert.equal((await getProject("p")).json, "new");
  assert.equal(await restoreVersion("p", "v1"), "old");
});

test("a partial copy is verified, completed and never duplicated", async t => {
  const db = memoryIDB(t);
  const other = { ...record, id: "q", updatedAt: 3 };
  await seed(legacy, "id", [["p", record], ["q", other]]);
  (await openNamed()).close();
  await seed(named, "id", [["p", record]]);
  assert.deepEqual(await listProjects(), [other, record]);
  assert.deepEqual(await listProjects(), [other, record]);
  assert.equal(db.handles.size, 0);
});

test("failed verification rolls back copies and leaves the source readable", async t => {
  const db = memoryIDB(t);
  const other = { ...record, id: "q" };
  await seed(legacy, "id", [["p", record], ["q", other]]);
  (await openNamed()).close();
  await seed(named, "id", [["q", { ...other, versions: [] }]]);
  await assert.rejects(listProjects());
  const stores = db.databases.get(named).stores;
  assert.equal(stores.get("migration").records.size, 0);
  assert.equal(stores.get("projects").records.has("p"), false);
  assert.deepEqual(db.databases.get(legacy).stores.get("projects").records.get("q"), other);
  assert.equal(db.handles.size, 0);
  await seed(named, "id", [["q", other]]);
  assert.equal((await listProjects()).length, 2);
});

test("a named project called latest stays separate from local Save", async t => {
  memoryIDB(t);
  const project = { ...record, id: "latest" };
  await seed(legacy, "id", [["latest", project]]);
  await saveLocalProject("raw");
  assert.deepEqual(await listProjects(), [project]);
  assert.equal(await loadLocalProject(), "raw");
});

test("blocked opens reject and late successes close", async t => {
  const db = memoryIDB(t);
  const requests = [];
  db.open = () => {
    const request = {};
    requests.push(request);
    queueMicrotask(() => request.onblocked());
    return request;
  };
  await assert.rejects(saveLocalProject("raw"));
  await assert.rejects(listProjects());
  let closed = 0;
  for (const request of requests) {
    request.result = { close() { closed++; } };
    request.onsuccess();
  }
  assert.equal(closed, 2);
});

test("GC scans legacy text, named history and fallback, and aborts on scan failure", async t => {
  const db = memoryIDB(t);
  t.after(clearMemoryAttachmentCache);
  const refs = await Promise.all([1,2,3,4].map(n =>
    putAttachment(encodeBinaryPayload(new Uint8Array([n]), {format:"brep"}))));
  const [latest, history, fallback, orphan] = refs;
  await seed(legacy, null, [["latest", JSON.stringify(latest)]]);
  await saveProject("p", "Home", JSON.stringify(history));
  await saveProject("p", "Home", "{}");
  Object.defineProperty(globalThis, "localStorage", { configurable:true, value:{
    length:1, key:()=>"home3d", getItem:key=>key==="home3d" ? JSON.stringify(fallback) : null
  }});
  t.after(()=>delete globalThis.localStorage);
  const open = db.open;
  db.open = (...args) => {
    if (args[0] !== named) return open(...args);
    const request = {};
    queueMicrotask(() => request.onblocked?.());
    return request;
  };
  await assert.rejects(garbageCollectAttachments());
  assert.equal((await listAttachmentIds()).length, 4);
  db.open = open;
  assert.deepEqual((await garbageCollectAttachments()).removed, [orphan.attachmentId]);
  assert.equal(db.handles.size, 0);
});

test("GC retains both the old named record and a local save in the new database", async t => {
  memoryIDB(t);
  t.after(clearMemoryAttachmentCache);
  const make = n => putAttachment(encodeBinaryPayload(new Uint8Array([n]), {format:"brep"}));
  const old = await make(5), local = await make(6);
  await seed(legacy, "id", [["p", { ...record, json: JSON.stringify(old) }]]);
  await saveLocalProject(JSON.stringify(local));
  assert.deepEqual(await garbageCollectAttachments(), { reachable: 2, removed: [] });
});
