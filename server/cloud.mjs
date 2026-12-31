import { randomBytes } from "node:crypto";
import { CloudError, openCloudStore } from "./cloud_store.mjs";

const lifetime = 8 * 3600000;
const projectBytes = 32 * 1024 * 1024;
export function createCloud({ file, json, readJsonBody, originAllowed, loginAllowed, now = Date.now }) {
  const store = openCloudStore(file, { now });
  const sessions = new Map();
  const uploads = new Map();
  let pending = 0;
  async function readBody(req, tenant, project) {
    if (project) {
      if (pending >= 4 || (uploads.get(tenant) || 0) >= 2)
        throw new CloudError(429, "Upload busy");
      pending++;
      uploads.set(tenant, (uploads.get(tenant) || 0) + 1);
    }
    try { return await readJsonBody(req, project ? projectBytes : 4096); }
    catch (err) { throw new CloudError(err.message === "too large" ? 413 : 400, "Invalid request"); }
    finally {
      if (project) {
        pending--;
        const count = uploads.get(tenant) - 1;
        if (count) uploads.set(tenant, count);
        else uploads.delete(tenant);
      }
    }
  }
  let invalidate = () => {};
  function revoke(session) {
    if (!sessions.delete(session.token)) return;
    invalidate(grant => grant.account === session);
  }
  function authenticate(req) {
    const session = sessions.get(req.headers["x-modelforge-session"]);
    if (!session) return;
    if (session.expiresAt <= now() || !store.active(session.user)) {
      revoke(session);
      return;
    }
    return session;
  }
  const timer = setInterval(() => {
    for (const s of sessions.values()) if (s.expiresAt <= now()) revoke(s);
  }, 30000);
  timer.unref();
  function summary(session) {
    const { tenant, name, admin, id } = session.user;
    return { tenant, name, admin: !!admin, id, expiresAt: session.expiresAt, quota: store.quota(tenant) };
  }
  async function route(path, req, res) {
    if (!originAllowed(req)) return json(res, 403, { error: "origin" });
    const method = req.method;
    const send = value => json(res, 200, value);
    try {
      if (path === "login" && method === "POST") {
        if (!loginAllowed(req)) throw new CloudError(429, "Login rate limit");
        const user = store.login(req.headers["x-modelforge-account"]);
        if (!user) throw new CloudError(401, "Invalid key");
        if (sessions.size >= 5000) throw new CloudError(429, "Session limit");
        const token = randomBytes(32).toString("base64url");
        const session = { user, id: user.tenant, token, expiresAt: now() + lifetime, active: 0, preview: !!user.preview };
        sessions.set(token, session);
        return send({ ...summary(session), token });
      }
      const s = authenticate(req);
      if (!s) throw new CloudError(401, "Login required");
      const u = s.user;
      if (path === "session" && method === "GET") return send(summary(s));
      if (path === "session" && method === "DELETE") { revoke(s); return send({ ok: true }); }
      const match = /^(projects|users)(?:\/([a-f0-9-]{36}))?$/.exec(path);
      if (!match) throw new CloudError(404, "Unknown route");
      const [, kind, id] = match;
      if (kind === "users" && !u.admin) throw new CloudError(403, "Administrator required");
      let body;
      if (["POST","PUT","DELETE"].includes(method)) {
        body = await readBody(req, u.tenant, kind === "projects" && method !== "DELETE");
        // Logout, deactivation and rotation may occur during an upload.
        if (authenticate(req) !== s) throw new CloudError(401, "Login required");
      }
      if (kind === "users") {
        if (!id && method === "GET") return send(store.users(u));
        if (!id && method === "POST") return send(store.addMember(u, body.name));
        if (id && method === "PUT") {
          const result = store.updateMember(u, id, body.action);
          for (const other of sessions.values())
            if (other.user.tenant === u.tenant && other.user.id === id) revoke(other);
          return send(result);
        }
      } else {
        if (method === "GET") {
          if (!id) return send(store.projects(u));
          const row = store.project(u, id, true);
          if (!row) throw new CloudError(404, "Project unavailable");
          return send({ ...row, data: JSON.parse(row.data) });
        }
        if ((!id && method === "POST") || (id && method === "PUT")) return send(store.save(u, id, body));
        if (id && method === "DELETE") {
          const result = store.remove(u, id, body.revision);
          invalidate(g => g.account.user.id === u.id && g.account.user.tenant === u.tenant && g.projectId === id);
          return send(result);
        }
      }
      throw new CloudError(405, "Method not allowed");
    } catch (err) {
      if (!(err instanceof CloudError)) throw err;
      return json(res, err.status, { error: err.message });
    }
  }
  return {
    route, authenticate, onInvalidate(fn) { invalidate = fn; },
    quota: account => store.quota(account.user.tenant),
    reserve: account => store.reserve(account.user.tenant),
    owns: (account, id, key) => store.project(account.user, id)?.documentKey === key,
    valid: grant => sessions.has(grant.account.token) && !!store.active(grant.account.user) &&
      store.project(grant.account.user, grant.projectId)?.documentKey === grant.documentKey,
  };
}
