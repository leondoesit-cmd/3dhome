import { loadAgentConfig, agentBridgeToken } from "./agent_config.js";
import { executeExternalTool } from "./agent_runtime.js";
import { agentAvailability, agentScope, agentSession, endAgentSession, hostedAgent, onAgentScopeChange } from "./agent/session.js";

/* The relay hands this page the calls of an outside agent. One request is
   always open and waits on the server, so a call starts at once; calls run
   side by side, so a wait does not hold up the next one, and a cancelled call
   stops here too. */
var initialized = false, looping = false, clientId = "browser-" + Math.random().toString(36).slice(2);
var running = new Map(); // call id -> AbortController

let polling = null, watch = null, wake = null;
function connection() {
  const session = agentSession();
  const token = session?.agentToken ? session.browserToken :
    !hostedAgent() && loadAgentConfig().externalBridge ? agentBridgeToken() : "";
  if (!token) return null;
  const scope = agentScope();
  return {
    headers: { "Content-Type": "application/json", "X-ModelForge-Bridge-Token": token },
    current: () => initialized && scope === agentScope() && (session ? session === agentSession() :
      !hostedAgent() && loadAgentConfig().externalBridge && agentBridgeToken() === token),
    denied() { if (session && session === agentSession()) endAgentSession(); },
  };
}
function cancelPending() {
  wake?.();
  polling?.abort();
  running.forEach((stop) => stop.abort());
  running.clear();
}
onAgentScopeChange(cancelPending);
function pause(ms) {
  return new Promise((go) => {
    const timer = setTimeout(finish, ms);
    function finish() { clearTimeout(timer); wake = null; go(); }
    wake = finish;
  });
}
function status(ok, message) {
  window.dispatchEvent(new CustomEvent("agent-bridge-status", { detail: { ok: ok, message: message || "" } }));
}
async function reply(link, id, result, error) {
  if (!link.current()) return;
  const response = await fetch("/api/agent-bridge/reply", {
    method: "POST", headers: link.headers, redirect: "error",
    body: JSON.stringify({ id: id, result: result, error: error || null }),
  });
  if (response.status === 401) link.denied();
  if (response.status === 400 && !error) throw new Error("Reply too large. Request fewer fields or objects.");
}
async function answer(link, request) {
  if (!link.current()) return;
  if (request.cancel) { var call = running.get(request.id); if (call) call.abort(); return; }
  var stop = new AbortController();
  running.set(request.id, stop);
  try {
    // Start sending a synchronous preview's id in the same turn as its card.
    var result = executeExternalTool(request.name, request.args || {}, { signal: stop.signal });
    if (result?.then) result = await result;
    if (result == null) throw new Error("Unknown or unavailable bridge tool");
    if (!stop.signal.aborted) await reply(link, request.id, result, null);
  } catch (error) {
    if (!stop.signal.aborted) await reply(link, request.id, null, String(error && error.message || error));
  } finally { if (running.get(request.id) === stop) running.delete(request.id); }
}
async function loop() {
  if (looping) return;
  looping = true;
  while (initialized) {
    const link = connection();
    if (!link) { await pause(1000); continue; }
    polling = new AbortController();
    try {
      var response = await fetch("/api/agent-bridge/poll?wait=20000&visible=" + (document.hidden ? 0 : 1) + "&client=" + encodeURIComponent(clientId),
        { headers: link.headers, signal: polling.signal, redirect: "error" });
      if (response.status === 401) link.denied();
      if (response.status === 204) continue;
      if (!response.ok) throw new Error("Bridge HTTP " + response.status);
      answer(link, await response.json()).catch(function (error) { status(false, String(error && error.message || error)); });
    } catch (error) {
      if (polling.signal.aborted) continue;
      status(false, String(error && error.message || error));
      await pause(2000);
    }
  }
  looping = false;
}

export function initExternalAgentBridge() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  agentAvailability().catch(() => {});
  watch = setInterval(agentSession, 500);
  window.addEventListener("pagehide", endAgentSession);
  loop();
}

export function stopExternalAgentBridge() {
  initialized = false;
  clearInterval(watch);
  window.removeEventListener("pagehide", endAgentSession);
  cancelPending();
  if (agentSession()) endAgentSession();
}
