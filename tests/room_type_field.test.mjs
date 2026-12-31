import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ROOM_PRESETS, roomPreset } from "../js/room_presets.js";
import { roomTypeOf, typeForName } from "../js/room_types.js";
import en from "../js/i18n/en.js";
import he from "../js/i18n/he.js";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = await readFile(new URL("../js/ui/room_type_field.js", import.meta.url), "utf8");
const detailsForType = new Function("typeForName", "roomPreset", "t",
  source.match(/const UNNAMED = .*;/)[0] + sourceFunctionText(source, "detailsForType").replace("export ", "") + ";return detailsForType;")(typeForName, roomPreset, k => k);

test("choosing what a room is names an unnamed room and keeps a name the person gave", () => {
  assert.deepEqual(detailsForType("k", {}, "safeRoom"), { roomKey: "k", roomType: "safeRoom", name: "rp_safeRoom" });
  assert.deepEqual(detailsForType("k", { name: "Dana's room" }, "kidsRoom"), { roomKey: "k", roomType: "kidsRoom" });
});
test("a name taken from another type, in either language, follows the new type", () => {
  for (const name of ["Bedroom", he.rp_bedroom, "Room 3", "חדר"]) assert.equal(detailsForType("k", { name }, "office").name, "rp_office");
});
test("a room called what the app calls a type is that type, unless a type was chosen", () => {
  for (const { id, i18n } of ROOM_PRESETS) for (const table of [en, he]) assert.equal(roomTypeOf({ name: table[i18n] }), id, table[i18n]);
  assert.equal(roomTypeOf({ name: "WC", roomType: "storage" }), "storage");
  assert.equal(roomTypeOf({ name: "Dana's WC" }), null);
});
