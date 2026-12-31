// The planner is local-first. A project key is a label/optional account
// restriction, never a routing key. Each browser grant owns a fresh queue.
import { randomBytes } from "node:crypto";
import { createAgentBridge } from "./agent_bridge.mjs";
import { projectToolAllowed } from "../js/agent/tool_defs.js";

const secret = () => randomBytes(32).toString("base64url");
const validId = (v) => typeof v === "string" && v.length > 0 && v.length <= 256;
const HOUR = 3600000;

function readAccounts(config) {
  // Never include JSON parser diagnostics (which may quote a token) in logs.
  try {
    const rows = JSON.parse(config || "[]"), ids = new Set(), keys = new Set();
    if (!Array.isArray(rows)) throw new Error();
    return rows.map(({ id, token, projects, preview = false, dailyRequests = 0 }) => {
      if (!validId(id) || ids.has(id) || typeof token !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(token) ||
          keys.has(token) || typeof preview !== "boolean" || !Number.isSafeInteger(dailyRequests) || dailyRequests < 0 ||
          (projects !== undefined && (!Array.isArray(projects) || !projects.every(validId)))) throw new Error();
      ids.add(id);
      keys.add(token);
      return { id, token, projects, preview, dailyRequests, active: 0, day: -1, used: 0 };
    });
  } catch { throw new Error("Invalid HOME3D_AGENT_ACCOUNTS configuration"); }
}

export function createAgentSessions({ config, cloud, now = Date.now, ...deps }) {
  const { json, sameSecret, readJsonBody, originAllowed } = deps;
  const accounts = readAccounts(config);
  const browsers = new Map(), agents = new Map();
  cloud?.onInvalidate(matches => {
    for (const session of browsers.values()) if (matches(session)) revoke(session);
  });

  function revoke(session) {
    if (!browsers.delete(session.browserToken)) return;
    agents.delete(session.agentToken);
    session.account.active--;
    session.controller.abort();
    session.bridge?.close();
  }
  function lookup(map, key) {
    const session = map.get(key);
    if (!session || (session.expiresAt > now() && (!cloud || cloud.valid(session)))) return session;
    revoke(session);
  }
  function sweep() {
    for (const session of browsers.values()) if (session.expiresAt <= now()) revoke(session);
  }
  const timer = setInterval(sweep, 1000);
  timer.unref();
  function quota(account) {
    if (cloud) return cloud.quota(account);
    const day = Math.floor(now() / 86400000);
    if (day !== account.day) { account.day = day; account.used = 0; }
    return { dailyRequests: account.dailyRequests, used: account.used, resetsAt: (day + 1) * 86400000 };
  }
  function reserve(session) {
    if (lookup(browsers, session.browserToken) !== session) return false;
    if (cloud) return cloud.reserve(session.account);
    const { dailyRequests, used } = quota(session.account);
    if (used >= dailyRequests) return false;
    session.account.used++;
    return true;
  }
  function browser(req) {
    return lookup(browsers, req.headers["x-modelforge-agent-token"]);
  }
  async function sessionRoute(req, res) {
    if (!originAllowed(req)) return json(res, 403, { error: "origin" });
    if (req.method === "GET") return json(res, 200, cloud ? { hosted: true, enabled: true, cloud: true } :
      { hosted: true, enabled: accounts.length > 0 });
    if (req.method === "DELETE") {
      const session = browser(req);
      if (!session) return json(res, 401, { error: "Session unavailable" });
      revoke(session);
      return json(res, 200, { ok: true });
    }
    if (req.method !== "POST") return json(res, 405, { error: "POST required" });
    const account = cloud ? cloud.authenticate(req) : accounts.find((a) => sameSecret(req.headers["x-modelforge-account"], a.token));
    if (!account) return json(res, 401, { error: "Account authorization required" });
    let body;
    try { body = await readJsonBody(req, 4096); }
    catch { return json(res, 400, { error: "Invalid project" }); }
    const { projectId, documentKey, role } = body;
    if (!validId(projectId) || !validId(documentKey) || !["owner", "editor", "viewer"].includes(role))
      return json(res, 400, { error: "Invalid project" });
    if (cloud ? cloud.authenticate(req) !== account || !cloud.owns(account, projectId, documentKey)
      : account.projects && !account.projects.includes(documentKey)) return json(res, 403, { error: "Project unavailable" });
    sweep();
    const active = cloud ? [...browsers.values()].filter(g => g.account.id === account.id &&
      g.account.user.id === account.user.id).length : account.active;
    if (active >= 12 || browsers.size >= 1000) return json(res, 429, { error: "Session limit" });
    const preview = account.preview && role !== "viewer";
    const browserToken = secret(), agentToken = body.share === true ? secret() : null;
    const expiresAt = Math.min(now() + HOUR, account.expiresAt ?? Infinity);
    const bridge = agentToken && createAgentBridge({
      ...deps, token: agentToken, browserToken, allowed: (name) => projectToolAllowed(name, preview),
      projectInstructions: "One open ModelForge project. Start with get_plan_snapshot. Use only listed tools in run_program. " +
        (preview ? "The user confirms previews in the page. Wait for the returned proposalId." : "Read-only access. Previews are disabled."),
    });
    const session = { account, projectId, documentKey, browserToken, agentToken, preview, expiresAt, bridge, controller: new AbortController() };
    browsers.set(browserToken, session);
    if (agentToken) agents.set(agentToken, session);
    account.active++;
    return json(res, 200, { accountId: account.id, projectId, documentKey, browserToken, agentToken, preview, expiresAt, quota: quota(account) });
  }
  function route(method, req, res) {
    if (!originAllowed(req)) return json(res, 403, { error: "origin" });
    const token = req.headers["x-modelforge-bridge-token"] || /^Bearer (.+)$/i.exec(req.headers.authorization || "")?.[1];
    const page = method === "poll" || method === "reply";
    const session = lookup(page ? browsers : agents, token);
    if (!session?.bridge) {
      if (method === "mcp") res.setHeader("WWW-Authenticate", "Bearer");
      return json(res, 401, { error: "Session unavailable" });
    }
    return session.bridge[method](req, res);
  }
  return { sessionRoute, route, browser, quota, reserve, close() {
    clearInterval(timer);
    for (const session of browsers.values()) revoke(session);
  } };
}
