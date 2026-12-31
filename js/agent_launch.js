import { installAgentBridge } from './agent_runtime.js';
import { agentScope } from './agent/session.js';
import { t } from './i18n.js';
// The panel module (ui_agent.js and its grounding/preview chain) is fetched on
// first use: a click on the launcher, an Ask-agent request, or a forwarded
// tutor/bridge event. The command/preview bridge below needs none of it.

let pending = null, initialized = false, loaded = false;
const forwardedEvents = ['agent-tutor-intervention', 'agent-external-proposal'];
function loadPanel() {
  if (!pending) {
    pending = import('./ui_agent.js').then(panel => {
      panel.initAgent(false);
      loaded = true;
      forwardedEvents.forEach(type => window.removeEventListener(type, forward));
      return panel;
    });
    pending.catch(() => { pending = null; });
  }
  return pending;
}
function report(error) { console.error('Agent panel failed to load', error); }
// Give the first click immediate feedback while the panel modules arrive.
// initAgent in ui_agent.js adopts this very element, including its open state.
function openLoadingPanel() {
  let panel = document.getElementById("agent-dock");
  if (!panel) {
    panel = document.createElement("aside");
    panel.id = "agent-dock";
    panel.className = "agent-dock";
    panel.setAttribute("aria-busy", "true");
    panel.innerHTML = '<header><div><i class="ph ph-robot"></i><strong></strong></div><button id="agentSettings"><i class="ph ph-gear"></i></button><button id="agentClose"><i class="ph ph-x"></i></button></header><div class="agent-progress"><span class="agent-progress-track"><span></span></span></div>';
    panel.querySelector("strong").textContent = t("agent_title");
    const settings = panel.querySelector("#agentSettings"), close = panel.querySelector("#agentClose");
    settings.title = t("settings_title");
    settings.onclick = () => window.dispatchEvent(new CustomEvent("agent-open-settings"));
    close.title = t("close");
    close.onclick = () => panel.classList.remove("on");
    document.body.appendChild(panel);
  }
  panel.classList.add("on");
  return panel;
}
function forward(event) {
  const type = event.type, detail = event.detail, scope = agentScope();
  loadPanel().then(() => {
    if (scope === agentScope()) window.dispatchEvent(new CustomEvent(type, { detail }));
  }).catch(report);
}
export function initAgent() {
  if (initialized) return;
  initialized = true;
  // The command/preview bridge remains available before the optional UI is constructed.
  installAgentBridge();
  const launch = document.getElementById('agentBtn');
  if (launch) launch.onclick = () => {
    // While the module is still loading a second click must not close it again.
    if (loaded) return loadPanel().then(panel => panel.toggleAgent()).catch(report);
    const shell = openLoadingPanel();
    loadPanel().then(panel => {
      if (shell.classList.contains("on")) panel.openAgent();
    }).catch(error => { shell.remove(); report(error); });
  };
  forwardedEvents.forEach(type => window.addEventListener(type, forward));
  window.addEventListener('agent-panel-ready', () => {
    forwardedEvents.forEach(type => window.removeEventListener(type, forward));
  }, { once: true });
}
export function askAgent(text) {
  if (!text || !String(text).trim()) return false;
  const scope = agentScope();
  loadPanel().then(module => { if (scope === agentScope()) module.askAgent(text); }).catch(report);
  return true;
}
