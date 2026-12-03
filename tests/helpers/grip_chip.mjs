import { moduleSource } from "./module_source.mjs";
import { sourceFunctionText } from "./source_function.mjs";

const source = moduleSource("js/interaction.js");
const createCleanup = new Function("plan",
  ["syncGripChip", "hideGripChip"].map(name => sourceFunctionText(source, name)).join("\n") +
  "\nreturn hideGripChip;");

export function hideGripChipFor(plan) {
  return createCleanup(plan);
}
