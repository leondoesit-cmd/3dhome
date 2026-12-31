// One signed-in identity per page. After expiry or a server restart, the
// same person can reauthenticate without losing unsaved work.
let login = null, owner = null, current = null;
export const cloudMode = () => typeof window !== "undefined" && window.__modelForgeCloud === true;
export const cloudHeaders = () => login ? { "X-ModelForge-Session": login.token } : {};
export const cloudUser = () => login;
export const cloudOwner = () => owner;
export function currentProject(workspace) {
  return current && current.id === workspace.id && current.documentKey === workspace.documentKey ? current : null;
}
function release(session) {
  if (session) return fetch("/api/cloud/session", {
    method: "DELETE", headers: { "X-ModelForge-Session": session.token }, keepalive: true, redirect: "error",
  }).catch(() => {});
}
if (cloudMode()) window.addEventListener("pagehide", () => release(login));
export async function cloudRequest(path, method = "GET", body, key) {
  const session = login;
  const res = await fetch("/api/cloud/" + path, {
    method, redirect: "error", cache: "no-store", credentials: "omit",
    headers: { "Content-Type": "application/json", ...(key !== undefined ? { "X-ModelForge-Account": key } : cloudHeaders()) },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401 && login === session) login = null;
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
export async function signIn(key) {
  const session = await cloudRequest("login", "POST", undefined, key.trim());
  if (login || (owner && (owner.id !== session.id || owner.tenant !== session.tenant))) {
    await release(session);
    throw new Error("identity");
  }
  owner = { id: session.id, tenant: session.tenant };
  login = session;
}
export async function signOut() {
  const session = login;
  login = null;
  await Promise.race([release(session), new Promise(done => setTimeout(done, 2500))]);
  location.reload();
}
export function bindProject(project) {
  current = project && { id: project.id, documentKey: project.documentKey, revision: project.revision };
}
