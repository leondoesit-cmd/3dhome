import { getLang } from "../i18n.js";
import { t } from "../modeler_strings.js";

const singular = {
  mdSteps: ["צעד", "step"],
  welcomeSteps: ["שלב", "step"],
  wfEditableSteps: ["שלב לעריכה", "editable step"],
  profileLoops: ["לולאה סגורה", "closed loop"],
  profileRegions: ["אזור סגור", "enclosed region"],
  sketchesSelected: ["סקיצה נבחרה", "sketch selected"],
  featuresSelected: ["תכונה", "feature"],
  topologyRefs: ["ייחוס טופולוגי", "topology reference"],
  sketches: ["סקיצה", "sketch"]
};

export function editorCount(n, key) {
  const word = n === 1 ? singular[key][getLang() === "he" ? 0 : 1] : key === "sketches" ? t(key).toLowerCase() : t(key);
  return n + " " + word;
}
