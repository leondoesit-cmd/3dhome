// The browser Hebrew OCR's pure steps (js/ml/hebrew_ocr.js): word boxes from
// the detector's probability map, CTC decoding, words into lines.
import test from "node:test";
import assert from "node:assert/strict";
import { boxesFromProb, ctcDecode, wordsToLines } from "../js/ml/hebrew_ocr.js";

test("probability map → word boxes: one box per blob, grown by the DBNet offset, specks dropped", () => {
  const w = 40, h = 20, prob = new Float32Array(w * h);
  const fill = (x0, y0, x1, y1, v = 0.9) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) prob[y * w + x] = v; };
  fill(5, 5, 25, 11); // a 20 × 6 word
  fill(30, 2, 31, 3); // a one-pixel speck
  fill(32, 12, 38, 18, 0.3); // below the threshold
  const boxes = boxesFromProb(prob, w, h);
  assert.equal(boxes.length, 1);
  const b = boxes[0], d = (120 * 1.3) / 52; // area 120, outline 2 × (20 + 6)
  assert.ok(Math.abs(b.x0 - (5 - d)) < 1e-9 && Math.abs(b.x1 - (25 + d)) < 1e-9);
  assert.ok(Math.abs(b.y0 - (5 - d)) < 1e-9 && Math.abs(b.y1 - (11 + d)) < 1e-9);
});

test("CTC: repeats collapse, blanks split them, the last class is a space", () => {
  const vocab = ["blank", "3", "4", "ש", " "], C = vocab.length;
  const steps = [1, 1, 0, 1, 2, 2, 4, 3, 0];
  const logits = new Float32Array(steps.length * C);
  steps.forEach((c, t) => { logits[t * C + c] = 0.9; });
  const { text, confidence } = ctcDecode(logits, steps.length, C, vocab);
  assert.equal(text, "334 ש");
  assert.ok(Math.abs(confidence - 0.9) < 1e-6);
});

test("words → lines: one baseline joins (Hebrew right to left), another line or a far word does not", () => {
  const word = (text, x0, y0, x1, y1, rotated = false) => ({ text, confidence: 90, rotated, bbox: { x0, y0, x1, y1 } });
  const lines = wordsToLines([word("אוכל", 10, 10, 50, 30), word("פינת", 56, 11, 90, 31), word("375", 10, 60, 40, 80), word("שינה", 300, 10, 340, 30)]);
  const texts = lines.map((l) => l.text).sort();
  assert.deepEqual(texts, ["375", "פינת אוכל", "שינה"].sort());
  const joined = lines.find((l) => l.text === "פינת אוכל");
  assert.deepEqual(joined.bbox, { x0: 10, y0: 10, x1: 90, y1: 31 });
});

test("merge: Tesseract adds the English the plan OCR missed or misread, and nothing else", async () => {
  const { mergeLatinLines } = await import("../js/blueprint_ocr.js");
  const line = (text, x0, y0, x1, y1, confidence = 90) => ({ text, confidence, rotated: false, bbox: { x0, y0, x1, y1 } });
  const plan = [line("חדר שינה", 10, 10, 90, 30), line("375", 200, 10, 230, 30), line("Kiten", 1000, 10, 1060, 30), line("10", 1100, 10, 1120, 30)];
  const tess = [
    line("Bedroom", 10, 12, 88, 30), // over a Hebrew read: the Hebrew stays
    line("Kitchen", 1000, 11, 1062, 30), // over a misread English word: replaces it
    line("1O", 1100, 11, 1121, 30), // over a number: the number stays
    line("Living Room", 300, 10, 400, 30), // missed by the plan OCR: added
    line("375", 500, 10, 530, 30), // a bare number: the plan OCR's job
    line("Kitchen", 600, 10, 660, 30, 40), // unsure
    line("חדר", 700, 10, 730, 30), // Hebrew
    line("|}~]{ ¥", 800, 10, 860, 30), // junk
    line("W.C.", 900, 10, 930, 30), // short English with punctuation: added
  ];
  const merged = mergeLatinLines(plan, tess).map((l) => l.text);
  assert.deepEqual(merged, ["חדר שינה", "375", "Kitchen", "10", "Living Room", "W.C."]);
});

test("number merge: Mirage adds missed dimensions and fixes dropped digits, never a word", async () => {
  const { mergeNumberLines } = await import("../js/blueprint_ocr.js");
  const { numberText } = await import("../js/ml/mirage_numbers.js");
  const line = (text, x0, y0, x1, y1) => ({ text, confidence: 90, rotated: false, bbox: { x0, y0, x1, y1 } });
  const lines = [line("מטבח", 10, 10, 60, 30), line("37", 100, 10, 130, 30), line("690", 200, 10, 230, 30)];
  const numbers = [
    line("375", 101, 11, 131, 30), // a dropped digit: Mirage's longer read wins
    line("69", 200, 11, 225, 30), // shorter than the line's: the line's stays
    line("12", 12, 12, 40, 28), // over a word: the word stays
    line("265", 400, 10, 430, 30), // missed: added
  ];
  assert.deepEqual(mergeNumberLines(lines, numbers).map((l) => l.text), ["מטבח", "375", "690", "265"]);
  assert.equal(numberText("-289-"), "289");
  assert.equal(numberText("Room 2"), null);
  assert.equal(numberText("123456"), null);
});

test("Mirage pool size and blank tiles", async () => {
  const { poolSize, hasInk } = await import("../js/ml/mirage_numbers.js");
  assert.deepEqual([2, 4, 8, 16, 32].map(poolSize), [1, 1, 2, 4, 4]);
  const white = new Uint8Array(512 * 512 * 3).fill(255);
  assert.equal(hasInk(white), false);
  const text = white.slice();
  for (let i = 0; i < 600 * 3; i++) text[i] = 20; // 600 dark pixels: a line of small text
  assert.equal(hasInk(text), true);
});
