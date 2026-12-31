// A customer signs in to this tab. External access is a separate, explicit
// opt-in. The account key never becomes a model key or an MCP credential.
import { agentAvailability, agentSession, endAgentSession, startAgentSession } from "./session.js";
import { registerStrings } from "../i18n.js";
import { cloudUser, currentProject } from "../cloud/client.js";

registerStrings({
  agent_session_title: ["Project access", "גישה לפרויקט"],
  agent_cloud_first: ["Sign in and save or open a cloud project in Project workspace first.", "תחילה יש להתחבר ולשמור או לפתוח פרויקט בענן בסביבת הפרויקט."],
  agent_session_key: ["Customer access key", "מפתח גישה אישי"],
  agent_session_share: ["Allow an external MCP agent to access this project", "לאפשר לסוכן MCP חיצוני גישה לפרויקט הזה"],
  agent_session_hint: ["Access ends after one hour, on disconnect or when switching projects. Only share the temporary MCP token with a trusted client.", "הגישה מסתיימת אחרי שעה, בניתוק או במעבר לפרויקט אחר. יש למסור את אסימון ה־MCP הזמני רק לכלי מהימן."],
  agent_session_start: ["Connect project", "חיבור הפרויקט"],
  agent_session_required: ["Connect this project with your customer access key in AI agent settings to use the server model.", "כדי להשתמש במודל שבשרת, יש לחבר את הפרויקט בהגדרות הסוכן עם מפתח גישה אישי."],
  agent_session_end: ["Disconnect", "ניתוק"],
  agent_session_failed: ["Could not connect. Check your access key and project permissions.", "החיבור נכשל. יש לבדוק את מפתח הגישה ואת ההרשאות לפרויקט."],
  agent_session_read: ["Read only", "קריאה בלבד"],
  agent_session_preview: ["Read and preview", "קריאה ותצוגה מקדימה"],
  agent_session_until: ["Until", "עד"],
  agent_session_copy: ["Copy temporary MCP token", "העתקת אסימון MCP זמני"],
  agent_session_copied: ["Token copied", "האסימון הועתק"],
  agent_session_clipboard: ["Allow clipboard access to copy the token.", "יש לאפשר גישה ללוח כדי להעתיק את האסימון."],
  agent_session_quota: ["Server model requests today (UTC)", "בקשות למודל בשרת היום (UTC)"],
});

export async function mountAgentSession({ form, connection, bridgeKey, checks, field, el, t, workspace, resetProvider }) {
  const info = await agentAvailability().catch(() => null);
  if (!info?.hosted) return;
  bridgeKey.parentElement.remove();
  for (const name of ["externalBridge", "persistConversation"]) checks.querySelector('[data-key="' + name + '"]')?.parentElement.remove();
  if (!info.enabled) return;
  const card = el("section", "agent-connection-card");
  card.dataset.role = "project-session";
  form.insertBefore(card, connection);
  function render() {
    const session = agentSession(), project = workspace();
    card.replaceChildren();
    const status = el("p", "agent-settings-section-hint");
    status.setAttribute("role", "status");
    card.append(el("strong", "agent-settings-section-title", t("agent_session_title") + " · " + project.name));
    const actions = el("div", "agent-data-actions");
    if (session) {
      const until = new Date(session.expiresAt).toLocaleTimeString();
      const mode = t(session.preview ? "agent_session_preview" : "agent_session_read");
      status.textContent = session.accountId + " · " + mode + " · " + t("agent_session_until") + " " + until;
      if (session.agentToken) {
        const url = el("input");
        url.readOnly = true; url.dir = "ltr"; url.value = location.origin + "/api/agent-mcp";
        field("MCP URL", url, card);
        const copy = el("button", null, t("agent_session_copy"));
        copy.type = "button";
        copy.onclick = async () => {
          if (agentSession() !== session) return;
          try { await navigator.clipboard.writeText(session.agentToken); copy.textContent = t("agent_session_copied"); }
          catch { status.textContent = t("agent_session_clipboard"); }
        };
        actions.append(copy);
      }
      const disconnect = el("button", null, t("agent_session_end"));
      disconnect.type = "button";
      disconnect.onclick = () => { if (agentSession() === session) endAgentSession(); };
      actions.append(disconnect);
      const quota = el("small", "agent-model-note");
      function showQuota(q) { quota.textContent = t("agent_session_quota") + " " + q.used + " / " + q.dailyRequests; }
      showQuota(session.quota);
      card.append(quota);
      fetch("/api/agent/status", { headers: { "X-ModelForge-Agent-Token": session.browserToken }, redirect: "error",
        signal: session.controller.signal }).then(async (response) => {
        if (response.status === 401 && session === agentSession()) endAgentSession();
        if (response.ok) showQuota((await response.json()).quota);
      }).catch(() => {});
      session.controller.signal.addEventListener("abort", () => {
        resetProvider();
        render();
      }, { once: true });
    } else {
      const key = el("input");
      key.type = "password"; key.autocomplete = "off"; key.dataset.role = "account-key";
      if (!info.cloud) field(t("agent_session_key"), key, card);
      else if (!cloudUser() || !currentProject(project)) {
        status.textContent = t("agent_cloud_first");
        card.append(status);
        return;
      }
      const share = el("input"), label = el("label");
      share.type = "checkbox"; share.dataset.role = "share-project";
      label.append(share, document.createTextNode(t("agent_session_share")));
      card.append(label);
      const connect = el("button", "btn-accent", t("agent_session_start"));
      connect.type = "button";
      actions.append(connect);
      status.textContent = t("agent_session_hint");
      connect.onclick = async () => {
        if (project.documentKey !== workspace().documentKey || project.id !== workspace().id) return render();
        connect.disabled = true;
        const accountKey = key.value;
        key.value = "";
        try { await startAgentSession(accountKey, share.checked); resetProvider(); render(); }
        catch (error) {
          status.textContent = t("agent_session_failed") + (/^\d+$/.test(error.message) ? " (" + error.message + ")" : "");
          connect.disabled = false;
        }
      };
    }
    card.append(status, actions);
  }
  render();
}
