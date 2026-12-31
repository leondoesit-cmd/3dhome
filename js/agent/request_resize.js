// Local room resize requests. Anything not accounted for by a single request
// (and possibly its clarification answers) belongs to the decision model.
import { resizeSpans } from "./request_resize_spans.js";

function choices(keys, rooms) {
  const names = keys.map(key => rooms.find(r => r.key === key)?.name || "");
  return names.map((name, i) => (name && names.indexOf(name) === names.lastIndexOf(name) ? name : (name + " (" + keys[i] + ")").trim()));
}

const axisOf = word => /^(widen|narrow)$/.test(word) ? "width" : /^(lengthen|shorten)$/.test(word) ? "depth" : null;
const sideAxis = side => side === "left" || side === "right" ? "width" : "depth";
const shrink = word => /^(shrink|narrow|shorten)$/.test(word);
const cm = (amount, factor) => Math.round(amount.v * (amount.k || factor) * 100) / 100;

function dimensions(spans, values) {
  const [a, b] = values;
  if (a.relative) return;
  const gap = spans.filter(s => s.start >= a.end && s.end <= b.start);
  const factor = a.k || b.k || (Math.max(a.v, b.v) > 30 ? 1 : 100);
  if (gap.length === 1 && gap[0].type === "separator") {
    return { width: cm(a, factor), depth: cm(b, factor) };
  }
  // Each measurement must own its adjective, in either order.
  const [first, join] = gap;
  const second = spans.find(s => s.start === b.end);
  if (gap.length !== 2 || first.type !== "adjective" || join.type !== "separator" ||
      second?.type !== "adjective" || first.value === second.value) return;
  if (spans.some(s => s.type === "axis" ||
      s.type === "adjective" && s !== first && s !== second)) return;
  return { [first.value]: cm(a, factor), [second.value]: cm(b, factor) };
}

function target(references, rooms) {
  const [first, answer] = references;
  if (!first.keys.length && !first.generic) return { say: "local_no_such_room" };
  let keys = first.keys;
  if (answer) {
    // A clarification can narrow a previous choice. Never combine two jobs.
    if (keys.length === 1 || answer.keys.length !== 1 || keys.length && !keys.includes(answer.keys[0])) return null;
    keys = answer.keys;
  }
  if (keys.length === 1) return { roomKey: keys[0] };
  return { ask: "local_resize_room", ...(keys.length && { options: choices(keys, rooms) }) };
}

/** { params } for room.resize, { ask, options } or { say }. Null defers to the model. */
export function requestResize(input, rooms = [], selected = null) {
  const parsed = resizeSpans(input, rooms, selected);
  if (!parsed) return null;
  const { spans, purposeAt } = parsed;
  const all = type => spans.filter(s => s.type === type);
  const refs = spans.filter(s => s.type === "room" || s.type === "wall");
  if (!refs.length || refs.length > 2 || all("donor").length > 1) return null;
  const wall = all("wall")[0];
  if (wall && wall !== refs[0]) return null;
  for (const [i, span] of spans.entries()) {
    if ((span.type === "location" || span.prefix?.includes("ב")) && spans[i - 1]?.type !== "axis" && span !== wall) return null;
    if (span.type === "pronoun" && !all("complaint").some(c => refs[0].end <= c.start && c.end <= span.start)) return null;
    if (span.type === "donor" && spans[i + 1] && spans[i + 1].type !== "break") return null;
    if (span === refs[1] && !all("break").some(b => refs[0].end <= b.start && b.end <= span.start)) return null;
  }
  const verbs = all("verb");
  if (verbs[0]?.word === "תעשה" && /^(יהיה|תהיה)$/.test(verbs[1]?.word)) verbs.splice(1, 1);
  const implied = parsed.preference && refs[0].type === "room" && refs[0].start === 0;
  if (verbs.length > 1 || !verbs.length && !implied) return null;
  const verb = verbs[0]?.value || "set", modifiers = all("modifier").map(s => s.value);
  if (purposeAt != null) {
    const dimension = spans.some(s => s.end <= purposeAt &&
      (["axis", "adjective", "amount", "direction", "wall"].includes(s.type) || axisOf(s.value)));
    if (verbs[0]?.end > purposeAt || refs[0].end > purposeAt || !dimension) return null;
  }
  const actions = [verb, ...modifiers].filter(v => v !== "set" && v !== "shift");
  if (actions.some(shrink) && !actions.every(shrink)) return null;
  const axes = new Set(spans.filter(s => s.type === "axis" || s.type === "adjective").map(s => s.value));
  for (const mod of modifiers) if (axisOf(mod)) axes.add(axisOf(mod));
  const amounts = all("amount");
  if (amounts.length > 2 || all("separator").length !== Number(amounts.length === 2)) return null;
  if (amounts.length === 2 && actions.length) return null;
  const pair = amounts.length === 2 && dimensions(spans, amounts);
  if (amounts.length === 2 && !pair) return null;
  if (axes.size > 1 && !pair) return null;
  const [direction] = all("direction"), [motion] = all("motion");
  if (all("motion").length + all("direction").length > 1) return null;
  let side = direction?.value, decrease = actions.some(shrink);
  if (pair && side) return null;
  if (wall) {
    if (verb !== "shift" || !motion && !direction || pair || modifiers.length || axes.size) return null;
    if (side && sideAxis(side) !== sideAxis(wall.side)) return null;
    decrease = motion ? motion.inward : side !== wall.side;
    side = wall.side;
  } else if (verb === "shift" || motion) return null;
  const stated = [...axes][0] || axisOf(verb);
  if (side && stated && sideAxis(side) !== stated) return null;
  const axis = side ? sideAxis(side) : stated;
  const [amount] = amounts;
  // "change the width by about a metre": a "by" anywhere before the amount says how much, not to what
  const by = amount && all("by").some(s => s.end <= amount.start);
  if ((amount?.relative || by) && !wall && !actions.length) return null;
  if (!axis && !amount && !actions.length) return null;
  const room = target(refs, rooms);
  if (room?.roomKey == null) return room;
  if (pair) return { params: { ...room, ...pair } };
  if (!axis) return { ask: "local_resize_axis", options: ["local_resize_wider", "local_resize_longer"] };
  if (!amount) return { ask: "local_resize_amount" };
  const absolute = !wall && (amount.absolute || !actions.length);
  const field = absolute ? axis : axis === "width" ? "deltaWidth" : "deltaDepth";
  const value = cm(amount, absolute && amount.v <= 20 ? 100 : 1);
  return { params: { ...room, [field]: !absolute && decrease ? -value : value, ...(side && { side }) } };
}
