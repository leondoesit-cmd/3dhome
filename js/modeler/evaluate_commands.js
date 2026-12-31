// The Evaluate analyses, measuring tools and reference meshes as commands: what
// each id runs and its button in the ribbon.
import { commandButton } from "./editor_dom.js";
import { openAnalysis } from "./evaluate_analysis_ui.js";
import { openDistance } from "./evaluate_distance_ui.js";
import { openSectionProperties } from "./evaluate_section_ui.js";
import { evaluateLabel } from "./evaluate_strings.js";
import { importReferenceMesh, openReferenceMeshes } from "./reference_mesh_ui.js";

export const EVALUATE_COMMANDS = {
  draftcheck: () => openAnalysis("draft"),
  thickness: () => openAnalysis("thickness"),
  overhang: () => openAnalysis("overhang"),
  distance: () => openDistance(),
  sectionprops: () => openSectionProperties(),
  meshin: () => importReferenceMesh(),
  refmeshes: () => openReferenceMeshes(),
};

export const evaluateRibbonButtons = () => [
  commandButton("distance", evaluateLabel("distance")),
  commandButton("sectionprops", evaluateLabel("sectionprops")),
  commandButton("draftcheck", evaluateLabel("draftcheck")),
  commandButton("thickness", evaluateLabel("thickness")),
  commandButton("overhang", evaluateLabel("overhang")),
];
export const referenceRibbonButtons = () => [
  commandButton("meshin", evaluateLabel("meshin")),
  commandButton("refmeshes", evaluateLabel("refmeshes")),
];
