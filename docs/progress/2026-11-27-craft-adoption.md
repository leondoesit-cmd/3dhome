# Craft adoption: interface, kernel and test items (2026-11-27)

The plan is `C:\Users\liron\.claude\plans\recursive-coalescing-meerkat-of-d8c12fd5-a7e5-4617-a501-027d1dcf568f.md`. Speed items are in `docs/performance-2026-11-26.md`. One fragment per change, so parallel work does not conflict (A7).

## Interface

- **I1, timeline issue marks.** `js/core/tree_issue_marks.js`, `js/modeler_tree.js`, `js/modeler/feature_tree.js`, `js/tree_issue_strings.js`.
  - A history row is marked with its worst issue. An error (octagon) and a warning (triangle) differ by icon as well as colour.
  - A folder or section is marked with the worst issue inside it, in a hollow version of the same icon. Clicking that mark opens the folder.
  - The tooltip lists issues by severity, the issues inside, and the build time.
  - The right-click menu gains "Copy error message".
  - Build times come from the worker (`buildMs` per kernel step, added up per authoring feature). They are stored in `document.lastRebuild.buildMs`, never on feature records, so no signature or stamp changes with them.
  - Warning-only rows are no longer styled as errors.
- **I6, Shift+Space.** It steps the part-mode overlap chip (`stepPickCycle`); Space alone still opens the view selector. The chip's tip says so.
- **I8, command search; I10, Messages log; I13, welcome samples.** Done in their own sessions (see those sessions).
- **I12, token gate.** `tools/token_check.mjs` is in `npm run check`.
  - It checks 16 text and control pairs in each of the five themes.
  - It ratchets each stylesheet's count of literal colours.
  - Known misses are in `tools/token_baseline.json`, which may only shrink.
  - Finding: the field border (`--input-border` on `--input-bg`) is under 3:1 in every theme (1.6–2.6). Fixing it darkens every input outline; that is left for a decision.
  - Not done: a colour-blind palette preference.
- **I2, plain-language refusal.** A fillet or chamfer the kernel refuses for its size now says "Radius too large here · largest that fits: 6.25 mm", in the document unit (`js/finish_refusal_text.js`).

## Kernel and test methods (on OCC)

- **K1, typed kernel errors.** `js/cad_kernel/errors.js`.
  - Kinds: Invalid, Unsupported, TooLarge{largest}, NoRoom, Numerical, InvalidResult, Failed, Cancelled.
  - A refused fillet or chamfer finish bisects for the largest size that builds: at most 6 kernel tries, stopped by the job's cancel signal.
  - Kind and size cross the worker boundary.
- **K3, analytic oracle.** `tests/oracle/analytic_cases.json` holds 8 hand-worked parts (primitives, the three booleans, an offset notch, a tube); `tests/kernel_oracle.test.mjs` replays them through the worker and checks volume, centre of mass and bounding box.
- **K5.** `tests/oracle/known_failing.json` may only shrink: a listed case must still fail.
- **K6, hostile parameters.** `tests/command_hostile_params.test.mjs` runs every planner command × every documented parameter × 16 junk values.
  - Finding, fixed: `prepareCommand` threw "Non-finite JSON number" or "Undefined is not JSON" when params held NaN, Infinity or undefined, because it cloned them outside its try. They are now refused as `INVALID_PARAMS`.
- **K7, failure dumps.**
  - The worker keeps its last 5 failed requests (`failure-dumps` request, `__mfTrace.failures()` in the browser).
  - `node tools/replay_failure.mjs dump.json` replays them headless and says whether the kernel revisions changed since.
- **K4, kernel ladder.**
  - `node tools/kernel_ladder.mjs` builds the 8 oracle parts and the 3 benchmark models on fresh worker executors (best of 3).
  - It compares them with `tests/data/kernel_golden.json` (`--bless` writes it) and flags a case only when it is over 2× **and** over 0.25 s slower, or stops building.
  - It is not part of `npm test`, because timings depend on the machine.

## Agent control

- **A5, profiler for agents.**
  - The read-only tool `get_performance_trace` (start, stop, status, dump) is declared in `js/agent_runtime.js`, allowed in `server/relay.mjs` and advertised by `server/agent_mcp.mjs`.
  - Tool results are now awaited in both the bridge and the in-app agent loop, so an asynchronous read tool works. Awaiting the existing synchronous tools changes nothing for them.
- **A3, rollback on a throw: deferred.**
  - Planner actions push their own history entries (`pushHistory`), and the history API refuses a push during an active transaction (`requireNoCommandTransaction`). A generic begin/abort around `runAction` would therefore break ordinary actions.
  - It has to be adopted handler by handler. Commands that go through `js/commands/executor.js` already roll back (`ROLLBACK_FAILED` path).
