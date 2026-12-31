// Run only in the temporary checkout of the reference implementation.
// CI reads the checked-in hashes and never invokes Git.
import { writeFileSync } from "node:fs";
import { cases, harness, exercise } from "../tests/helpers/edit_cases.mjs";

const app = await harness();
const results = {};
for (const scenario of cases) {
  try {
    const result = await exercise(app,scenario);
    if (result.refused) throw Error("refused: "+(result.reason || result.notices));
    const {nodes,walls} = JSON.parse(result.phases[0]);
    const pairs = new Set();
    for (const wall of walls) {
      const ends = [nodes[wall.a],nodes[wall.b]].map(n=>[n.x,n.z].join(",")).sort().join("/");
      if (!wall.geometry && !wall.curve && !wall.bulge) {
        if (pairs.has(ends)) throw Error("duplicate straight wall");
        pairs.add(ends);
      }
      if (ends.split("/")[0] === ends.split("/")[1]) throw Error("zero length");
    }
    results[scenario.key] = result.hashes;
  } catch (error) {
    console.log(scenario.key,error.message);
  }
}
writeFileSync(process.argv[2],JSON.stringify(results,null,0)+"\n");
console.log(Object.keys(results).length,"reference cases");
