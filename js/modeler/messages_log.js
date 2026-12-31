/* The CAD editor's Messages log and its toasts.

   Every transient message the editor shows goes through flash() in
   ./drawing_sheet_touch.js, which still owns #mdHint the way it always has.
   This module adds two things around it:
   - an in-memory log (time, severity, text), capped at MESSAGE_LOG_CAP, that
     the Help > Messages panel lets the user re-read and copy. A message
     repeated back to back is one entry with a count, so a refusal pressed ten
     times does not push everything else out;
   - the toast chrome on the flashed hint: a severity dot (or a spinner for
     work still running), optional action buttons, and a close button whose
     ring runs down as the message times out. Hovering or focusing the
     controls holds the countdown, so a toast never vanishes under the pointer
     that is reaching for it.
   The log half is plain data and runs in Node; the DOM half takes its host
   elements as arguments. Nothing here imports the editor (../modeler.js). */
import { getLang } from "../i18n.js";

/* English and Hebrew side by side; js/modeler_strings.js is frozen at its size. */
var MSG_STR = {
  title: ["Messages", "הודעות"],
  help: ["Help", "עזרה"],
  terms: ["messages log history notifications toast errors warnings copy", "הודעות יומן היסטוריה התראות שגיאות אזהרות העתקה"],
  empty: ["No messages yet. What the editor tells you will be listed here.", "אין עדיין הודעות. מה שהעורך מודיע יופיע כאן."],
  count: ["{n} messages, newest first", "{n} הודעות, החדשה ראשונה"],
  countOne: ["1 message", "הודעה אחת"],
  copy: ["Copy all", "העתקת הכול"],
  copied: ["Copied {n} messages", "הועתקו {n} הודעות"],
  copyFailed: ["Copy failed", "ההעתקה נכשלה"],
  clear: ["Clear", "ניקוי"],
  close: ["Close", "סגירה"],
  dismiss: ["Dismiss message", "סגירת ההודעה"],
  error: ["Error", "שגיאה"],
  warn: ["Warning", "אזהרה"],
  info: ["Message", "הודעה"],
  success: ["Done", "הושלם"],
  busy: ["Working", "בעבודה"],
};

// `lang` ("en" | "he") defaults to the UI language
export function messagesText(key, values, lang) {
  var pair = MSG_STR[key];
  var text = pair ? pair[(lang || getLang()) === "he" ? 1 : 0] : key;
  return String(text).replace(/\{(\w+)\}/g, function (match, name) {
    return values && Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match;
  });
}

/* ---------------- the log ---------------- */

export var MESSAGE_LOG_CAP = 300;
export var MESSAGE_SEVERITIES = ["error", "warn", "info", "success"];
// back-to-back repeats within this window fold into one entry with a count
var MESSAGE_REPEAT_MS = 60000;

var msgLog = [];
var msgSeq = 0;
var msgListeners = [];

/* Most callers flash an Error's message or a translated refusal and say
   nothing about how bad it is, so the words decide unless the caller does. */
var ERROR_WORDS = /\b(fail(s|ed|ure)?|errors?|could ?n[o']t|cannot|can't|invalid|unable|no longer exists?|not found|refused|crashed)\b|נכשל|שגיאה|לא ניתן|לא הצליח|אי אפשר|לא נמצא/i;
var WARN_WORDS = /\b(warn(ing)?s?|skipped|ignored|unsupported|not supported|over-?constrained|disconnected)\b|אזהרה|דולג|לא נתמך/i;

export function messageSeverity(text, explicit) {
  if (MESSAGE_SEVERITIES.indexOf(explicit) >= 0) return explicit;
  if (explicit === "warning") return "warn";
  var s = String(text == null ? "" : text);
  if (ERROR_WORDS.test(s)) return "error";
  if (WARN_WORDS.test(s)) return "warn";
  return "info";
}

function messageTextOf(value) {
  if (value == null) return "";
  if (typeof value === "object" && typeof value.message === "string") return value.message.trim();
  return String(value).trim();
}

function notifyMessageLog(entry) {
  msgListeners.slice().forEach(function (fn) {
    try { fn(entry); } catch (error) { /* a broken listener must not lose the message */ }
  });
}

/* opts: { severity, busy, time }. Returns the entry the message landed in
   (a copy), or null for an empty message. */
export function logMessage(text, opts) {
  opts = opts || {};
  var body = messageTextOf(text);
  if (!body) return null;
  var severity = messageSeverity(body, opts.severity);
  var time = typeof opts.time === "number" ? opts.time : Date.now();
  var last = msgLog[msgLog.length - 1];
  var entry;
  if (last && last.text === body && last.severity === severity && !!last.busy === !!opts.busy && time - last.time < MESSAGE_REPEAT_MS) {
    last.count++;
    last.time = time;
    entry = last;
  } else {
    entry = { id: ++msgSeq, time: time, severity: severity, text: body, count: 1 };
    if (opts.busy) entry.busy = true;
    msgLog.push(entry);
    if (msgLog.length > MESSAGE_LOG_CAP) msgLog.splice(0, msgLog.length - MESSAGE_LOG_CAP);
  }
  var copy = Object.assign({}, entry);
  notifyMessageLog(copy);
  return copy;
}

// oldest first, as copies
export function messageLog() {
  return msgLog.map(function (entry) { return Object.assign({}, entry); });
}

export function clearMessageLog() {
  msgLog.length = 0;
  notifyMessageLog(null);
}

// fn(entry) on every new or repeated message, fn(null) on clear; returns unsubscribe
export function onMessageLog(fn) {
  msgListeners.push(fn);
  return function () {
    var at = msgListeners.indexOf(fn);
    if (at >= 0) msgListeners.splice(at, 1);
  };
}

function pad2(n) { return (n < 10 ? "0" : "") + n; }

// local wall-clock time, HH:MM:SS
export function messageClock(time) {
  var d = new Date(time);
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}

var COPY_TAGS = { error: "ERROR", warn: "WARN ", info: "INFO ", success: "OK   " };

/* Plain text for a bug report: one line per entry, oldest first, with the
   severity as a fixed English tag (so it greps the same in either language)
   and a repeat count. A multi-line message keeps its later lines indented. */
export function messagesCopyText(entries) {
  var list = entries || messageLog();
  return list.map(function (entry) {
    var tag = COPY_TAGS[entry.severity] || COPY_TAGS.info;
    var text = String(entry.text).replace(/\r?\n/g, "\n                 ");
    return messageClock(entry.time) + "  " + tag + "  " + text + (entry.count > 1 ? "  (×" + entry.count + ")" : "");
  }).join("\n");
}

/* ---------------- the toast on the flashed hint ---------------- */

var TOAST_PARTS = "[data-toast-part]";

function severityDot(doc, severity, busy) {
  var dot = doc.createElement("span");
  dot.dataset.toastPart = "sev";
  dot.className = busy ? "md-toast-spin" : "md-toast-sev md-toast-sev-" + severity;
  // the colour is never the only signal: the dot names its severity
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", messagesText(busy ? "busy" : severity));
  return dot;
}

// Takes the toast chrome back off, leaving the hint's text as it is.
export function clearToastChrome(host) {
  if (!host) return;
  host.querySelectorAll(TOAST_PARTS).forEach(function (part) {
    if (part.dataset.toastPart === "text") part.replaceWith(host.ownerDocument.createTextNode(part.textContent));
    else part.remove();
  });
  host.classList.remove("md-toast", "md-toast-paused", "md-toast-error", "md-toast-warn", "md-toast-info", "md-toast-success", "md-toast-busy");
  host.style.removeProperty("--md-toast-ms");
}

/* Dresses `host` (already holding the message as its text) as a toast and
   runs its countdown. `entry` is the log entry ({severity, busy}); actions
   are [{label, run}]. hooks.hold(untilMs) is told when the message is due to
   go (Infinity while held); hooks.end() runs once when it goes, by timeout,
   the close button or an action. The returned controller's stop() drops
   the countdown without calling end(), for a newer message taking over. */
export function runToast(host, entry, holdMs, actions, hooks) {
  hooks = hooks || {};
  var doc = host.ownerDocument;
  var severity = entry && entry.severity || "info";
  var busy = !!(entry && entry.busy);
  clearToastChrome(host);
  var text = doc.createElement("span");
  text.dataset.toastPart = "text";
  text.className = "md-toast-text";
  text.setAttribute("dir", "auto");
  text.textContent = host.textContent;
  text.title = text.textContent;
  host.textContent = "";
  host.appendChild(severityDot(doc, severity, busy));
  host.appendChild(text);
  host.classList.add("md-toast", "md-toast-" + severity);
  if (busy) host.classList.add("md-toast-busy");
  host.style.setProperty("--md-toast-ms", Math.max(0, holdMs) + "ms");

  var timer = 0, remaining = holdMs, startedAt = Date.now(), done = false, holds = 0;
  function finish() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    clearToastChrome(host);
    if (hooks.end) hooks.end();
  }
  function schedule() {
    startedAt = Date.now();
    timer = setTimeout(finish, remaining);
    if (hooks.hold) hooks.hold(startedAt + remaining);
  }
  function pause() {
    if (done || holds++) return;
    clearTimeout(timer);
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
    host.classList.add("md-toast-paused");
    if (hooks.hold) hooks.hold(Infinity);
  }
  function resume() {
    if (done || !holds || --holds) return;
    host.classList.remove("md-toast-paused");
    schedule();
  }
  function holdWhileOver(control) {
    control.addEventListener("pointerenter", pause);
    control.addEventListener("pointerleave", resume);
    control.addEventListener("focus", pause);
    control.addEventListener("blur", resume);
  }

  (actions || []).forEach(function (action) {
    if (!action || !action.label || typeof action.run !== "function") return;
    var button = doc.createElement("button");
    button.type = "button";
    button.dataset.toastPart = "action";
    button.className = "md-toast-act";
    button.textContent = action.label;
    button.addEventListener("click", function (event) {
      event.stopPropagation();
      finish();
      action.run();
    });
    holdWhileOver(button);
    host.appendChild(button);
  });

  var close = doc.createElement("button");
  close.type = "button";
  close.dataset.toastPart = "close";
  close.className = "md-toast-x";
  close.setAttribute("aria-label", messagesText("dismiss"));
  close.title = messagesText("dismiss");
  close.innerHTML =
    '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">' +
    '<circle class="md-toast-track" cx="10" cy="10" r="8.5" pathLength="100"></circle>' +
    '<circle class="md-toast-ring" cx="10" cy="10" r="8.5" pathLength="100"></circle></svg>' +
    '<i class="ph ph-x" aria-hidden="true"></i>';
  // inside the phone hint a click on the line dismisses the idle hint; the × is not that
  close.addEventListener("click", function (event) { event.stopPropagation(); finish(); });
  holdWhileOver(close);
  host.appendChild(close);

  schedule();
  return {
    stop: function () { done = true; clearTimeout(timer); },
    close: finish,
    pause: pause,
    resume: resume,
    remaining: function () { return holds ? remaining : Math.max(0, remaining - (Date.now() - startedAt)); },
  };
}

/* ---------------- the Messages panel ---------------- */

var panelState = { host: null, opener: null, unsubscribe: null };

function messageRow(doc, entry) {
  var row = doc.createElement("li");
  row.className = "md-message md-message-" + entry.severity;
  var dot = doc.createElement("span");
  dot.className = "md-toast-sev md-toast-sev-" + entry.severity;
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", messagesText(entry.severity));
  var time = doc.createElement("time");
  time.dateTime = new Date(entry.time).toISOString();
  time.textContent = messageClock(entry.time);
  var text = doc.createElement("span");
  text.className = "md-message-text";
  text.setAttribute("dir", "auto");
  text.textContent = entry.text;
  row.append(dot, time, text);
  if (entry.count > 1) {
    var count = doc.createElement("span");
    count.className = "md-message-count";
    count.textContent = "×" + entry.count;
    row.appendChild(count);
  }
  return row;
}

function renderMessageRows(panel) {
  var doc = panel.ownerDocument;
  var list = panel.querySelector("#mdMessagesList");
  var entries = messageLog();
  list.textContent = "";
  if (!entries.length) {
    var empty = doc.createElement("li");
    empty.className = "md-messages-empty";
    empty.textContent = messagesText("empty");
    list.appendChild(empty);
  }
  for (var i = entries.length - 1; i >= 0; i--) list.appendChild(messageRow(doc, entries[i]));
  panel.querySelector("#mdMessagesCount").textContent =
    entries.length === 1 ? messagesText("countOne") : messagesText("count", { n: entries.length });
  panel.querySelector("#mdMessagesCopy").disabled = !entries.length;
  panel.querySelector("#mdMessagesClear").disabled = !entries.length;
}

function buildMessagesPanel(root) {
  var doc = root.ownerDocument;
  var panel = doc.createElement("div");
  panel.className = "md-reference-picker md-report md-messages";
  panel.id = "mdMessages";
  panel.hidden = true;
  panel.innerHTML =
    '<section role="dialog" aria-modal="true" aria-labelledby="mdMessagesTitle">' +
    '<header><div><small></small><h3 id="mdMessagesTitle"></h3></div>' +
    '<button type="button" data-messages-close><i class="ph ph-x" aria-hidden="true"></i></button></header>' +
    '<p id="mdMessagesCount" class="md-messages-count" dir="auto"></p>' +
    '<ol id="mdMessagesList" class="md-messages-list" tabindex="0"></ol>' +
    '<footer class="md-messages-actions">' +
    '<button type="button" id="mdMessagesCopy"><i class="ph ph-copy" aria-hidden="true"></i><span></span></button>' +
    '<button type="button" id="mdMessagesClear"><i class="ph ph-trash" aria-hidden="true"></i><span></span></button>' +
    '<span class="md-messages-status" role="status"></span></footer></section>';
  panel.addEventListener("click", function (event) {
    if (event.target === panel || event.target.closest("[data-messages-close]")) closeMessagesPanel();
  });
  panel.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeMessagesPanel();
  });
  panel.querySelector("#mdMessagesCopy").addEventListener("click", function () {
    var status = panel.querySelector(".md-messages-status");
    var entries = messageLog();
    var clip = doc.defaultView && doc.defaultView.navigator && doc.defaultView.navigator.clipboard;
    if (!clip || !clip.writeText) { status.textContent = messagesText("copyFailed"); return; }
    clip.writeText(messagesCopyText(entries)).then(
      function () { status.textContent = messagesText("copied", { n: entries.length }); },
      function () { status.textContent = messagesText("copyFailed"); }
    );
  });
  panel.querySelector("#mdMessagesClear").addEventListener("click", function () {
    clearMessageLog();
    panel.querySelector(".md-messages-status").textContent = "";
  });
  root.appendChild(panel);
  return panel;
}

// Labels follow the UI language, so they are written on every open.
function labelMessagesPanel(panel) {
  panel.querySelector("header small").textContent = messagesText("help");
  panel.querySelector("#mdMessagesTitle").textContent = messagesText("title");
  var close = panel.querySelector("[data-messages-close]");
  close.setAttribute("aria-label", messagesText("close"));
  close.title = messagesText("close");
  panel.querySelector("#mdMessagesCopy span").textContent = messagesText("copy");
  panel.querySelector("#mdMessagesClear span").textContent = messagesText("clear");
  panel.querySelector(".md-messages-status").textContent = "";
}

/* Opens the panel inside the editor's root element; it stays current while
   open, as later messages arrive. */
export function openMessagesPanel(root) {
  if (!root) return null;
  var panel = root.querySelector("#mdMessages") || buildMessagesPanel(root);
  var doc = root.ownerDocument;
  if (panel.hidden) panelState.opener = doc.activeElement;
  panelState.host = panel;
  labelMessagesPanel(panel);
  renderMessageRows(panel);
  if (panelState.unsubscribe) panelState.unsubscribe();
  panelState.unsubscribe = onMessageLog(function () { renderMessageRows(panel); });
  panel.hidden = false;
  panel.querySelector("#mdMessagesList").focus();
  return panel;
}

export function closeMessagesPanel() {
  var panel = panelState.host;
  if (panelState.unsubscribe) panelState.unsubscribe();
  panelState.unsubscribe = null;
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  var opener = panelState.opener;
  panelState.opener = null;
  if (opener && opener.isConnected && typeof opener.focus === "function") opener.focus();
}
