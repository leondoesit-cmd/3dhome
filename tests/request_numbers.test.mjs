import test from "node:test";
import assert from "node:assert/strict";
import { requestNumbers } from "../js/agent/request_numbers.js";

const cases = [
  ["move the sofa 50 cm to the right", { cm: 50 }], ["shift it half a metre", { cm: 50 }], ["two and a half meters", { cm: 250 }],
  ["a meter and a quarter", { cm: 125 }], ["three quarters of a meter", { cm: 75 }], ["forty five centimeters", { cm: 45 }], ["6 ft up", { cm: 182.88 }],
  ["תזיז את הספה 50 ס״מ ימינה", { cm: 50 }], ["חצי מטר", { cm: 50 }], ["מטר וחצי", { cm: 150 }], ["מטר שמונים", { cm: 180 }],
  ["שני מטר ועשרים", { cm: 220 }], ["להזיז ב-30 ס\"מ", { cm: 30 }], ["מטר שבעים וחמש", { cm: 175 }],
  ["a 3 by 4 m room", { size: [300, 400] }], ["350 x 280 cm", { size: [350, 280] }], ["חדר 3 על 4", { size: [300, 400] }],
  ["90 ס״מ על שני מטר", { size: [90, 200] }], ["מטר ארבעים על מטר תשעים", { size: [140, 190] }], ["60 cm square", { size: [60, 60] }],
  ["rotate 90 degrees", { deg: 90 }], ["רבע סיבוב", { deg: 90 }], ["30°", { deg: 30 }],
  ["two more chairs", { n: 2 }], ["x2 more", { n: 2 }], ["עוד שלושה כיסאות", { n: 3 }],
  ["a room of 20 square meters", {}], ["חדר של 20 מטר רבוע", {}], ["open the door", {}], ["", {}],
];
for (const [text, want] of cases) test("request numbers: " + (text || "(empty)"), () => assert.deepEqual(requestNumbers(text), want));
