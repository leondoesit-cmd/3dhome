/* Mirrored components, variables CSV, view history, exploded-view video,
   assembly instructions and rebuild times as command-catalog data.
   js/modeler/cadflow_actions.js runs them; there is no editor in this file, so
   Node can load the catalog. */
import { mirrorText } from "./assembly_mirror_strings.js";
import { cadflowText } from "./cadflow_strings.js";

/** Catalog entries for js/modeler_commands.js. `editor` is the live CAD state. */
export function cadflowCommands({ editor: E, t }) {
  const part = () => E.docType === "part" && !!E.def, assembly = () => E.docType === "assembly" && !!E.assembly;
  const components = () => assembly() ? E.assembly.components || [] : [];
  const needAssembly = few => () => t(assembly() ? few : "cmdNeedAssembly");
  const mirrored = () => components().some(component => component.mirrorOf);
  return [
    { id: "mirrorcomponent", icon: "ph-flip-horizontal", label: mirrorText("command"), group: t("cmdAssembly"), terms: mirrorText("terms"),
      available: () => components().length > 0, reason: needAssembly("cmdNeedOneComponent") },
    { id: "updatemirror", icon: "ph-arrow-clockwise", label: mirrorText("update"), group: t("cmdAssembly"), terms: mirrorText("terms"),
      available: mirrored, reason: () => assembly() ? mirrorText("noLinked") : t("cmdNeedAssembly") },
    { id: "unlinkmirror", icon: "ph-link-break", label: mirrorText("unlink"), group: t("cmdAssembly"), terms: mirrorText("terms"),
      available: mirrored, reason: () => assembly() ? mirrorText("noLinked") : t("cmdNeedAssembly") },
    { id: "explodevideo", icon: "ph-video-camera", label: cadflowText("videoCommand"), group: t("cmdAssembly"), terms: cadflowText("videoTerms"),
      available: () => components().length > 1, reason: needAssembly("cmdNeedComponents") },
    { id: "assemblyinstructions", icon: "ph-list-numbers", label: cadflowText("stepsCommand"), group: t("cmdAssembly"), terms: cadflowText("stepsTerms"),
      available: () => components().length > 0, reason: needAssembly("cmdNeedOneComponent") },
    { id: "variablesexport", icon: "ph-file-csv", label: cadflowText("csvExport"), group: t("cmdSketch"), terms: cadflowText("csvTerms"), available: part, reason: () => t("cmdNeedPartDoc") },
    { id: "variablesimport", icon: "ph-upload-simple", label: cadflowText("csvImport"), group: t("cmdSketch"), terms: cadflowText("csvTerms"), available: part, reason: () => t("cmdNeedPartDoc") },
    { id: "rebuildreport", icon: "ph-timer", label: cadflowText("timesCommand"), group: t("cmdEvaluate"), terms: cadflowText("timesTerms"), available: part, reason: () => t("cmdNeedPartDoc") },
    { id: "prevview", icon: "ph-caret-left", label: cadflowText("prevView"), group: cadflowText("viewGroup"), terms: cadflowText("viewTerms"), shortcut: "Alt+←",
      available: () => !!E.viewHistory?.canBack(), reason: () => cadflowText("noPrevView") },
    { id: "nextview", icon: "ph-caret-right", label: cadflowText("nextView"), group: cadflowText("viewGroup"), terms: cadflowText("viewTerms"), shortcut: "Alt+→",
      available: () => !!E.viewHistory?.canForward(), reason: () => cadflowText("noNextView") },
  ];
}
