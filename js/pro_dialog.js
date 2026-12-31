/* The one frame every ribbon dialog uses (js/pro_actions.js): a title with a
   close button, the fields, a status line that says what to fix, and a footer
   with the action last. Esc, the X, Cancel and a press outside all close it,
   focus starts on the first field and returns to where it was (the browser's
   own <dialog> behaviour). Styles: "the ribbon's own dialogs" in
   css/pro_menus.css. */
import { uiDir } from "./text_dir.js";
import { getLang, t } from "./i18n.js";
import { canEditPlan } from "./state.js";
import { asLengthInput, fmtLen, hebrewUnits, parseLen } from "./display_units.js";
import { dialogText } from "./pro_dialog_strings.js";

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* { id, title } -> { dialog, form, body, footer, status, open, close, action }.
   `action(label, run, kind)` adds a footer button; kind is "primary" (submits
   the form), "danger" or undefined. */
export function proDialog({ id, title }) {
  document.getElementById(id)?.remove();
  const dialog = make("dialog", "pro-dialog");
  dialog.id = id;
  dialog.dir = uiDir(getLang());
  dialog.setAttribute("aria-labelledby", id + "Title");
  const form = make("form"); form.method = "dialog"; form.noValidate = true;
  const head = make("header", "pro-dialog-head");
  const heading = make("h2", "", title); heading.id = id + "Title";
  const close = () => dialog.close();
  const x = make("button", "pro-dialog-x"); x.type = "button"; x.title = t("close"); x.setAttribute("aria-label", t("close"));
  const cross = make("i", "ph ph-x"); cross.setAttribute("aria-hidden", "true");
  x.append(cross); x.onclick = close;
  head.append(heading, x);
  const body = make("div", "pro-dialog-body");
  const status = make("p", "pro-dialog-status"); status.setAttribute("role", "status");
  const footer = make("footer", "pro-dialog-foot");
  form.append(head, body, status, footer);
  dialog.append(form);
  // a press that starts and ends on the backdrop closes; a text selection dragged out of a field does not
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", event => { pressedOutside = event.target === dialog; });
  dialog.addEventListener("click", event => { if (pressedOutside && event.target === dialog) close(); });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  // typing in a dialog must not reach the plan's one-key shortcuts
  dialog.addEventListener("keydown", event => { if (event.key !== "Escape") event.stopPropagation(); });
  const action = (label, run, kind) => {
    const button = make("button", kind ? "pro-dialog-" + kind : "", label);
    button.type = kind === "primary" ? "submit" : "button";
    if (run) button.onclick = run;
    footer.append(button);
    return button;
  };
  const open = () => {
    document.body.append(dialog);
    dialog.showModal();
    const first = body.querySelector("input, select, textarea, button") || footer.querySelector(".pro-dialog-primary, button");
    first?.focus({ preventScroll: true });
    if (first?.select) first.select();
  };
  return { dialog, form, body, footer, status, open, close, action };
}

/* A labelled control. `length: true` takes the plan's unit (value, min and max
   stay in centimetres); `options` makes a select; `text` a text field. */
export function proField(field) {
  const row = make("label", "pro-field");
  row.append(make("span", "pro-field-label", field.label));
  const input = make(field.options ? "select" : "input");
  input.name = field.key;
  if (field.boolean) {
    input.type = "checkbox";
    input.checked = Boolean(field.value);
  } else if (field.options) {
    for (const [value, label] of field.options) {
      const option = make("option", "", label); option.value = value; input.append(option);
    }
    input.value = String(field.value ?? "");
  } else if (field.text) {
    input.type = "text"; input.dir = "auto"; input.value = String(field.value ?? "");
  } else if (field.length) {
    asLengthInput(input, field.value, field.domain || "plan");
  } else {
    input.type = "number"; input.step = field.step || "1";
    if (field.min != null) input.min = field.min;
    if (field.max != null) input.max = field.max;
    input.value = String(field.value ?? "");
  }
  row.append(input);
  return { row, input };
}

/* What a field holds: { value } or { error }. Pure, so Node can test it. */
export function readField(field, raw, { parse = parseLen, format = fmtLen, say = dialogText } = {}) {
  if (field.boolean) return { value: Boolean(raw) };
  if (field.options || field.text) return { value: raw };
  const value = field.length ? parse(raw) : raw === "" ? NaN : Number(raw);
  const show = v => (field.length ? hebrewUnits(format(v)) : String(v));
  if (!Number.isFinite(value)) {
    return { error: field.length ? say("badLength", { example: show(field.value) }) : say("range", { min: field.min, max: field.max }) };
  }
  const slack = field.length ? 1e-6 : 0;
  if ((field.min != null && value < field.min - slack) || (field.max != null && value > field.max + slack)) {
    return { error: say("range", { min: show(field.min), max: show(field.max) }) };
  }
  return { value };
}

/* A form of fields. `apply(values)` returns an error text to stay open, or
   nothing to close. */
export function proForm({ id, title, fields, submit, extra = [], hint, editsPlan = true }, apply) {
  const ui = proDialog({ id, title });
  const controls = new Map();
  for (const field of fields) {
    const { row, input } = proField(field);
    if (field.heading) ui.body.append(make("h3", "", field.heading));
    ui.body.append(row); controls.set(field, input);
    input.addEventListener("input", () => { input.removeAttribute("aria-invalid"); ui.status.textContent = ""; });
  }
  if (hint) ui.body.append(make("p", "pro-dialog-hint", hint));
  for (const [label, run, kind] of extra) ui.action(label, () => {
    if (!editsPlan || canEditPlan()) run();
    ui.close();
  }, kind);
  ui.action(t("cancel"), ui.close);
  ui.action(submit || t("pro_apply"), null, "primary");
  ui.form.onsubmit = event => {
    event.preventDefault();
    if (editsPlan && !canEditPlan()) return;
    const values = {};
    for (const [field, input] of controls) {
      const read = readField(field, field.boolean ? input.checked : input.value);
      if (read.error) {
        ui.status.textContent = `${field.label}: ${read.error}`;
        input.setAttribute("aria-invalid", "true"); input.focus(); input.select?.();
        return;
      }
      values[field.key] = read.value;
    }
    try {
      const error = apply(values, key => {
        const input = ui.form.elements.namedItem(key);
        if (input?.type === "checkbox") input.checked = false;
      });
      if (error) { ui.status.textContent = error; return; }
      ui.close();
    } catch (error) { ui.status.textContent = error.message; }
  };
  ui.open();
  return ui;
}

/* A read-only report. Each line is a text, { label, value } or
   { label, value, run } (a row that acts and closes the dialog). */
export function reportDialog(title, lines, hint) {
  const ui = proDialog({ id: "proReport", title });
  if (hint) ui.body.append(make("p", "pro-dialog-hint", hint));
  if (lines.length === 1 && typeof lines[0] === "string") ui.body.append(make("p", "pro-dialog-text", lines[0]));
  else {
    const list = make("ul", "pro-report");
    for (const line of lines) {
      const item = make("li");
      if (typeof line === "string") item.textContent = line;
      else {
        const row = make(line.run ? "button" : "div", "pro-report-row" + (line.strong ? " is-total" : ""));
        if (line.run) { row.type = "button"; row.onclick = () => { ui.close(); line.run(); }; }
        const label = make("span", "", line.label), value = make("span", "pro-report-value", line.value);
        label.dir = uiDir(getLang()); // the app's sentence; a name in the other language is isolated in it
        value.dir = "auto";
        row.append(label, value); item.append(row);
      }
      list.append(item);
    }
    ui.body.append(list);
  }
  ui.action(t("close"), ui.close, "primary");
  ui.open();
  return ui;
}
