/* Traced walls of a real, private home. They stay in the untracked bench folder: this repository is
   public. Tests that need them run where the files exist and skip elsewhere. */
import { existsSync, readFileSync } from "node:fs";

const file = name => new URL(`../../bench/out/owner-home/${name}.json`, import.meta.url);
const all = ["BE_real", "fit_between_flat", "wall_batch_tracing"].every(name => existsSync(file(name)));
export const withOwnerHome = all ? {} : { skip: "the private home plan is not on this machine" };
export const ownerHome = name => JSON.parse(readFileSync(file(name), "utf8"));
