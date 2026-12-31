// Writes the command decision map for training or testing a chooser model:
//   node tools/export_command_map.mjs [folder]   (default: dataset)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandMap, decisionExamples, decisionSchema } from "../js/agent/command_map.js";

const out = process.argv[2] || "dataset", examples = decisionExamples();
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "command_map.json"), JSON.stringify(commandMap(), null, 1));
writeFileSync(join(out, "command_decision_schema.json"), JSON.stringify(decisionSchema(), null, 1));
writeFileSync(join(out, "command_requests.jsonl"), examples.map((e) => JSON.stringify(e)).join("\n") + "\n");
console.log(commandMap().length + " commands, " + examples.length + " labelled requests in " + out);
