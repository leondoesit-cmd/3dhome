// One request answered by the in-browser model, in the form agent_runtime.js
// expects from any provider: a message with tool calls, or a JSON answer.
// The model picks once; later rounds only try the next place for that pick.
import { t, getLang } from "../i18n.js";
import { fmtLen, hebrewUnits } from "../display_units.js";
import { partCode } from "../part_codes.js";
import { FURN } from "../furniture_models.js";
import { flabel, flabels } from "../furniture_meta.js";
import { PRO_HE } from "../pro_catalog.js";
import { commandMap } from "./command_map.js";
import { decide, loadDecisionModel } from "./decision_model.js";
import { decisionName, decisionStep } from "./decision_turn.js";
import { requestNumbers } from "./request_numbers.js";
import { requestResize } from "./request_resize.js";
import { namedRooms, pieceSaid, saysBetween, saysTurn, saysWall, selectionFor, shortcutOf } from "./request_rooms.js";

const SURE = 0.5; // below this the user chooses between the closest commands
const ACTS_ON_ONE = /^(?:item\.(?!place)|plan\/act:(?:deleteSel|rotR|dupSel|faceAuto|lockStruct|makeSeamless)$)/;
const PER_NAME = 2; // two of a name already mean "ask which"; more only slow the model
const BY_HAND = { "wall.draw": "plan/tool:wall", "room.stamp": "plan/tool:roomstamp" };
/* Questions whose answer completes the request before them ("How far?" "50 cm"). */
const OPEN_ENDS = ["local_where", "local_how_far", "local_beside_what", "local_what_piece", "local_which_opening", "local_room_size", "local_which_piece", "local_which_room",
  "local_resize_room", "local_resize_axis", "local_resize_amount"];
let offered = null; // { text, options: Map(title → command) } of the last "did you mean"

const reply = value => ({ message: { role: "assistant", content: JSON.stringify({ confidence: 1, ...value }) } });
const answer = (key, values) => reply({ mode: "answer", message: t("agent_" + key, values) });
const recordOf = id => commandMap().find(r => r.id === id);
const titleOf = id => { const title = recordOf(id)?.title; return title ? title[getLang() === "he" ? "he" : "en"] : id; };
const run = (key, values, what) => { const out = answer(key, values); out.message.run = what; return out; };
/* A command the app runs from a button. Looking and opening happen at once; saving, deleting,
   importing and sharing wait for the user's click (js/ui_agent.js draws it). */
const AT_ONCE = new Set(["view", "panel", "mode", "read"]);
function guide(id, item, env, request) {
  const record = recordOf(BY_HAND[id] || id), name = titleOf(record?.id || id);
  if (record?.id.startsWith("plan/")) {
    const target = selectionFor(record.needs.find(need => /select/.test(need)), item, env.selectionKind, request);
    if (target.say) return answer(target.say, { title: name });
    const piece = target.piece != null && env.scene.items.find(it => String(it.id) === String(target.piece));
    const title = piece ? name + ": " + flabel(piece.type) : name;
    const auto = AT_ONCE.has(record.effect);
    return run(auto ? "local_opened" : "local_run", { title }, { bind: record.id.slice(5), label: record.title.en, title, auto, ...(piece && { piece: piece.id }) });
  }
  const how = String(record?.run?.how || "");
  const path = getLang() === "he" ? how.split(" › ").map(part => PRO_HE[part] || part).join(" › ") : how;
  return answer("local_guide", { title: name, path });
}
function offer(text, commands) {
  const options = new Map(commands.filter(c => recordOf(c.id)).slice(0, 3).map(c => [titleOf(c.id), c.id]));
  if (!options.size) return answer("local_cannot");
  offered = { text, options };
  return reply({ mode: "ask", question: t("agent_local_did_you_mean"), options: [...options.keys()] });
}
/** The latest request; an answer to one of our own questions is read together with what it answers. */
export function requestText(conversation, questions) {
  const said = conversation.filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
  let text = "", i = said.length - 1;
  for (; i >= 0; i -= 2) {
    if (said[i].role !== "user") break;
    text = said[i].content.trim() + (text && ", " + text);
    if (!questions.has(said[i - 1]?.content)) break;
  }
  return text.slice(0, 400);
}
/** The pieces the model may point at: at most two of a name, the selected one always. */
export function choicePieces(items, selectedId, label) {
  const count = new Map(), out = [];
  const chosen = items.find(it => String(it.id) === String(selectedId));
  for (const it of chosen ? [chosen, ...items.filter(x => x !== chosen)] : items) {
    const name = decisionName(it, label(it.type)), n = (count.get(name) || 0) + 1;
    count.set(name, n);
    if (n <= PER_NAME) out.push({ id: it.id, name });
  }
  return { pieces: out.slice(0, 60), selected: chosen ? 0 : -1 };
}

/** The room a request names, as decisionStep takes it. */
function placeOf(d, request, rooms) {
  const roomTypes = Object.fromEntries(rooms.map(r => [r.key, r.type]));
  if (!/^(item\.(place|move|snap)|opening\.place)$/.test(d.command)) return { roomTypes };
  const named = namedRooms(request, rooms);
  if (!named.length) return { roomTypes };
  if (named.some(keys => !keys.length)) return { say: "local_no_such_room" };
  if (d.command === "opening.place" && named.length > 1 && saysBetween(request)) return { roomTypes, between: [named[0][0], named[1][0]] };
  const keys = named.at(-1), names = new Set(rooms.filter(r => keys.includes(r.key) && r.name).map(r => r.name));
  return keys.length > 1 && names.size === keys.length ? { say: "local_which_room" } : { roomTypes, room: keys[0] };
}
// Disambiguate identical room names with the wall codes printed on the plan.
// The parser accepts the original key in parentheses when the user chooses one.
function resizeRoomChoice(text, rooms, display) {
  for (const { key } of rooms || []) {
    const codes = String(key).split(",").map(id => partCode("wall", id)).filter(Boolean);
    if (!codes.length) continue;
    const raw = "(" + key + ")", label = "(" + codes.join(" ") + ")";
    text = display ? text.replace(raw, label) : text.replace(label, raw);
  }
  return text;
}

/** env: { scene, rooms: [{key,name,type}], selection: a piece id, selectionKind, onProgress } → the chat function of one turn. */
export function createBrowserChat(env) {
  let tries = null, round = 0;
  async function first(messages) {
    const text = requestText(messages, new Set(OPEN_ENDS.map(key => t("agent_" + key))));
    const inRoom = env.selectedRoom ?? (env.selectionKind === "room" ? env.selection : null);
    const sized = said => requestResize(resizeRoomChoice(said, env.rooms, false), env.rooms, inRoom);
    // a whole new request does not complete the question left open before it
    const alone = sized(messages.findLast(m => m.role === "user")?.content || ""), resize = alone?.params || alone?.say ? alone : sized(text);
    if (resize) {
      if (resize.say) return answer(resize.say);
      if (resize.ask) return reply({ mode: "ask", question: t("agent_" + resize.ask),
        options: resize.options?.map(value => value.startsWith("local_") ? t("agent_" + value)
          : resizeRoomChoice(value, env.rooms, true)) });
      tries = decisionStep({ command: "room.resize", params: resize.params }).tries;
      return null;
    }
    const quick = shortcutOf(messages.findLast(m => m.role === "user")?.content);
    if (quick === "hello") return answer("local_hello");
    if (quick) return run("local_run", { title: t("agent_local_" + quick) }, { history: quick, title: t("agent_local_" + quick), auto: false });
    env.onProgress?.({ phase: "load" });
    await loadDecisionModel();
    env.onProgress?.({ phase: "prompt" });
    const last = messages.findLast(m => m.role === "user")?.content.trim(), chosen = offered?.options.get(last), request = chosen ? offered.text : text;
    offered = null;
    const label = type => flabels(type), { pieces, selected } = choicePieces(env.scene.items, env.selection, label);
    const d = await decide(request, pieces, selected);
    if (chosen) d.command = chosen;
    else if (d.confidence < SURE) return offer(request, d.commands);
    if ((d.item == null || d.item === "?") && ACTS_ON_ONE.test(d.command)) d.item = pieceSaid(request, pieces, env.selection) ?? d.item;
    const place = placeOf(d, request, env.rooms || []);
    if (place.say) return answer(place.say);
    const step = decisionStep(d, requestNumbers(request), { scene: env.scene, sizes: FURN, focus: env.selection, saysWall: saysWall(request), saysTurn: saysTurn(request), ...place });
    if (step.say) return answer(step.say, step.values);
    if (step.guide) return guide(step.guide, d.item, env, request);
    tries = step.tries;
    return null;
  }
  return async function chat(config, messages) {
    if (!tries) { const done = await first(messages); if (done) return done; }
    if (round < tries.length) {
      const calls = tries[round].map((c, i) => ({ id: "local-" + round + "-" + i, type: "function", function: { name: c.name, arguments: c.args } }));
      round++;
      return { message: { role: "assistant", content: "", tool_calls: calls } };
    }
    let reason = "";
    let refusal;
    try { refusal = JSON.parse(messages.findLast(m => m.role === "tool").content); reason = refusal.reason || ""; } catch (_) { /* no reason given */ }
    if (tries[0]?.[0]?.args?.commandId === "room.resize") {
      const blocker = refusal?.blocker || {};
      const name = blocker.name || (blocker.kind === "item" && blocker.type ? flabel(blocker.type) : "");
      const who = name || partCode(blocker.kind, blocker.id, blocker);
      const dimension = blocker.dimension;
      const value = dimension?.value;
      const size = dimension?.angle ? Math.round(value * 10) / 10 + "°"
        : hebrewUnits(fmtLen(value, { domain: "plan", suffix: true }));
      const detail = reason === "RESIZE_HELD" && Number.isFinite(value)
        ? dimension.type === "length" ? "held_length" : dimension.type === "offset" ? "held_offset" : "held_measure"
        : reason;
      const key = "agent_local_resize_" + detail;
      const why = t(key, { who, size });
      const response = answer("local_refused", { why: why === key ? t("agent_local_resize_blocked", { who }) : why });
      if (reason === "RESIZE_HELD") {
        response.message.resizeBlocker = blocker;
        response.message.resizeOffers = refusal.offers;
        response.message.resizeRequest = tries[0][0].args.params;
      }
      return response;
    }
    const why = t("ag_why_" + reason);
    return !reason || /NO_PLACEMENT_FIT|INVALID_ITEM_POSITION|OPENING_/.test(reason) ? answer("local_no_fit") : answer("local_refused", { why: why === "ag_why_" + reason ? reason : why });
  };
}
