/* run_program: agent programs (script_run.js) with the app's tools, their
   previews collected into one proposal, in the foreground or as a task. */
import { runScript, SCRIPT_LIMITS } from "./script_run.js";

/** o = { live, tools: { name: (args, {signal}) }, isPreview(name), assemble(previews) -> proposal|null } */
export function createProgramRunner(o) {
  /* confirm: shows what was previewed so far and waits for the answer */
  async function execute(args, signal, { confirm, say = () => {} }) {
    const current = o.current?.() || (() => true);
    let previews = [];
    const tools = {};
    for (const [name, run] of Object.entries(o.tools)) {
      tools[name] = async (input, call) => {
        if (!current()) throw new Error("Session ended");
        // a piece this program already moved away blocks nothing at its old place
        const movingItemIds = previews.filter(p => p.commandId === "item.move").map(p => p.plan?.params?.itemId);
        const value = await run(input, { ...call, movingItemIds });
        if (o.isPreview(name) && value && value.ok) previews.push(...(value.choices || value.commands || [value]));
        return value;
      };
    }
    if (confirm) tools.confirm = async (input, call) => {
      const id = showAll();
      if (!id) return { ok: false, reason: "NOTHING_TO_CONFIRM" };
      say("Waiting for the user's answer in ModelForge");
      const answer = await o.live.waitFor({ event: "proposal", proposalId: id, timeoutMs: input.timeoutMs ?? SCRIPT_LIMITS.timeMs }, call.signal);
      say("Working");
      return answer;
    };
    function showAll() {
      if (!current()) throw new Error("Session ended");
      const proposal = previews.length ? o.assemble(previews) : null;
      previews = [];
      return proposal ? o.live.show(proposal) : null;
    }
    const timeMs = Math.max(100, Math.min(600000, Number(args.timeoutMs) || SCRIPT_LIMITS.timeMs));
    const result = await runScript(args.code, { tools, args: args.args, signal, limits: { timeMs } });
    if (!current()) throw new Error("Session ended");
    if (!result.ok) previews = []; // half a plan is not offered
    return { result, previews, showAll };
  }
  async function outside(args, signal, say) {
    const done = await execute(args, signal, { confirm: true, say });
    const wanted = done.previews.length, proposalId = done.showAll();
    return { ...done.result, ...(proposalId ? { proposalId, proposed: wanted, next: "The user must confirm: wait_for {event:\"proposal\"}." } : wanted ? { proposalFailure: "JOINT_PLACEMENT_CONFLICT" } : {}) };
  }
  return {
    /* for outside agents */
    run(args, signal) {
      if (args.background !== true) return outside(args, signal);
      return { ok: true, task: o.live.startTask((stop, say) => outside(args, stop, say), "Program running") };
    },
    /* for the in-app chat: it shows the proposal itself when the turn ends */
    async runInTurn(args, signal) {
      const done = await execute({ ...args, timeoutMs: Math.min(Number(args.timeoutMs) || 20000, 30000) }, signal, { confirm: false });
      return { result: { ...done.result, proposed: done.previews.length }, proposals: done.previews };
    },
  };
}
