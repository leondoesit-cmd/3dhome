// One writer service on a private, persistent disk. Only the operator CLI
// may initialize a database. A missing mount must never look like a fresh tenant.
import { backup, DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { existsSync, realpathSync, chmodSync, openSync, closeSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAY = 86400000;
const digest = key => createHash("sha256").update(key).digest("hex");
const schema = `
  CREATE TABLE tenants (
    id TEXT PRIMARY KEY, daily INTEGER NOT NULL CHECK (daily >= 0),
    preview INTEGER NOT NULL CHECK (preview IN (0,1))
  ) STRICT;
  CREATE TABLE users (
    tenant TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL,
    name TEXT NOT NULL, admin INTEGER NOT NULL CHECK (admin IN (0,1)),
    key_hash TEXT UNIQUE, generation INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (tenant,id), UNIQUE (tenant,name)
  ) STRICT;
  CREATE TABLE projects (
    tenant TEXT NOT NULL, owner TEXT NOT NULL, id TEXT NOT NULL,
    documentKey TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL, bytes INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (tenant,owner,id), FOREIGN KEY (tenant,owner) REFERENCES users(tenant,id)
  ) STRICT;
  CREATE TABLE usage (
    tenant TEXT NOT NULL REFERENCES tenants(id), day INTEGER NOT NULL,
    used INTEGER NOT NULL CHECK (used > 0), PRIMARY KEY (tenant,day)
  ) STRICT;
  PRAGMA application_id = 1296450372;
  PRAGMA user_version = 1;
`;

export class CloudError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function label(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 80 || /[\x00-\x1f]/.test(value))
    throw new CloudError(400, "Invalid name");
  return value.trim();
}
function budget(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new CloudError(400, "Invalid daily quota");
  return n;
}
function privatePath(file, init) {
  if (!file || !isAbsolute(file)) throw new Error("Set HOME3D_CLOUD_DB to an absolute file path");
  const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
  const path = resolve(realpathSync(dirname(file)), relative(dirname(file), file));
  const rel = relative(root, path);
  if ((!isAbsolute(rel) && !rel.startsWith(".." + sep)) || (existsSync(path) && realpathSync(path) !== path))
    throw new Error("Use a private database outside the application directory");
  if (!init && !existsSync(path)) throw new Error("Cloud database missing. Check the mount or initialize with cloud_admin");
  return path;
}
export function openCloudStore(file, { init = false, now = Date.now } = {}) {
  const path = privatePath(file, init);
  const db = new DatabaseSync(path);
  const sql = text => db.prepare(text);
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      db.exec("COMMIT");
      return value;
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  try {
    if (process.platform !== "win32") chmodSync(path, 0o600);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF");
    if (init && !sql("SELECT 1 FROM sqlite_schema LIMIT 1").get())
      transaction(() => db.exec(schema));
    if (sql("PRAGMA application_id").get().application_id !== 1296450372 ||
        sql("PRAGMA user_version").get().user_version !== 1) throw new Error("Unexpected cloud database schema");
    if (sql("PRAGMA journal_mode=WAL").get().journal_mode !== "wal") throw new Error("WAL required");
    db.exec("PRAGMA synchronous=FULL");
  } catch (error) { db.close(); throw error; }

  function createUser(tenant, name, admin = false) {
    name = label(name);
    if (sql("SELECT 1 FROM users WHERE tenant=? AND name=?").get(tenant, name))
      throw new CloudError(409, "Name in use");
    const key = randomBytes(32).toString("base64url"), id = randomUUID();
    sql("INSERT INTO users(tenant,id,name,admin,key_hash) VALUES(?,?,?,?,?)")
      .run(tenant, id, name, Number(admin), digest(key));
    return { id, name, key };
  }
  function changeKey(tenant, id, action, admin = false) {
    if (!["rotate", "disable"].includes(action)) throw new CloudError(400, "Invalid action");
    const key = action === "rotate" ? randomBytes(32).toString("base64url") : null;
    const result = sql("UPDATE users SET key_hash=?,generation=generation+1 WHERE tenant=? AND id=? AND admin=?")
      .run(key && digest(key), tenant, id, Number(admin));
    if (!result.changes) throw new CloudError(404, "User unavailable");
    return { id, key };
  }
  const identity = `SELECT tenant,users.id AS id,name,admin,generation,preview
    FROM users JOIN tenants ON tenants.id=users.tenant WHERE key_hash IS NOT NULL AND `;
  function quota(tenant) {
    const day = Math.floor(now() / DAY);
    const row = sql(`SELECT daily AS dailyRequests,coalesce(used,0) AS used FROM tenants
      LEFT JOIN usage ON tenant=id AND day=? WHERE id=?`).get(day, tenant);
    return { ...row, resetsAt: (day + 1) * DAY };
  }
  function reserve(tenant) {
    // A single conditional write across all projects, users and connections.
    return sql(`INSERT INTO usage(tenant,day,used) SELECT id,?,1 FROM tenants WHERE id=? AND daily>0
      ON CONFLICT(tenant,day) DO UPDATE SET used=used+1
      WHERE used < (SELECT daily FROM tenants WHERE id=?)`).run(Math.floor(now() / DAY), tenant, tenant).changes === 1;
  }
  const fields = "id,documentKey,name,revision,updatedAt";
  const owned = " FROM projects WHERE tenant=? AND owner=?";
  function project(user, id, withData = false) {
    if (typeof id !== "string") return;
    return sql("SELECT " + fields + (withData ? ",data" : "") + owned + " AND id=?").get(user.tenant, user.id, id);
  }
  function checkRevision(user, id, revision) {
    const current = project(user, id);
    if (!current) throw new CloudError(404, "Project unavailable");
    if (revision !== current.revision) throw new CloudError(409, "Stale revision");
    return current;
  }
  function save(user, id, body) {
    const { tenant, id: owner } = user;
    const { workspace, spatial } = body.data || {};
    if (!workspace || typeof workspace !== "object" || Array.isArray(workspace) ||
        !Array.isArray(spatial?.walls) || !Array.isArray(spatial?.instances))
      throw new CloudError(400, "Invalid plan");
    const name = label(body.name);
    return transaction(() => {
      const previous = id && checkRevision(user, id, body.revision);
      if (previous && (workspace.id !== id || workspace.documentKey !== previous.documentKey))
        throw new CloudError(409, "Different document");
      const documentKey = previous?.documentKey || "doc-" + randomUUID();
      id = id || randomUUID();
      Object.assign(workspace, { id, documentKey, name });
      let data;
      try { data = JSON.stringify(body.data); } catch { throw new CloudError(400, "Invalid plan"); }
      const bytes = Buffer.byteLength(data);
      const size = sql("SELECT count(*) AS n,coalesce(sum(bytes),0) AS total FROM projects WHERE tenant=? AND id<>?").get(tenant,id);
      if (size.n >= 1000 || size.total + bytes > 1024 ** 3) throw new CloudError(413, "Account storage limit");
      sql(`INSERT INTO projects(tenant,owner,id,documentKey,name,revision,updatedAt,bytes,data)
        VALUES(?,?,?,?,?,1,?,?,?) ON CONFLICT(tenant,owner,id) DO UPDATE SET
        name=excluded.name,revision=revision+1,updatedAt=excluded.updatedAt,bytes=excluded.bytes,data=excluded.data`)
        .run(tenant, owner, id, documentKey, name, now(), bytes, data);
      return project(user, id);
    });
  }
  return {
    close: () => db.close(), quota, reserve, project, save,
    async snapshot(destination) {
      const target = privatePath(destination, true);
      closeSync(openSync(target, "wx", 0o600));
      await backup(db, target);
      const copy = new DatabaseSync(target, { readOnly: true });
      try {
        if (copy.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
          throw new Error("Snapshot failed integrity check");
      } finally { copy.close(); }
      return { verified: true };
    },
    createTenant(tenant, name, daily, preview = false) {
      tenant = label(tenant);
      return transaction(() => {
        sql("INSERT INTO tenants VALUES(?,?,?)").run(tenant, budget(daily), Number(preview));
        return createUser(tenant, name, true);
      });
    },
    setQuota(tenant, daily) {
      if (!sql("UPDATE tenants SET daily=? WHERE id=?").run(budget(daily),tenant).changes)
        throw new CloudError(404, "Unknown tenant");
      return quota(tenant);
    },
    rotateAdmin(tenant) {
      const admin = sql("SELECT id FROM users WHERE tenant=? AND admin=1").get(tenant);
      if (!admin) throw new CloudError(404, "Unknown tenant");
      return changeKey(tenant, admin.id, "rotate", true);
    },
    login: key => typeof key === "string" && /^[\w-]{43}$/.test(key) && sql(identity + "key_hash=?").get(digest(key)),
    active: u => sql(identity + "tenant=? AND users.id=? AND generation=?").get(u.tenant,u.id,u.generation),
    users: u => sql("SELECT id,name,admin,key_hash IS NOT NULL AS active FROM users WHERE tenant=? ORDER BY name").all(u.tenant),
    addMember: (u, name) => transaction(() => createUser(u.tenant, name)),
    updateMember: (u, id, action) => changeKey(u.tenant, id, action),
    projects: u => sql("SELECT " + fields + owned + " ORDER BY updatedAt DESC").all(u.tenant, u.id),
    remove: (u, id, revision) => transaction(() => {
      checkRevision(u, id, revision);
      sql("DELETE" + owned + " AND id=?").run(u.tenant, u.id, id);
      return { ok: true };
    }),
  };
}
