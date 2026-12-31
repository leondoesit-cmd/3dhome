// Account credentials are exchanged once. Grants live only in this tab.
import { cloudHeaders, cloudMode, currentProject } from "../cloud/client.js";
const endpoint = "/api/agent-session";
const listeners = new Set();
let readWorkspace = () => ({}), scope = "", grant = null, generation = 0;
let hosted = false, attempt = 0;
function project() {
  const w = readWorkspace() || {};
  return { projectId: w.id, documentKey: w.documentKey, role: w.role };
}
export function bindAgentWorkspace(read) {
  readWorkspace = read;
  scope = JSON.stringify(project());
}
export function onAgentScopeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function release(token) {
  if (token) fetch(endpoint, { method: "DELETE", headers: { "X-ModelForge-Agent-Token": token },
    redirect: "error", keepalive: true }).catch(() => {});
}
export function endAgentSession() {
  const old = grant;
  grant = null;
  attempt++;
  generation++;
  scope = JSON.stringify(project());
  old?.controller.abort();
  release(old?.browserToken);
  listeners.forEach((fn) => fn());
}
export function agentSession() {
  if ((scope && scope !== JSON.stringify(project())) || (grant && Date.now() >= grant.expiresAt)) endAgentSession();
  return grant;
}
export function agentScope() {
  agentSession();
  return generation;
}
export function hostedAgent() { return hosted; }
export async function agentAvailability() {
  const response = await fetch(endpoint, { cache: "no-store", redirect: "error" });
  if (!response.ok) return null;
  const info = await response.json();
  if (info.hosted === true && !hosted) {
    hosted = true;
    endAgentSession();
  }
  return info;
}
export async function startAgentSession(accountKey, share) {
  if (agentSession()) endAgentSession();
  const start = agentScope(), request = ++attempt, target = project();
  if (cloudMode() && !currentProject(readWorkspace())) throw new Error("Project unavailable");
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json",
      ...(cloudMode() ? cloudHeaders() : { "X-ModelForge-Account": accountKey.trim() }) },
    body: JSON.stringify({ ...target, share: share === true }),
  });
  if (!response.ok) throw new Error(String(response.status));
  const value = await response.json();
  if (start !== agentScope() || request !== attempt || !value.browserToken || value.documentKey !== target.documentKey ||
      value.projectId !== target.projectId || !Number.isFinite(value.expiresAt)) {
    release(value.browserToken);
    throw new Error("Session unavailable");
  }
  hosted = true;
  grant = { ...value, controller: new AbortController() };
  generation++;
  listeners.forEach((fn) => fn());
  return grant;
}
