// CAD editor commands in the app's capability registry (plan item A1). Each
// catalog command (js/modeler_commands.js) becomes a ui-action capability with
// its label, two-sentence help (js/command_help.js), keywords, shortcut, the
// ribbon place it lives in, and, for a feature command, the parameter schema
// from core/feature_catalog.js. The agent's search_app_tools reads the same
// registry, so the CAD editor's commands become discoverable to it.
import { defineCapability, listCapabilities, unregisterCapability } from "../core/tool_registry.js";
import { FEATURE_CATALOG } from "../core/feature_catalog.js";
import { commandHelpPair } from "../command_help.js";
import { FEATURE_COMMAND } from "../modeler_commands.js";

export const CAD_CAPABILITY_PREFIX = "cad.";

const FEATURE_TYPE_OF = Object.freeze(Object.fromEntries(Object.entries(FEATURE_COMMAND).map(function (pair) { return [pair[1], pair[0]]; })));

/* Plain JSON for a feature's parameters: kind, choices, bounds, default. */
export function featureParameterSchema(type) {
  const spec = FEATURE_CATALOG[type];
  if (!spec || !spec.parameters) return null;
  const out = {};
  Object.keys(spec.parameters).forEach(function (key) {
    const p = spec.parameters[key] || {};
    const entry = { type: p.type || p.kind || "value" };
    ["values", "min", "max", "unit"].forEach(function (k) { if (p[k] !== undefined) entry[k] = Array.isArray(p[k]) ? p[k].slice() : p[k]; });
    if (spec.defaults && spec.defaults[key] !== undefined) entry.default = spec.defaults[key];
    out[key] = entry;
  });
  return out;
}

/* One capability definition per catalog command. `locate(id)` names where the
   command sits in the ribbon ("Features › Start"), or "" when it has no
   button (command search only). */
export function cadCommandCapabilities(catalog, locate) {
  const seen = new Set();
  return (catalog || []).filter(function (command) {
    if (!command || !command.id || seen.has(command.id)) return false;
    seen.add(command.id);
    return true;
  }).map(function (command) {
    const help = commandHelpPair(command.id), type = FEATURE_TYPE_OF[command.id];
    const ribbon = locate ? locate(command.id) : "";
    return {
      id: CAD_CAPABILITY_PREFIX + command.id,
      capability: "ui-action",
      source: "cad-command-catalog",
      target: { kind: "cad-command", id: command.id },
      label: { en: String(command.label || command.id) },
      help: help ? { en: help[0], he: help[1] } : null,
      keywords: String(command.terms || ""),
      icon: command.icon || "",
      shortcut: command.shortcut || "",
      group: command.group || "",
      location: "Model editor" + (ribbon ? " › " + ribbon : command.group ? " › " + command.group : ""),
      featureType: type || null,
      parameters: type ? featureParameterSchema(type) : null,
      availableWhen: command.available ? "in the model editor when its inputs are picked (see help)" : "in the model editor",
    };
  });
}

/* Replace the registry's CAD commands with this catalog's. */
export function registerCadCommands(catalog, locate) {
  listCapabilities().forEach(function (entry) {
    if (entry.source === "cad-command-catalog") unregisterCapability(entry.id);
  });
  return cadCommandCapabilities(catalog, locate).map(defineCapability);
}

/* Where a command's button sits in the editor ribbon: "<tab> › <group>". */
export function ribbonLocator(root) {
  return function (id) {
    const button = root && root.querySelector('[data-command="' + id + '"], [data-tool="' + id + '"]');
    if (!button) return "";
    const pane = button.closest("[data-command-pane]");
    const tab = pane && root.querySelector('[data-cmdtab="' + pane.getAttribute("data-command-pane") + '"]');
    const group = button.closest(".md-command-group");
    const label = group && group.querySelector(".md-command-group-label");
    return [tab && tab.textContent.trim(), label && label.textContent.trim()].filter(Boolean).join(" › ");
  };
}
