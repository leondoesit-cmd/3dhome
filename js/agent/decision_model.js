// The assistant model that runs inside the browser (no server, no key): mmBERT
// with the app's own decision heads, from /models/assistant (not in git).
// It reads the request and the plan's pieces and picks; it never writes text.
import { createSession, hasWebGpu, loadOrt } from "../ml/ort_runtime.js";
import { createDecisionTokenizer } from "./decision_tokenizer.js";
import { decisionPrompt } from "./decision_turn.js";

const DIR = new URL("../../models/assistant/", import.meta.url).href;
let ready = null;

async function file(name) {
  const response = await fetch(DIR + name);
  if (!response.ok) throw new Error("BROWSER_MODEL_MISSING");
  return response.json();
}
async function load() {
  const about = await file("model.json"), words = await file("words.json");
  const session = await createSession(DIR + about.file, (await hasWebGpu()) ? "webgpu" : "wasm");
  return { about, session, ort: await loadOrt(), encode: createDecisionTokenizer(words) };
}
/** Loads once; a failed load may be tried again. */
export function loadDecisionModel() {
  if (!ready) ready = load().catch(error => { ready = null; throw error; });
  return ready;
}

/** Softmax at the measured temperature, best first. */
export function rankChoices(scores, labels, temperature = 1) {
  const top = Math.max(...scores), e = Array.from(scores, s => Math.exp((s - top) / temperature)), sum = e.reduce((a, b) => a + b, 0);
  return e.map((v, i) => ({ id: labels[i], p: v / sum })).sort((a, b) => b.p - a.p);
}
/** Raw scores → the choices decisionStep takes. Two pieces of one name are never guessed between. */
export function readDecision(scores, about, pieces, selected) {
  const best = values => values.indexOf(Math.max(...values));
  const pick = name => { const label = about.heads[name][best(Array.from(scores[name]))]; return label === "-" ? null : label; };
  const pointer = name => {
    const at = best(Array.from(scores[name]));
    if (at === pieces.length) return selected >= 0 ? pieces[selected].id : "?";
    if (at > pieces.length) return null;
    return pieces.filter(p => p.name === pieces[at].name).length > 1 ? "?" : pieces[at].id;
  };
  // the planner's assistant: tools of the model editor and the cabinet designer are out of reach here
  const here = about.heads.cmd.map((id, i) => i).filter(i => !/^(model|cab)\//.test(about.heads.cmd[i]));
  const commands = rankChoices(here.map(i => scores.cmd[i]), here.map(i => about.heads.cmd[i]), about.temperature);
  return { command: commands[0].id, confidence: commands[0].p, commands: commands.slice(0, 4),
    item: pointer("item"), ref: pointer("ref"), wall: pick("wall"), side: pick("side"), face: pick("face"), dir: pick("dir"), open: pick("open"), room: pick("room"), type: pick("type") };
}

/** pieces: [{ id, name }] · selected: index or -1 */
export async function decide(text, pieces, selected = -1) {
  const { about, session, ort, encode } = await loadDecisionModel();
  const { prompt, marks } = decisionPrompt(text, pieces.map(p => p.name), selected), { ids, ends } = encode(prompt, marks);
  const long = list => new ort.Tensor("int64", BigInt64Array.from(list, BigInt), [1, list.length]);
  const out = await session.run({ input_ids: long(ids), attention_mask: long(ids.map(() => 1)), ends: long(ends) }), scores = {};
  for (const name of session.outputNames) { scores[name] = await out[name].getData(); out[name].dispose?.(); }
  return readDecision(scores, about, pieces, selected);
}
