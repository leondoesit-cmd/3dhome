/* The assembly instructions window: a list of numbered steps with a picture,
   the parts, an editable text and the order buttons. js/core/
   assembly_instructions.js holds the steps, instruction_picture.js the
   pictures, instructions_document.js the printed pages. */
import { uiDir } from "../text_dir.js";
import { cadflowText } from "../cadflow_strings.js";
import { addStep, draftInstructions, explodedViewOf, instructionParts, mergeStep, moveStep, removeStep, resolveInstructions, setStepText, splitStep } from "../core/assembly_instructions.js";
import { instructionGeometry, stepPicture } from "../core/instruction_picture.js";
import { defaultStepText, instructionsHtml } from "../core/instructions_document.js";
import { getLang } from "../i18n.js";
import { doUndo, pushUndo } from "./document_history.js";
import { flash } from "./drawing_sheet_touch.js";
import { el } from "./editor_dom.js";
import { E, refreshAll, root } from "../modeler.js";
import { uid } from "../state.js";

const newId = () => "istep_" + uid();
const nextTurn = () => new Promise(done => setTimeout(done, 0));

export function openAssemblyInstructions() {
  if (E.docType !== "assembly" || !E.assembly) return;
  root.querySelector("#mdInstructions")?.remove();
  const dialog = el("dialog", "pro-dialog md-instructions"), body = el("div", "md-steps"), head = el("header"), titles = el("div"), tools = el("div", "md-steps-tools"), notice = el("p");
  dialog.id = "mdInstructions";
  dialog.dir = uiDir(getLang());
  dialog.setAttribute("aria-labelledby", "mdInstructionsTitle");
  notice.setAttribute("role", "status");
  const heading = say("h2", cadflowText("stepsCommand"));
  heading.id = "mdInstructionsTitle";
  titles.append(heading, say("p", cadflowText("stepsIntro"), "md-steps-note"));
  head.append(titles, tools);
  dialog.append(head, notice, body);

  let run = 0, geometry = null, observer = null, confirming = "";
  const steps = () => E.assembly.instructions?.steps || [];
  let parts = instructionParts(E.assembly);
  const shapes = () => geometry ||= instructionGeometry(E.assembly, parts);

  const commit = (next, focus) => {
    if (!next) return;
    pushUndo(cadflowText("stepsCommand"));
    E.assembly.instructions = { ...E.assembly.instructions, steps: next };
    render(focus);
  };
  const draft = source => {
    if (steps().length && confirming !== source) { confirming = source; notice.textContent = cadflowText("stepsReplace"); return; }
    const made = draftInstructions(E.assembly, source, newId);
    confirming = notice.textContent = "";
    commit(made.steps);
  };
  const button = (key, action, options = {}) => {
    const node = el("button", options.quiet ? "md-steps-icon" : "");
    node.type = options.primary ? "submit" : "button";
    if (options.icon) node.append(el("i", "ph " + options.icon));
    if (options.quiet) node.setAttribute("aria-label", node.title = cadflowText(key)); else node.append(cadflowText(key));
    node.disabled = !!options.disabled;
    node.dataset.action = key;
    node.onclick = action;
    return node;
  };

  function render(focus) {
    const mine = ++run, scroll = body.scrollTop, view = resolveInstructions(E.assembly), pictures = [];
    observer?.disconnect();
    tools.replaceChildren(
      ...(view.steps.length ? [button("stepsPrint", print, { icon: "ph-printer", primary: true })] : []),
      button("stepsFromExplode", () => draft("explode"), { icon: "ph-arrows-out", disabled: !explodedViewOf(E.assembly) }),
      button("stepsFromTree", () => draft("tree"), { icon: "ph-tree-structure" }),
      button("stepsUndo", undo, { icon: "ph-arrow-counter-clockwise", quiet: true }),
      button("close", () => dialog.close(), { icon: "ph-x", quiet: true }));
    const rows = view.steps.map((step, index) => card(step, index, view, pictures));
    if (!rows.length) rows.push(say("p", cadflowText("stepsNone"), "md-steps-empty"));
    if (view.steps.length && view.unused.length) {
      const line = el("div", "md-steps-unused");
      line.append(say("span", cadflowText("stepsUnused", { n: view.unused.length })), button("stepsAddUnused", () => commit(addStep(steps(), view.unused.map(part => part.key), newId)), { icon: "ph-plus" }));
      rows.push(line);
    }
    body.replaceChildren(...rows);
    body.scrollTop = scroll;
    if (focus) (body.querySelector('[data-step="' + focus.id + '"] [data-action="' + focus.action + '"]:not(:disabled)') || body.querySelector('[data-step="' + focus.id + '"] textarea'))?.focus({ preventScroll: true });
    // Pictures cost real work, so each is drawn when it is about to be seen.
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting && mine === run) { observer.unobserve(entry.target); const { host, step } = pictures.find(item => item.host === entry.target); drawPicture(host, view.steps, step); }
    }, { root: body, rootMargin: "300px" });
    pictures.forEach(item => observer.observe(item.host));
  }

  function drawPicture(host, list, index) {
    try { host.innerHTML = stepPicture(shapes(), list, index, { label: cadflowText("stepsPicture", { n: index + 1 }) }).svg; }   // our own SVG, names escaped
    catch (error) { host.textContent = cadflowText("stepsNoPicture", { why: error.message || error }); }
  }

  function card(step, index, view, pictures) {
    const item = el("article"), picture = el("figure"), side = el("div", "md-step-side"), bar = el("div", "md-step-bar"), text = el("textarea"), list = el("ul"), ticks = [];
    item.dataset.step = step.id;
    pictures.push({ host: picture, step: index });
    const act = (edit, key) => () => commit(edit, { id: step.id, action: key });
    bar.append(say("h3", cadflowText("stepsNumber", { n: step.number })),
      button("stepsUp", () => act(moveStep(steps(), step.id, -1), "stepsUp")(), { icon: "ph-arrow-up", quiet: true, disabled: !index }),
      button("stepsDown", () => act(moveStep(steps(), step.id, 1), "stepsDown")(), { icon: "ph-arrow-down", quiet: true, disabled: index === view.steps.length - 1 }),
      button("stepsMerge", () => commit(mergeStep(steps(), step.id), { id: steps()[index - 1]?.id, action: "stepsMerge" }), { icon: "ph-arrows-merge", quiet: true, disabled: !index }),
      button("stepsRemove", () => commit(removeStep(steps(), step.id)), { icon: "ph-trash", quiet: true }));
    text.dir = "auto";
    text.rows = 2;
    text.value = step.text;
    text.placeholder = defaultStepText(step, cadflowText);
    text.setAttribute("aria-label", cadflowText("stepsText", { n: step.number }));
    text.addEventListener("change", () => {
      const next = setStepText(steps(), step.id, text.value);
      if (!next) return;
      pushUndo(cadflowText("stepsCommand"));      // no redraw: the reader may be on the way to another button
      E.assembly.instructions = { ...E.assembly.instructions, steps: next };
    });
    const single = step.parts.length < 2, split = button("stepsSplit", () => commit(splitStep(steps(), step.id, ticks.filter(tick => tick.checked).map(tick => tick.value), newId), { id: step.id, action: "stepsSplit" }), { icon: "ph-arrows-split", disabled: true });
    split.title = cadflowText("stepsSplitHint");
    for (const part of step.parts) {
      const row = el("li"), label = el("label"), name = el("bdi"), number = say("b", part.item);
      name.textContent = part.name;
      if (!single) {
        const tick = el("input");
        tick.type = "checkbox";
        tick.value = part.key;
        tick.onchange = () => { const on = ticks.filter(other => other.checked).length; split.disabled = !on || on === ticks.length; };
        ticks.push(tick);
        label.append(tick);
      }
      label.append(number, name);
      row.append(label);
      list.append(row);
    }
    side.append(bar, text, list);
    if (step.missing) side.append(say("p", cadflowText("stepsMissing", { n: step.missing }), "md-steps-note"));
    if (!single) side.append(split);
    item.append(picture, side);
    return item;
  }

  function undo() {
    const before = JSON.stringify(E.assembly.instructions || null);
    if (before === opened) return;      // never past the state the window opened with
    doUndo();
    render();
  }
  const opened = JSON.stringify(E.assembly.instructions || null);

  async function print() {
    const view = resolveInstructions(E.assembly), pictures = [], assembly = E.assembly;
    try {
      for (let index = 0; index < view.steps.length; index++) {
        notice.textContent = cadflowText("stepsNumber", { n: index + 1 }) + " / " + view.steps.length;
        await nextTurn();
        if (!dialog.isConnected || E.assembly !== assembly) return;
        pictures.push(stepPicture(shapes(), view.steps, index, { label: cadflowText("stepsPicture", { n: index + 1 }) }).svg);
      }
      printPages(instructionsHtml({ title: assembly.name || cadflowText("stepsCommand"), steps: view.steps, pictures, rtl: getLang() === "he", text: cadflowText }));
      notice.textContent = cadflowText("stepsPrintHint");
    } catch (error) { notice.textContent = cadflowText("stepsNoPicture", { why: error.message || error }); }
  }

  dialog.addEventListener("keydown", event => {
    event.stopPropagation();            // the editor's shortcuts must not see these keys
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z" && event.target.tagName !== "TEXTAREA") { event.preventDefault(); undo(); }
  });
  dialog.addEventListener("close", () => {
    observer?.disconnect();
    run++;
    dialog.remove();
    if (E.open && JSON.stringify(E.assembly?.instructions || null) !== opened) { refreshAll({ assemblyPoseOnly: true, skipAssemblySolve: true }); flash("✓ " + cadflowText("stepsCommand")); }
  }, { once: true });
  // The window is modal, but a mirrored part may still be building behind it.
  dialog.addEventListener("partschange", () => { parts = instructionParts(E.assembly); geometry = null; render(); });
  root.append(dialog);
  dialog.showModal();
  render();
}

function say(tag, text, className = "") {
  const node = el(tag, className);
  node.textContent = text;
  return node;
}

function printPages(html) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  document.body.append(frame);
  const page = frame.contentDocument;
  page.open();
  page.write(html);
  page.close();
  setTimeout(() => {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    catch (error) { flash(cadflowText("stepsNoPicture", { why: error.message || error }), 6000); }
    finally { setTimeout(() => frame.remove(), 1000); }
  }, 60);
}
