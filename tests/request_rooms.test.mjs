import test from "node:test";
import assert from "node:assert/strict";
import { namedRooms, pieceSaid, saysWall, selectionFor, shortcutOf } from "../js/agent/request_rooms.js";

const flat = [{ key: "l", name: "Living Room", type: "living" }, { key: "k", name: "Kitchen", type: "kitchen" }, { key: "m", name: "Master Bedroom", type: "masterBedroom" },
  { key: "b", name: "Bedroom", type: "bedroom" }, { key: "b2", name: "Bedroom 2", type: "kidsRoom" }, { key: "w", name: "Bathroom", type: "bathroom" }, { key: "x", name: "חדר עבודה", type: null }];
for (const [text, want, rooms = flat] of [
  ["put a double bed in the bedroom", [["b"]]], ["add a nightstand in bedroom 2", [["b2"]]], ["bed in the master bedroom", [["m"]]],
  ["תוסיף שולחן במטבח", [["k"]]], ["אני צריך מיטה זוגית בחדר השינה", [["b"]]], ["כיסא בחדר העבודה", [["x"]]], ["תוסיף דלת בין המטבח לסלון", [["k"], ["l"]]],
  ["תוסיף אמבטיה", []], ["שים מראה באמבטיה", [["w"]]], ["a row of kitchen cabinets", []], ["chair on the balcony", [[]]], ["add an armchair", []],
  ["bed in the bedroom", [["1", "2"]], [{ key: "1", name: "", type: "bedroom" }, { key: "2", name: "", type: "bedroom" }]],
  ["bed in the bedroom", [], [{ key: "1", name: "", type: null }]],
]) test("rooms named in: " + text + " (" + rooms.length + ")", () => assert.deepEqual(namedRooms(text, rooms), want));
test("undo, redo and greetings need no model; longer requests are left to it", () => {
  assert.deepEqual(["undo that", "בטל", "תבטל את הפעולה האחרונה", "redo", "thanks", "מה קורה", "undo the wall between rooms", "בטל את הקיר", "hide the rug"].map(shortcutOf),
    ["undo", "undo", "undo", "redo", "hello", "hello", null, null, null]);
});
test("a wall is told from a mere direction", () => { assert.equal(saysWall("תזיז את הספה שמאלה"), false); assert.equal(saysWall("הספה לקיר השמאלי"), true); });
test("delete acts on the piece that was named, never on whatever happens to be selected", () => {
  assert.deepEqual(selectionFor("selection", 7, "item", "delete the rug"), { piece: 7 });
  assert.deepEqual(selectionFor("selection", "?", "item", "delete the chair"), { say: "local_which_piece" });
  assert.deepEqual(selectionFor("selection", null, "item", "knock down the wall"), { say: "local_select_first" });
  assert.deepEqual(selectionFor("selection", null, "wall", "knock down the wall"), {});
  assert.deepEqual(selectionFor("selected wall", 7, "item", "flip it"), { say: "local_select_first" });
  assert.deepEqual(selectionFor(undefined, null, null, "save"), {});
});
test("a piece the model did not point at is found by its name in the request", () => {
  const pieces = [{ id: 1, name: "Rug / שטיח" }, { id: 2, name: "Chair / כיסא" }, { id: 3, name: "Chair / כיסא" }, { id: 4, name: "Office chair / כיסא משרדי" }];
  assert.deepEqual([["delete the rug"], ["תמחק את השטיח"], ["תמחק את הכיסא"], ["delete the office chair"], ["למחוק את הכיסא המשרדי"], ["delete the chair", 3], ["delete it", 2], ["delete it"], ["delete the lamp", 2]]
    .map(([text, selected]) => pieceSaid(text, pieces, selected)), [1, 1, "?", 4, 4, 3, 2, null, null]);
});
