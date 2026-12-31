import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile), root = fileURLToPath(new URL("..", import.meta.url));

/* The furniture list is filled in by files that also use the geometry code. An
   import from geometry back to furniture leaves whichever loads first without
   the list, so each of them has to load on its own, first. */
test("each furniture file loads first without the others", async () => {
  const files = ["furniture_models", "furniture_extra", "furniture_accents", "furniture_meta", "furniture_api", "commands/room_resize"];
  await Promise.all(files.map(async file => {
    const { stdout } = await run(process.execPath,
      ["--input-type=module", "-e", `await import("./js/${file}.js"); process.stdout.write("ok"); process.exit(0)`], { cwd: root });
    assert.equal(stdout.slice(-2), "ok", file);
  }));
});
