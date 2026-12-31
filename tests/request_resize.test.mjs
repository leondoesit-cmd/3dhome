import test from "node:test";
import assert from "node:assert/strict";
import { plannerCommand, prepareCommand, previewPrepared } from "../js/commands/index.js";
import { requestResize } from "../js/agent/request_resize.js";
import { createBrowserChat } from "../js/agent/browser_turn.js";
import { registerStrings, setLang, t } from "../js/i18n.js";
import { loadUnitSettings, saveUnitSettings } from "../js/unit_settings.js";
import strings from "../js/i18n/en_ui2.js";

const rooms = ["kitchen", "bedroom", "bathroom", "living", "corridor"].map(type => ({ key: type, type }));
const apartment = [
  {key:"k",name:"מטבח",type:"kitchen"},
  {key:"l",name:"סלון",type:"living"},
  {key:"b1",name:"Bedroom 1",type:"bedroom"},
  {key:"b2",name:"Bedroom 2",type:"bedroom"},
  {key:"w",name:"",type:"bathroom"},
  {key:"c",name:"",type:"corridor"},
];
const sentences = [
  ["make the kitchen 30 cm wider", { roomKey: "k", deltaWidth: 30 }],
  ["reduce the kitchen's width by 20 cm", { roomKey: "k", deltaWidth: -20 }],
  ["decrease the length of the living room by half a metre", { roomKey: "l", deltaDepth: -50 }],
  ["תגדיל את הרוחב של המטבח ב30 סמ", { roomKey: "k", deltaWidth: 30 }],
  ["תגדיל את רוחב המטבח בחצי מטר", { roomKey: "k", deltaWidth: 50 }],
  ["תגדיל את רוחב המטבח ב 30", { roomKey: "k", deltaWidth: 30 }],
  ["תרחיב את המטבח ב-30 סמ", { roomKey: "k", deltaWidth: 30 }],
  ["תרחיב את המטבח ב-30 סמ על חשבון הסלון", { roomKey: "k", deltaWidth: 30 }],
  ["make the kitchen 30 cm wider at the expense of the living room", { roomKey: "k", deltaWidth: 30 }],
  ["תגדיל את המטבח ב-30", { ask: "local_resize_axis" }],
  ["תעשה את המטבח צר יותר ב-20", { roomKey: "k", deltaWidth: -20 }],
  ["תקצר את המסדרון במטר", { roomKey: "c", deltaDepth: -100 }],
  ["the living room should be 4 metres wide", { roomKey: "l", width: 400 }],
  ["שהסלון יהיה 4 מטר רוחב", { roomKey: "l", width: 400 }],
  ["make the kitchen 3 by 4", { roomKey: "k", width: 300, depth: 400 }],
  ["תעשה את המטבח 3 על 4", { roomKey: "k", width: 300, depth: 400 }],
  ["widen the kitchen to 3.5 m", { roomKey: "k", width: 350 }],
  ["תרחיב את המטבח ל-3.5 מטר", { roomKey: "k", width: 350 }],
  ["move the kitchen's right wall 30 cm out", { roomKey: "k", deltaWidth: 30, side: "right" }],
  ["תזיז את הקיר הימני של המטבח 30 סמ החוצה", { roomKey: "k", deltaWidth: 30, side: "right" }],
  ["make the kitchen wider", { ask: "local_resize_amount" }],
  ["widen bedroom 2 by 40", { roomKey: "b2", deltaWidth: 40 }],
  ["widen the bedroom by 40", { ask: "local_resize_room" }],
  ["אני רוצה שהמטבח יהיה רחב יותר ב-30 סמ", { roomKey: "k", deltaWidth: 30 }],
  ["how wide is the kitchen?", null],
  ["מה הרוחב של המטבח?", null],
  ["move the desk in the living room 30 cm to the left", null],
  ["תזיז את השולחן בסלון 30 סמ שמאלה", null],
  ["put a 2 metre wide rug in the living room", null],
  ["שים שטיח ברוחב 2 מטר בסלון", null],
  ["lay 60 cm wide tiles in the kitchen", null],
  ["make the lamp in the living room smaller", null],
  ["make the kitchen ceiling 20 cm higher", null],
  ["widen the kitchen door to 90", null],
  ["make the kitchen cabinets deeper", null],
  ["make the sofa 30 cm wider", null],
  ["add a 3 by 4 kitchen", null],
  ["move the plant in the living room 50 cm right", null],
  ["make the kitchen wall 20 cm thick", null],
  ["make the TV stand in the living room 2 metres wide", null],
  ["move the kitchen to the living room", null],
  ["תחליף את הספה בסלון לספה ברוחב 2 מטר", null],
  ["make the living room rug longer", null],
  ["can you make the kitchen a bit bigger, say 40 cm wider?", { roomKey: "k", deltaWidth: 40 }],
  ["extend the kitchen by one metre to the right", { roomKey: "k", deltaWidth: 100, side: "right" }],
  ["I want the living room to be 5 m long", { roomKey: "l", depth: 500 }],
  ["please increase the kitchen width to 3 m", { roomKey: "k", width: 300 }],
  ["make the kitchen 25 centimetres narrower", { roomKey: "k", deltaWidth: -25 }],
  ["cut 15 cm off the corridor's length", { roomKey: "c", deltaDepth: -15 }],
  ["the bathroom is too narrow, widen it by 20 cm", { roomKey: "w", deltaWidth: 20 }],
  ["push the north wall of the living room outwards half a metre", { roomKey: "l", deltaDepth: 50, side: "top" }],
  ["make bedroom 1 longer by 35 cm", { roomKey: "b1", deltaDepth: 35 }],
  ["make the kitchen 300 x 420", { roomKey: "k", width: 300, depth: 420 }],
  ["resize the kitchen to 3.2 by 4.1 metres", { roomKey: "k", width: 320, depth: 410 }],
  ["make the kitchen 4 m wide and take it from the living room", { roomKey: "k", width: 400 }],
  ["אפשר להרחיב את המטבח ב-40 ס״מ?", { roomKey: "k", deltaWidth: 40 }],
  ["תגדיל את המטבח ברבע מטר לרוחב", { roomKey: "k", deltaWidth: 25 }],
  ["המסדרון צר מדי, תרחיב אותו ב-15 ס\"מ", { roomKey: "c", deltaWidth: 15 }],
  ["תקטין את הסלון ב-30 סמ באורך", { roomKey: "l", deltaDepth: -30 }],
  ["תעשה שהמטבח יהיה באורך 4.2 מטר", { roomKey: "k", depth: 420 }],
  ["תדחף את הקיר הצפוני של הסלון פנימה 20 סמ", { roomKey: "l", deltaDepth: -20, side: "top" }],
  ["תרחיב את המטבח שמאלה ב-30", { roomKey: "k", deltaWidth: 30, side: "left" }],
  ["הקטן את רוחב האמבטיה בעשרה סנטימטר", { roomKey: "w", deltaWidth: -10 }],
  ["תשנה את המטבח ל-3 על 3.5 מטר", { roomKey: "k", width: 300, depth: 350 }],
  ["תרחיב את המטבח לשלושה מטר", { roomKey: "k", width: 300 }],
  ["בוא נאריך את המטבח בחצי מטר", { roomKey: "k", deltaDepth: 50 }],
  ["make the kitchen bigger, Width", { ask: "local_resize_amount" }],
  ["תגדיל את המטבח, רוחב, 30", { roomKey: "k", deltaWidth: 30 }],
  ["shrink the bathroom, Length, 20 cm", { roomKey: "w", deltaDepth: -20 }],
  ["widen the bedroom by 40, Bedroom 2", { roomKey: "b2", deltaWidth: 40 }],
  ["what is the length of the living room?", null],
  ["move the armchair in the living room 1 m to the right", null],
  ["place a wide wardrobe in bedroom 1", null],
  ["is the corridor wide enough?", null],
  ["האם המסדרון רחב מספיק?", null],
  ["delete the wall between the kitchen and the living room", null],
  ["תזיז את הכיסא במטבח 20 סמ ימינה", null],
  ["set the living room temperature to 22", null],
  ["show me the kitchen", null],
  ["the living room window should be wider", null],
  ["תגדיל את החלון במטבח", null],
  ["change the kitchen to a bedroom", null],
  ["make the kitchen white", null],
  ["zoom in on the kitchen, bigger", null],
  ["תגדיל את הטקסט", null],
  ["make the wall between kitchen and living room longer", null],
  ["make the kitchen floor 2 cm higher", null],
  ["give the kitchen a longer worktop", null],
  ["תאריך את השיש במטבח ב-60", null],
];
for (const [sentence, expected] of sentences) {
  test(sentence, () => {
    const result = requestResize(sentence, apartment, null);
    assert.deepEqual(result?.params ?? (result?.ask ? { ask: result.ask } : result), expected);
  });
}

const cases = [
  ["make the kitchen 30 cm wider", "kitchen", { deltaWidth: 30 }],
  ["widen the bedroom by half a metre", "bedroom", { deltaWidth: 50 }],
  ["the living room should be 4 metres wide", "living", { width: 400 }],
  ["make the kitchen 3 by 4", "kitchen", { width: 300, depth: 400 }],
  ["move the kitchen's right wall 30 cm out", "kitchen", { side: "right", deltaWidth: 30 }],
  ["make this room longer by 30", "corridor", { deltaDepth: 30 }],
  ["make this room longer by 30.5", "corridor", { deltaDepth: 30.5 }],
  ["תרחיב את המטבח ב-30 סמ", "kitchen", { deltaWidth: 30 }],
  ["תרחיב את חדר השינה בחצי מטר", "bedroom", { deltaWidth: 50 }],
  ["תקטין את רוחב האמבטיה ב-20", "bathroom", { deltaWidth: -20 }],
  ["שהסלון יהיה 4 מטר רוחב", "living", { width: 400 }],
  ["תאריך את המסדרון במטר", "corridor", { deltaDepth: 100 }],
  ["תזיז את הקיר הימני של המטבח 30 סמ החוצה", "kitchen", { deltaWidth: 30, side: "right" }],
  ["move the kitchen's north wall 10 cm in", "kitchen", { deltaDepth: -10, side: "top" }],
  ["move the kitchen's west wall 20 cm out", "kitchen", { deltaWidth: 20, side: "left" }],
  ["move the kitchen's south wall 20 cm out", "kitchen", { deltaDepth: 20, side: "bottom" }],
  ["move the kitchen's east wall 20 cm out", "kitchen", { deltaWidth: 20, side: "right" }],
];
test("room resize requests use clear cm and the plan's axes", () => {
  for (const [text, roomKey, params] of cases)
    assert.deepEqual(requestResize(text, rooms, "corridor")?.params, { roomKey, ...params }, text);
});

test("other targets and new rooms go to the normal model", () => {
  for (const text of ["make the sofa 30 cm wider", "widen the kitchen door to 90", "make the kitchen cabinets deeper",
    "make the kitchen wall thicker", "add a 3 by 4 kitchen", "תרחיב את הספה ב-30 סמ", "תרחיב את דלת המטבח",
    "תגדיל את ארונות המטבח", "תוסיף מטבח 3 על 4", "שנה את עובי הקיר במטבח"])
    assert.equal(requestResize(text, rooms, "kitchen"), null, text);
});

test("a kept offset names both walls, uses plan precision and offers the dimension in both languages", async () => {
  const previous = loadUnitSettings();
  const roomKey = "1,2,3,4";
  const state = {
    nodes: [[0,0],[300,0],[300,250],[0,250]].map(([x,z]) => ({x,z})),
    walls: [0,1,2,3].map(a => ({ id:a+1, a, b:(a+1)%4, thickness:10, height:260 })),
    items: [], openings: [], roomMeta: { [roomKey]: {name:"Kitchen"} },
    wallCons: [{id:21, type:"offset", wall:2, ref:4, value:299.993}],
  };
  const before = structuredClone(state);
  const failure = prepareCommand(plannerCommand("room.resize"), {roomKey, deltaWidth:30}, {state});
  assert.equal(failure.reason, "RESIZE_HELD");
  assert.deepEqual(state, before);
  const originalDocument = globalThis.document;
  globalThis.document = { documentElement:{}, querySelectorAll: () => [] };
  try {
    for (const [lang, unit, expected] of [
      ["en", "cm", /300 cm between W2 \/ W4 is kept. Release it and ask again/],
      ["he", "cm", /בין W2 \/ W4 מקובע ל־300 ס״מ.*לשחרר.*לבקש שוב/],
      ["en", "mm", /3000 mm between W2 \/ W4/],
    ]) {
      await setLang(lang);
      saveUnitSettings({overrides:{plan:{unit, digits:unit === "cm" ? 1 : 0}}});
      const chat = createBrowserChat({scene:state, rooms:[{key:roomKey, name:"Kitchen", type:"kitchen"}]});
      await chat({}, [{role:"user", content:"make the kitchen 30 cm wider"}]);
      const {message} = await chat({}, [{role:"tool", content:JSON.stringify(failure)}]);
      assert.match(JSON.parse(message.content).message, expected);
      assert.equal(message.resizeBlocker.id, 21);
    }
  } finally {
    await setLang("en");
    saveUnitSettings(previous);
    if (originalDocument) globalThis.document = originalDocument;
    else delete globalThis.document;
  }
});

test("chat asks for the room, direction and amount before offering a preview without loading the model", async context => {
  context.mock.method(globalThis, "fetch", () => assert.fail("model loaded"));
  registerStrings(strings);
  const state = {
    nodes: [[0,0],[400,0],[400,300],[0,300]].map(([x,z]) => ({ x,z })),
    walls: [0,1,2,3].map(a => ({ id:a+1, a, b:(a+1)%4, thickness:10, height:260 })),
    items: [], openings: [], roomMeta: { "1,2,3,4": { name: "Bedroom 2" } },
  };
  const env = { scene: state, rooms: [
    { key:"a", name:"Bedroom 1", type:"bedroom" }, { key:"1,2,3,4", name:"Bedroom 2", type:"bedroom" },
  ], onProgress: () => assert.fail("model loaded") };
  const messages = [];
  async function send(content) {
    messages.push({ role:"user", content });
    const chat = createBrowserChat(env);
    const { message } = await chat({}, messages);
    if (message.tool_calls) return { chat, call: message.tool_calls[0].function };
    const data = JSON.parse(message.content);
    messages.push({ role:"assistant", content:data.question });
    return data;
  }
  assert.deepEqual((await send("make the bedroom bigger")).options, ["Bedroom 1", "Bedroom 2"]);
  assert.equal((await send("Bedroom 2")).question, t("agent_local_resize_axis"));
  assert.equal((await send("Longer")).question, t("agent_local_resize_amount"));
  const { chat, call } = await send("30 cm");
  assert.equal(call.name, "preview_model_command");
  const { commandId, params } = call.arguments;
  assert.equal(commandId, "room.resize");
  assert.deepEqual(params, { roomKey:"1,2,3,4", deltaDepth:30 });
  const prepared = prepareCommand(plannerCommand(commandId), params, { state });
  assert.equal(previewPrepared(prepared, { state }).preview.room.to.depth, 320);
  state.roomMeta[params.roomKey].locked = true;
  const failure = prepareCommand(plannerCommand(commandId), params, { state });
  const reply = await chat({}, [{ role:"tool", content:JSON.stringify(failure) }]);
  assert.match(JSON.parse(reply.message.content).message, /Bedroom 2.*locked/);
});

test("Hebrew words find rooms that have only an English name, and a room's number is no size", () => {
  const rooms = [{ key: "1,2", name: "Bedroom 1", type: null }, { key: "3,4", name: "Bedroom 2", type: null },
    { key: "5,6", name: "Bathroom", type: null }, { key: "7,8", name: "WC", type: "wc" }];
  const ask = text => requestResize(text, rooms, null);
  assert.deepEqual(ask("תרחיב את חדר שינה 1 ב-30 סמ"), { params: { roomKey: "1,2", deltaWidth: 30 } });
  assert.deepEqual(ask("תרחיב את חדר שינה 2 ב-30 סמ"), { params: { roomKey: "3,4", deltaWidth: 30 } });
  assert.deepEqual(ask("תרחיב את חדר הרחצה, 30 סמ לאורך"), { params: { roomKey: "5,6", deltaDepth: 30 } });
  assert.deepEqual(ask("תרחיב את חדר שינה ב-30 סמ").options, ["Bedroom 1", "Bedroom 2"]);
});

test("a side after 'to the' says where the wall goes", () => {
  const rooms = [{ key: "1,2", name: "Kitchen", type: "kitchen" }];
  const ask = text => requestResize(text, rooms, null)?.params;
  const right = delta => ({ roomKey: "1,2", deltaWidth: delta, side: "right" });
  assert.deepEqual(ask("Move the right wall in the kitchen 20 cm to the right"), right(20));
  assert.deepEqual(ask("Move the right wall of the kitchen 20 cm to the left"), right(-20));
  assert.deepEqual(ask("move the right wall of the kitchen 20 cm in"), right(-20));
  assert.deepEqual(ask("תזיז את הקיר הימני במטבח 20 סמ ימינה"), right(20));
  assert.deepEqual(ask("תזיז את הקיר הימני במטבח 20 סמ שמאלה"), right(-20));
});

test("questions, things inside a room and a room that is not there resize nothing", () => {
  const rooms = [{ key: "1,2", name: "Kitchen", type: "kitchen" }, { key: "3,4", name: "Bedroom 1", type: null }, { key: "5,6", name: "Bathroom", type: "bathroom" }];
  const ask = text => requestResize(text, rooms, null);
  for (const text of ["Is the kitchen wider than 3 m?", "האם המטבח רחב יותר מ-3 מטר?", "Make the bathroom vanity 20 cm wider", "תרחיב את האי במטבח ב-30 סמ",
    "make the niche in the bathroom 10 cm wider"]) assert.equal(ask(text), null, text);
  for (const text of ["make bedroom 2 wider by 30 cm", "תרחיב את חדר שינה 2 ב-30 סמ"]) assert.deepEqual(ask(text), { say: "local_no_such_room" }, text);
  assert.deepEqual(ask("make the bedroom 4 m wide").params, { roomKey: "3,4", width: 400 });
  assert.deepEqual(ask("האם אפשר להרחיב את המטבח ב-30 סמ?").params, { roomKey: "1,2", deltaWidth: 30 });
});
