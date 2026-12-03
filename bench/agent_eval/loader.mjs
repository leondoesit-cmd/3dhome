// Node ESM hooks so planner modules that import "three" load headless (same mapping as tests/apartment_rules.test.mjs).
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const root = join(import.meta.dirname, "../..");
const three = pathToFileURL(join(root, "vendor/three/three.module.js")).href;
const addons = pathToFileURL(join(root, "vendor/three/addons/")).href;
export async function resolve(s, c, n) {
  if (s === "three") return { url: three, format: "module", shortCircuit: true };
  if (s === "three/tsl" || s === "three/webgpu") return { url: three.slice(0, -"three.module.js".length) + "three." + s.slice(6) + ".js", format: "module", shortCircuit: true };
  if (s.startsWith("three/addons/")) return { url: addons + s.slice(13), format: "module", shortCircuit: true };
  return n(s, c);
}
