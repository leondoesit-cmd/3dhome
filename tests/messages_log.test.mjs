// The CAD editor's Messages log (js/modeler/messages_log.js): what flash()
// records, how much it keeps, how severity is decided and what Copy produces.
import test from "node:test";
import assert from "node:assert/strict";
import {
  MESSAGE_LOG_CAP, clearMessageLog, logMessage, messageClock, messageLog,
  messageSeverity, messagesCopyText, messagesText, onMessageLog,
} from "../js/modeler/messages_log.js";

const at = (h, m, s) => new Date(2026, 10, 26, h, m, s).getTime();

test("the log keeps the newest MESSAGE_LOG_CAP entries, oldest first", () => {
  clearMessageLog();
  assert.ok(MESSAGE_LOG_CAP >= 200 && MESSAGE_LOG_CAP <= 500);
  const total = MESSAGE_LOG_CAP + 57;
  for (let i = 0; i < total; i++) logMessage("message " + i, { time: at(9, 0, 0) + i });
  const log = messageLog();
  assert.equal(log.length, MESSAGE_LOG_CAP);
  assert.equal(log[0].text, "message 57");
  assert.equal(log.at(-1).text, "message " + (total - 1));
  clearMessageLog();
  assert.equal(messageLog().length, 0);
});

test("severity: an explicit one wins, otherwise the words decide, in English and Hebrew", () => {
  assert.equal(messageSeverity("Export STEP failed: no solid"), "error");
  assert.equal(messageSeverity("The named view no longer exists"), "error");
  assert.equal(messageSeverity("ההעתקה נכשלה"), "error");
  assert.equal(messageSeverity("Sketch is over-constrained"), "warn");
  assert.equal(messageSeverity("Cut done"), "info");
  assert.equal(messageSeverity("Cut done", "success"), "success");
  assert.equal(messageSeverity("Export failed", "info"), "info");
  assert.equal(messageSeverity("Careful", "warning"), "warn");
  assert.equal(messageSeverity("Careful", "bogus"), "info");
  clearMessageLog();
  assert.equal(logMessage(new Error("Could not reopen the draft")).severity, "error");
  assert.equal(logMessage("Saved", { severity: "success" }).severity, "success");
  assert.deepEqual(messageLog().map((e) => e.severity), ["error", "success"]);
});

test("empty messages are not logged; back-to-back repeats fold into one entry with a count", () => {
  clearMessageLog();
  assert.equal(logMessage(""), null);
  assert.equal(logMessage("   "), null);
  assert.equal(logMessage(null), null);
  logMessage("Select a face", { time: at(10, 0, 0) });
  logMessage("Select a face", { time: at(10, 0, 5) });
  const third = logMessage("Select a face", { time: at(10, 0, 9) });
  assert.equal(third.count, 3);
  logMessage("Pick an edge", { time: at(10, 0, 10) });
  logMessage("Select a face", { time: at(10, 0, 11) });
  // a repeat long after the last one is a new event
  logMessage("Select a face", { time: at(10, 30, 0) });
  assert.deepEqual(messageLog().map((e) => [e.text, e.count]), [
    ["Select a face", 3], ["Pick an edge", 1], ["Select a face", 1], ["Select a face", 1],
  ]);
  assert.equal(messageLog()[0].time, at(10, 0, 9), "a fold moves the entry's time to the latest repeat");
});

test("Copy text: one line per entry, clock time, fixed English severity tag, repeat count", () => {
  clearMessageLog();
  logMessage("Rebuild started", { time: at(9, 5, 7) });
  logMessage("Export STEP failed: no solid", { time: at(9, 5, 9) });
  logMessage("Export STEP failed: no solid", { time: at(9, 5, 12) });
  logMessage("Two sketches\nshare a plane", { time: at(14, 0, 0), severity: "warn" });
  logMessage("Saved", { time: at(14, 0, 1), severity: "success" });
  assert.equal(messageClock(at(9, 5, 7)), "09:05:07");
  assert.equal(messagesCopyText(), [
    "09:05:07  INFO   Rebuild started",
    "09:05:12  ERROR  Export STEP failed: no solid  (×2)",
    "14:00:00  WARN   Two sketches",
    "                 share a plane",
    "14:00:01  OK     Saved",
  ].join("\n"));
  assert.equal(messagesCopyText([]), "");
});

test("listeners hear new and repeated messages and the clear; the log hands out copies", () => {
  clearMessageLog();
  const heard = [];
  const stop = onMessageLog((entry) => heard.push(entry && [entry.text, entry.count]));
  logMessage("One", { time: at(8, 0, 0) });
  logMessage("One", { time: at(8, 0, 1) });
  clearMessageLog();
  stop();
  logMessage("Two");
  assert.deepEqual(heard, [["One", 1], ["One", 2], null]);
  messageLog()[0].text = "tampered";
  assert.equal(messageLog()[0].text, "Two");
});

test("panel and toast strings exist in English and Hebrew", () => {
  const keys = ["title", "help", "terms", "empty", "count", "countOne", "copy", "copied", "copyFailed", "clear", "close", "dismiss", "error", "warn", "info", "success", "busy"];
  for (const k of keys) {
    const en = messagesText(k, null, "en");
    const he = messagesText(k, null, "he");
    assert.notEqual(en, k, k + " has English");
    assert.match(en, /^[^֐-׿]+$/, k + " English has no Hebrew");
    assert.match(he, /[֐-׿]/, k + " has Hebrew");
  }
  assert.equal(messagesText("copied", { n: 4 }, "en"), "Copied 4 messages");
  assert.equal(messagesText("count", { n: 12 }, "he"), "12 הודעות, החדשה ראשונה");
});
