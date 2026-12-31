// CAD editor toasts and the Help > Messages panel, end to end: flash() logs
// every message, the flashed hint wears a severity dot, action buttons and a
// close button whose ring counts down, and the Messages command lists, copies
// and clears what was said.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("flash logs and toasts; Help > Messages re-reads, copies and clears", chrome ? { timeout: 120000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const { openModeler } = await import("/js/modeler.js");
      const { flash } = await import("/js/modeler/drawing_sheet_touch.js");
      const log = await import("/js/modeler/messages_log.js");
      document.querySelector(".start-x")?.click(); // the start screen takes Escape while it is up
      openModeler(null, { key: "messages_fixture", name: "Messages fixture", parts: [] }, null);
      log.clearMessageLog();
      const hint = document.querySelector("#mdHint");
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const r = {};

      // an error toast with an action
      let undone = 0;
      flash("Export STEP failed: no solid", 4000, { actions: [{ label: "Retry", run: () => undone++ }] });
      r.errorText = hint.querySelector(".md-toast-text")?.textContent;
      const shown = hint.querySelector(".md-toast-text");
      r.errorCut = shown.scrollWidth > shown.clientWidth + 1;
      r.errorDot = hint.querySelector(".md-toast-sev")?.className;
      r.errorDotLabel = hint.querySelector(".md-toast-sev")?.getAttribute("aria-label");
      r.ring = getComputedStyle(hint.querySelector(".md-toast-ring")).animationName;
      r.ringMs = hint.style.getPropertyValue("--md-toast-ms");
      r.closeLabel = hint.querySelector(".md-toast-x")?.getAttribute("aria-label");
      r.closePointer = getComputedStyle(hint.querySelector(".md-toast-x")).pointerEvents;
      // hovering the controls holds the countdown
      const x = hint.querySelector(".md-toast-x");
      x.dispatchEvent(new PointerEvent("pointerenter"));
      r.pausedClass = hint.classList.contains("md-toast-paused");
      r.ringPaused = getComputedStyle(hint.querySelector(".md-toast-ring")).animationPlayState;
      x.dispatchEvent(new PointerEvent("pointerleave"));
      hint.querySelector(".md-toast-act").click();
      r.actionRan = undone;
      r.afterAction = { flash: hint.classList.contains("flash"), chrome: !!hint.querySelector("[data-toast-part]") };

      // a plain message times out by itself and hands the line back
      flash("Cut done", 300);
      r.infoDot = hint.querySelector(".md-toast-sev")?.className;
      await wait(450);
      r.afterTimeout = { flash: hint.classList.contains("flash"), chrome: !!hint.querySelector("[data-toast-part]") };

      // a busy message shows a spinner; the × closes it early
      flash("Rebuilding", 5000, { busy: true });
      r.spinner = !!hint.querySelector(".md-toast-spin");
      hint.querySelector(".md-toast-x").click();
      r.afterClose = { flash: hint.classList.contains("flash"), chrome: !!hint.querySelector("[data-toast-part]") };

      flash("Cut done", 200);
      r.log = log.messageLog().map((e) => [e.severity, e.text, e.count]);

      // the command (ribbon Help > Messages, or Ctrl+K) opens the panel
      r.ran = window.__modelerRunCommand("messages");
      const panel = document.querySelector("#mdMessages");
      r.panelOpen = !!panel && !panel.hidden;
      r.title = panel.querySelector("#mdMessagesTitle").textContent;
      r.rows = Array.from(panel.querySelectorAll(".md-message")).map((row) => [row.className.replace("md-message md-message-", ""), row.querySelector(".md-message-text").textContent, row.querySelector(".md-message-count")?.textContent || ""]);
      r.time = panel.querySelector(".md-message time").textContent;
      r.focusInPanel = panel.contains(document.activeElement);
      // a message that arrives while it is open is listed at once
      flash("Sketch is over-constrained", 200);
      r.liveRow = panel.querySelector(".md-message .md-message-text").textContent;
      r.liveSeverity = panel.querySelector(".md-message").classList.contains("md-message-warn");
      r.copy = log.messagesCopyText().split("\n").map((line) => line.slice(10));
      panel.querySelector("#mdMessagesClear").click();
      r.afterClear = { rows: panel.querySelectorAll(".md-message").length, empty: !!panel.querySelector(".md-messages-empty"), copyDisabled: panel.querySelector("#mdMessagesCopy").disabled };
      panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      r.closed = panel.hidden;
      return r;
    });
    assert.equal(out.errorText, "Export STEP failed: no solid");
    assert.equal(out.errorCut, false, "a message that fits the pill is shown whole");
    assert.match(out.errorDot, /md-toast-sev-error/);
    assert.equal(out.errorDotLabel, "Error");
    assert.equal(out.ring, "md-toast-ring");
    assert.equal(out.ringMs, "4000ms");
    assert.equal(out.closeLabel, "Dismiss message");
    assert.equal(out.closePointer, "auto");
    assert.equal(out.pausedClass, true);
    assert.equal(out.ringPaused, "paused");
    assert.equal(out.actionRan, 1);
    assert.deepEqual(out.afterAction, { flash: false, chrome: false });
    assert.match(out.infoDot, /md-toast-sev-info/);
    assert.deepEqual(out.afterTimeout, { flash: false, chrome: false });
    assert.equal(out.spinner, true);
    assert.deepEqual(out.afterClose, { flash: false, chrome: false });
    assert.deepEqual(out.log, [["error", "Export STEP failed: no solid", 1], ["info", "Cut done", 1], ["info", "Rebuilding", 1], ["info", "Cut done", 1]]);
    assert.equal(out.ran, true);
    assert.equal(out.panelOpen, true);
    assert.equal(out.title, "Messages");
    assert.deepEqual(out.rows, [["info", "Cut done", ""], ["info", "Rebuilding", ""], ["info", "Cut done", ""], ["error", "Export STEP failed: no solid", ""]]);
    assert.match(out.time, /^\d\d:\d\d:\d\d$/);
    assert.equal(out.focusInPanel, true);
    assert.equal(out.liveRow, "Sketch is over-constrained");
    assert.equal(out.liveSeverity, true);
    assert.deepEqual(out.copy, ["ERROR  Export STEP failed: no solid","INFO   Cut done", "INFO   Rebuilding", "INFO   Cut done", "WARN   Sketch is over-constrained"]);
    assert.deepEqual(out.afterClear, { rows: 0, empty: true, copyDisabled: true });
    assert.equal(out.closed, true);
  } finally {
    await page.close();
  }
});
