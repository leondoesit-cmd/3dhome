/* What the commands of js/cadflow_commands.js do. */
import { openAssemblyInstructions } from "./assembly_instructions_ui.js";
import { openMirrorComponentsForm, unlinkMirroredComponents, updateMirroredComponents } from "./assembly_mirror_ui.js";
import { chooseVariablesFile, openVariablesExport } from "./variables_csv_ui.js";
import { openExplodeVideo } from "./explode_video_ui.js";
import { openRebuildTimes } from "./rebuild_times_ui.js";
import { nextView, previousView } from "./view_history_ui.js";

// Arrow functions on purpose: the editor modules import each other, and these
// names may not exist yet while this file loads.
const ACTIONS = {
  mirrorcomponent: () => openMirrorComponentsForm(),
  updatemirror: () => updateMirroredComponents(),
  unlinkmirror: () => unlinkMirroredComponents(),
  variablesexport: () => openVariablesExport(),
  variablesimport: () => chooseVariablesFile(),
  assemblyinstructions: () => openAssemblyInstructions(),
  explodevideo: () => openExplodeVideo(),
  rebuildreport: () => openRebuildTimes(),
  prevview: () => previousView(),
  nextview: () => nextView(),
};

export const CADFLOW_ACTIONS = Object.freeze(Object.keys(ACTIONS));

/** Runs the command and says whether it was one of these. */
export function runCadflowCommand(id) {
  if (!Object.hasOwn(ACTIONS, id)) return false;
  ACTIONS[id]();
  return true;
}
