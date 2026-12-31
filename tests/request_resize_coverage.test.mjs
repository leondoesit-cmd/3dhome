import test from "node:test";
import assert from "node:assert/strict";
import { requestResize } from "../js/agent/request_resize.js";
import { requestText } from "../js/agent/browser_turn.js";
import { namedRooms } from "../js/agent/request_rooms.js";

const plan = [
  { key: "k", name: "מטבח", type: "kitchen" },
  { key: "l", name: "סלון", type: "living" },
  { key: "w", name: "Bathroom", type: "bathroom" },
  { key: "p", name: "Pantry" },
  { key: "a", name: "Blue Studio" },
  { key: "z", name: "חדר מוזיקה" },
  { key: "b1", name: "Bedroom 1", type: "bedroom" },
  { key: "b2", name: "Bedroom 2", type: "bedroom" },
];
const single = plan.slice(0, -1);
const axis = { ask: "local_resize_axis", options: ["local_resize_wider", "local_resize_longer"] };
const amount = { ask: "local_resize_amount" };
const bedroom = { ask: "local_resize_room", options: ["Bedroom 1", "Bedroom 2"] };
const missing = { say: "local_no_such_room" };
const width = (roomKey, deltaWidth, side) => ({ params: { roomKey, deltaWidth, ...(side && { side }) } });
const depth = (roomKey, deltaDepth, side) => ({ params: { roomKey, deltaDepth, ...(side && { side }) } });
const set = (roomKey, dimensions) => ({ params: { roomKey, ...dimensions } });

function check(group, cases) {
  for (const [text, expected, rooms = plan, selected = null] of cases)
    test(group + " / " + text, () => assert.deepEqual(requestResize(text, rooms, selected), expected));
}

function neighbours(text, expected, negatives, rooms = plan) {
  check("coverage", [[text, expected, rooms], ...negatives.map(s => [s, null, rooms])]);
}

neighbours("Change the kitchen width by 25 cm", null, [
  "Change the kitchen width by about 25 cm",
  "Resize the kitchen by a quarter of a metre",
  "Set the kitchen length by 10",
]);
neighbours('שנה את רוחב המטבח ב-25 ס"מ', null, [
  "שנה את רוחב המטבח ב25",
  "תשנה את אורך הסלון ברבע מטר",
  "שנה את עומק המטבח בחצי מטר",
]);
neighbours("change the kitchen width to 25", set("k", { width: 25 }), [
  "change the kitchen width to 25 cm and paint it",
  "change the kitchen door width to 25",
  "change the kitchen width to 25 or 30",
]);
neighbours("תעשה את המטבח רחב יותר ב-30", width("k", 30), [
  "תעשה את המטבח רחב יותר ב-30 וגם ארוך יותר",
  "תעשה את חלון המטבח רחב יותר ב-30",
  "תעשה את המטבח רחב יותר ב-30 מהסלון",
]);
for (const sign of ["-", "−", "minus "]) {
  neighbours(`Widen the kitchen by ${sign}25 cm`, null, [
    `Shorten the pantry by ${sign}10 cm`,
    `Set the kitchen width to ${sign}3 m`,
    `Make the kitchen ${sign}0.5 m wider`,
  ]);
}
neighbours("תרחיב את המטבח במינוס 25 סמ", null, [
  "תרחיב את המטבח ב-מינוס 25 סמ",
  "תרחיב את המטבח ב-−25 סמ",
  "תקטין את רוחב המטבח ב--25 סמ",
]);
neighbours("Make the kitchen 4 m by 3 m wider", null, [
  "Make the kitchen wider by 4 m x 3 m",
  "Make the kitchen 4 by 3 metres shorter",
  "Enlarge the kitchen to 4 m by 3 m",
]);
neighbours("תקטין את המטבח ב-2 על 3 מטר", null, [
  "תגדיל את המטבח ל-2 על 3 מטר",
  "תעשה את המטבח 2 על 3 מטר רחב יותר",
  "תקטין את המטבח 2 על 3 מטר",
]);
neighbours("Make the kitchen 4 m by 3 m", set("k", { width: 400, depth: 300 }), [
  "Make the kitchen 4 m by 3 m smaller",
  "Make the kitchen 4 m by 3 m by 2 m",
  "Make the kitchen 4 m by 3 m and add a door",
]);
neighbours("תוסיף לרוחב המטבח רבע מטר", width("k", 25), [
  "תוסיף למטבח רבע מטר",
  "תוסיף לרוחב החלון במטבח רבע מטר",
  "תוסיף לרוחב המטבח רבע מטר ותצבע אותו",
]);
neighbours("add 25 cm to the kitchen's width", width("k", 25), [
  "add 25 cm to the kitchen",
  "add 25 cm to the kitchen's counter width",
  "add 25 cm to the kitchen's width and length",
]);
neighbours("add 30 cm to the length of bedroom 2", depth("b2", 30), [
  "add 30 cm to the length of bedroom 2's bed",
  "add 30 cm to the length of bedroom 2 and bedroom 1",
  "add 30 cm to the length of bedroom 2 per wall",
]);
neighbours("take 10 cm off the kitchen width", width("k", -10), [
  "take 10 cm off the kitchen",
  "take 10 cm off the kitchen door width",
  "take 10 cm off the kitchen width and paint it",
]);
neighbours("תוריד 10 סמ מרוחב המטבח", width("k", -10), [
  "תוריד 10 סמ מהמטבח",
  "תוריד 10 סמ מרוחב דלת המטבח",
  "תוריד 10 סמ מרוחב המטבח והסלון",
]);
neighbours("add a 90 cm door to the kitchen", null, [
  "add a 90 cm wide door to the kitchen",
  "add a 90 cm window to the kitchen",
  "add a 90 cm width to the kitchen island",
]);
check("resize variants", [
  ["add 10 cm to the width of the kitchen", width("k", 10)],
  ["take 15 cm off the length of bedroom 2", depth("b2", -15)],
  ["תוסיף 10 סמ לאורך המטבח", depth("k", 10)],
  ["תוריד מרוחב המטבח חצי מטר", width("k", -50)],
  ["make the living room 40 cm wider so a piano fits", width("l", 40)],
  ["change the kitchen width by 25 cm to the left", null],
  ["change the kitchen width by 25 cm wider", width("k", 25)],
  ["change the kitchen width to 25 cm", set("k", { width: 25 })],
]);

neighbours("I'd like the kitchen to be 30 cm wider", width("k", 30), [
  "I'd like the kitchen island to be 30 cm wider",
  "I'd like the kitchen to be 30 cm wider than the pantry",
  "I'd like the kitchen to be 30 cm wider and brighter",
]);
neighbours("I would like the bathroom 20 cm longer", depth("w", 20), [
  "I would like the bathroom vanity 20 cm longer",
  "I would like the bathroom 20 cm longer and wider",
  "I would like the bathroom 20 cm longer without moving its wall",
]);
neighbours("shrink the bathroom by 15 cm in width", width("w", -15), [
  "shrink the bathroom by 15 cm in height",
  "shrink the bathroom by 15 cm in width and length",
  "shrink the bathroom door by 15 cm in width",
]);
neighbours("extend the kitchen by 40 cm in length", depth("k", 40), [
  "extend the kitchen by 40 cm in length to the left",
  "extend the kitchen counter by 40 cm in length",
  "extend the kitchen by 40 cm in length and paint it",
]);

const safe = { key: "s", name: "Safe room (protected space)", type: "safeRoom" };
for (const name of ["safe room", "mamad", "protected room"]) {
  const request = `Make the ${name} 20cm wider`;
  neighbours(request, width("s", 20), [
    `Make the ${name} door 20cm wider`,
    `Make the ${name} 20cm wider and taller`,
    `Make the ${name} 20cm wider than the kitchen`,
  ], [safe]);
  check("untyped", [[request, width("s", 20), [{ key: "s", name: safe.name }]]]);
}
for (const name of ['הממ"ד', "ממד", "ממ״ד", "המרחב המוגן"]) {
  const request = `תרחיב את ${name} ב-20 ס"מ`;
  neighbours(request, width("s", 20), [
    `תרחיב את הדלת של ${name} ב-20 ס"מ`,
    `אל תרחיב את ${name} ב-20 ס"מ`,
    `תרחיב את ${name} ב-20 ס"מ ותצבע אותו`,
  ], [safe]);
  for (const quote of ["", '"', "״", "'", "׳", "‘", "’", "“", "”"]) {
    const room = { key: "s", name: `ממ${quote}ד` };
    check("plan " + room.name, [[request, width("s", 20), [room]]]);
  }
}
test("safe room aliases are opt-in for namedRooms", () => {
  assert.deepEqual(namedRooms("mamad", [safe]), []);
  assert.deepEqual(namedRooms("mamad", [safe], { matchKinds: true }), [["s"]]);
});

neighbours("Set the kitchen 3.5 m long and 4 m wide", set("k", { depth: 350, width: 400 }), [
  "Set the kitchen 3.5 m long and 4 m deep",
  "Set the kitchen 3.5 m long and 4 m wider",
  "Set the kitchen 3.5 m long and 4 m wide and paint it",
]);
neighbours("Can you make the kitchen a little wider?", amount, [
  "Can you make the kitchen a little brighter?",
  "Can you make the kitchen a little wider and longer?",
  "Can you make the kitchen island a little wider?",
]);
neighbours("תרחיב קצת את המטבח", amount, [
  "תרחיב קצת את המטבח ואת הסלון",
  "תרחיב קצת את המטבח ותצבע אותו",
  "תרחיב קצת את חלון המטבח",
]);
neighbours("Widen the kitchen by 1/3 of a metre", width("k", 33.33), [
  "Widen the kitchen by 1/3 of a square metre",
  "Widen the kitchen by 1/3 of a metre and shorten it",
  "Widen the kitchen by 1/3 of a metre per wall",
]);
neighbours("Make the kitchen wider to fit a table and chairs", amount, [
  "Make the kitchen wider to fit a table and paint it",
  "Make the kitchen wider to fit a table and move the chairs",
  "Make the kitchen wider to fit a table and chairs and add a window",
]);
neighbours("תרחיב את המטבח כדי שיהיה מקום לשולחן וכיסאות", amount, [
  "תרחיב את המטבח כדי שיהיה מקום לשולחן ותצבע את הקיר",
  "תרחיב את המטבח כדי שיהיה מקום לשולחן ותזיז את הכיסאות",
  "תרחיב את המטבח כדי שיהיה מקום לשולחן וכיסאות ותוסיף חלון",
]);
check("variants", [
  ["I’d like the pantry a little longer", amount],
  ["Set the bathroom 250 cm wide and 3 m long", set("w", { width: 250, depth: 300 })],
  ["Shorten the pantry by 1/3 of a foot", depth("p", -10.16)],
  ["Widen the pantry to fit a fridge and a cabinet", amount],
  ["תרחיב את הסלון בשביל ספה וכורסה", amount],
  [joined("Make the kitchen wider to fit a table and chairs", "20 cm"), width("k", 20)],
]);

check("stage69", [
  ["Make the pantry 20 cm wider", width("p", 20)],
  ["Increase the width in the living room by 40 cm", width("l", 40)],
  ["Please make the bathroom 10 cm wider to fit a radiator", width("w", 10)],
  ['תגדיל את הרוחב בסלון ב-20 ס"מ', width("l", 20)],
  ['תרחיב את המטבח ב-40 ס"מ כדי שיהיה מקום למדיח', width("k", 40)],
  ["Don't widen the kitchen by 30 cm", null],
  ['אל תרחיב את המטבח ב-20 ס"מ', null],
  ["Was the bedroom 20 cm wider before?", null],
  ["Can you tell me if the bathroom is 30 cm longer than the kitchen?", null],
  ['אפשר לדעת אם הסלון היה רחב יותר ב-20 ס"מ?', null],
  ["Make the kitchen archway 15 cm wider", null],
  ['תרחיב את המעבר למטבח ב-10 ס"מ', null],
  ["Widen Bedroom 2 by 30 cm", missing, single],
]);

check("hard1", [
  ["make the kitchen island 30 cm wider", null],
  ["תרחיב את האי במטבח ב-30", null],
  ["is the kitchen wider than 3 m?", null],
  ["האם המטבח רחב מ-3 מטר?", null],
  ["האם אפשר להרחיב את המטבח ב-30?", width("k", 30)],
  ["make the bathroom niche 10 cm wider", null],
  ["make the kitchen wider into the patio", null],
  // The donor does not specify an axis.
  ["תגדיל את המטבח ב-20 ותיקח מהסלון", axis],
  ["move the kitchen's right wall 20 cm left", width("k", -20, "right")],
  ["תזיז את הקיר הימני במטבח 20 שמאלה", width("k", -20, "right")],
  ["move the right wall of the kitchen 20 cm up", null],
  ["make the kitchen 3.5 m", axis],
  ["שהסלון יהיה רחב יותר", amount],
  ["widen the bedroom by 40", bedroom],
  ["תרחיב את חדר שינה 2 ב-25 לרוחב", width("b2", 25)],
  ["make bedroom 3 wider by 20", missing],
  ["the bathroom is too narrow, widen it 15 cm", width("w", 15)],
  ["make the kitchen 20 cm wider and brighter", null],
  ["תאריך את דלפק המטבח בחצי מטר", null],
  ["תשנה את המטבח ל-3 על 4.5 מטר", set("k", { width: 300, depth: 450 })],
]);

check("fresh", [
  ["  Could  you  widen  the  kitchen by 30cm? ", width("k", 30)],
  ["Please shorten the living room by a quarter of a metre.", depth("l", -25)],
  ["I need to lengthen the bathroom by three quarters of a meter", depth("w", 75)],
  ["I would like to set the kitchen width to four and a half metres", set("k", { width: 450 })],
  ["change bedroom 4 m wide", set("b1", { width: 400 }), single],
  ["make room 3 by 4 m", set("k", { width: 300, depth: 400 }), plan, "k"],
  ["resize bedroom 3 x 4", set("b1", { width: 300, depth: 400 }), single],
  ["resize the kitchen to 3,25×4m", set("k", { width: 325, depth: 400 })],
  ["Widen bedroom 12 by 30cm", missing],
  ["widen bedroom 2", amount],
  ["make bedroom 2 m wide", set("b1", { width: 200 }), single],
  ["Make the Blue Studio 400mm longer", depth("a", 40)],
  ["widen the חדר מוזיקה by 10 cm", width("z", 10)],
  ["תרחיב את Blue Studio ב־25ס״מ", width("a", 25)],
  ["תגדיל את הרוחב בחדר המוזיקה ב־ 20", width("z", 20)],
  ["את המטבח תרחיב ב30סמ", width("k", 30)],
  ["תקטין ברבע מטר את אורך הסלון", depth("l", -25)],
  ["בבקשה תאריך את המטבח במטר וחצי", depth("k", 150)],
  ["האם תוכל להרחיב את המטבח בעשרים וחמישה סנטימטרים?", width("k", 25)],
  ["האם ניתן להקטין את רוחב הסלון בחצי מטר?", width("l", -50)],
  ["אני צריך להרחיב את חדר השינה 1 בשלושים", width("b1", 30)],
  ["תקצר את חדר שינה 8 ב-15", missing],
  ["קבע את רוחב המטבח ל־ 3.75 מטרים", set("k", { width: 375 })],
  ["האמבטיה קטנה מדי. תאריך אותה ב-20", depth("w", 20)],
  ["push the west wall in the bathroom 10cm east", width("w", -10, "left")],
  ["pull the living room’s bottom wall 10 cm down", depth("l", 10, "bottom")],
  ["תזיז את הקיר הדרומי בסלון צפונה 25 סמ", depth("l", -25, "bottom")],
  ["widen the kitchen by 25 and take it from bedroom 2", width("k", 25)],
  ["תרחיב את המטבח ב-25 ותיקח מהסלון", width("k", 25)],
  ["Make the kitchen wider for a wheelchair", amount],
  ["shorten the kitchen by 30 cm so that the hallway fits", depth("k", -30)],
  ["תרחיב את הסלון ב-30 בשביל הפסנתר", width("l", 30)],
  ["תרחיב את המטבח ב-10 להכניס את המקרר", width("k", 10)],
  ["widen the balcony by 30", missing],
  ["increase the depth in the kitchen by 25 cm", depth("k", 25)],
  ["widen in the kitchen by 25 cm", null],
  ["תרחיב במטבח ב-30", null],
  ["make the skylight in the bathroom wider by 20", null],
  ["make the recess beside the kitchen 20 cm wider", null],
  ["widen the living room lintel by 20", null],
  ["make the kitchenette wider", null],
  ["make the kitchen 30 cm wider at the expense of the living room rug", null],
  ["widen the kitchen and take it from the bathroom sink", null],
  ["תגדיל את רוחב הגומחה שבסלון ב-30", null],
  ["תרחיב את הנישה ליד המטבח ב-30", null],
  ["תרחיב את המטבח ב-20 על חשבון הסלון והמרפסת", null],
  ["תרחיב את המטבח ב-20 ותיקח מהסלון כיסא", null],
  ["paint the kitchen a wider stripe", null],
  ["tile the bathroom 3 by 4 m", null],
  ["move the sofa to the right wall in the kitchen 30 cm out", null],
  ["תצבע את הקיר הימני במטבח", null],
  ["תרצף את הסלון באריחים ברוחב 30", null],
  ["תזיז את הספה במטבח 20 ימינה", null],
  ["Never widen the kitchen by 30", null],
  ["Do not make the bathroom longer", null],
  ["Widen the kitchen without moving the wall", null],
  ["I want to know whether the kitchen needs to be wider", null],
  ["Can you tell me how to widen the kitchen?", null],
  ["לא להרחיב את הסלון ב-30", null],
  ["בלי להגדיל את רוחב המטבח", null],
  ["אין להאריך את המטבח", null],
  ["אפשר לדעת איך להרחיב את המטבח?", null],
  ["make the kitchen for a 30 cm wider table", null],
  ["תעשה את המטבח בשביל ארון רחב יותר", null],
  ["Widen the kitchen by 10. Paint the bathroom.", null],
  ["Widen the kitchen 10 cm to fit a desk. Move the sofa.", null],
  ["תרחיב את המטבח כדי שיהיה מקום למדיח. תצבע את הקיר.", null],
  ["Widen the kitchen. Shorten the kitchen by 20.", null],
  ["תקטין את הסלון ב-10. אל תרחיב אותו.", null],
  ["Move the kitchen wall 20 cm to the right", null],
  ["Move the kitchen's east wall 20 cm north", null],
  ["Make it 30 cm wider", null, plan, "k"],
]);

function joined(...answers) {
  const question = { role: "assistant", content: "?" };
  return requestText(answers.flatMap(content => [question, { role: "user", content }]), new Set(["?"]));
}

check("follow-up", [
  [joined("widen the kitchen", "30 cm"), width("k", 30)],
  [joined("expand the kitchen by 30 cm", "to the right"), width("k", 30, "right")],
  [joined("תגדיל את חדר השינה", "Bedroom 1", "אורך", "20 סמ"), depth("b1", 20)],
  [joined("widen the kitchen", "don't, 30 cm"), null],
  [joined("תאריך את הסלון", "לא, 20 סמ"), null],
  [joined("make the bedroom bigger", "paint Bedroom 2"), null],
  [joined("widen the kitchen", "move the sofa 20 cm"), null],
  [joined("widen the kitchen", "the bathroom"), null],
  [joined("Widen the kitchen to fit a desk", "30 cm"), width("k", 30)],
  [joined("Widen the kitchen to fit a desk", "paint it 30 cm"), null],
  [joined("Widen the kitchen", "for a desk"), null],
]);

const twins = ["1,2,3,4", "5,6,7,8"].map(key => ({ key, name: "Den" }));
check("boundaries", [
  [joined("widen the den by 20", "Den (5,6,7,8)"), width("5,6,7,8", 20), twins],
  ["widen bedroom 2 by 5", missing, single],
  ["widen bedroom 2 by 1 metre", missing, single],
  ["make bedroom 2 by 3 metres", set("b1", { width: 200, depth: 300 }), single],
  ["set the kitchen to 300 cm by 4 m", set("k", { width: 300, depth: 400 })],
  ["resize the kitchen 300 by 420", set("k", { width: 300, depth: 420 })],
  ["make the kitchen 30 wider", width("k", 30)],
  ["move the east wall of the kitchen 5 left", width("k", -5, "right")],
  ["move the right wall of the living room 5 left", width("l", -5, "right")],
  ["move the right wall of the living room 20 in", width("l", -20, "right")],
  ["תזיז את הקיר הצפוני של חדר השינה 1 ב-20 פנימה", depth("b1", -20, "top")],
  ["increase the living room 30 wider", width("l", 30)],
  ["widen room 3 by 4 m", null, plan, "k"],
  ["widen kitchen 2 by 30 cm", missing],
  ["make the kitchen .5m wider", width("k", 50)],
  ["shorten the kitchen by 1/4 metre", depth("k", -25)],
  ["תרחיב את הסלון ב-1/2 מטר", width("l", 50)],
  ["make the kitchen for a desk, 30 cm wider", null],
  ["make the kitchen wider to fit a desk. Don't do it", null],
  ["widen the kitchen by 30 cm to fit a table and paint it", null],
  ["widen the left bedroom by 30 cm", null],
  ["make the bedroom set 30 cm wider", null],
  ["make the kitchen wider at the expense of the living room width", null],
  ["increase the width in my kitchen by 20cm", width("k", 20)],
  ["תרחיב באמבטיה ב-25", null],
  ["תגדיל את הרוחב באמבטיה ב-25", width("w", 25)],
  ["תרחיב את המטבח ב-20 כדי שיהיה מקום ותצבע את הסלון", null],
  ["make the kitchen wider by 20cm and longer by 30", null],
  ["shorten the kitchen to about 3 metres", set("k", { depth: 300 })],
  ["the kitchen is too narrow. Widen it by 10 cm", width("k", 10)],
  ["widen the kitchen 30 cm to the north", null],
  ["the kitchen is too narrow", null],
]);

test("a neutral verb with a distant 'by' is no final size", () => {
  const rooms = [{ key: "1,2", name: "Kitchen", type: "kitchen" }];
  const ask = text => requestResize(text, rooms, null);
  for (const text of ["Change the kitchen width by about a metre", "Change the kitchen depth by a little, say 12 cm", "resize the kitchen width by about 30 cm",
    "תשנה את רוחב המטבח בערך ב-30 סמ", "תשנה את רוחב המטבח בכ-30 סמ"]) assert.equal(ask(text), null, text);
  assert.deepEqual(ask("Change the kitchen width to about 3 m").params, { roomKey: "1,2", width: 300 });
  assert.deepEqual(ask("Widen the kitchen by about 30 cm").params, { roomKey: "1,2", deltaWidth: 30 });
});
