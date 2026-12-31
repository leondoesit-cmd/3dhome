function isTextInput(element) {
  return !!element && (/^(INPUT|SELECT|TEXTAREA)$/i.test(element.tagName) || element.isContentEditable);
}

export function plannerOwnsShortcut(event, activeElement) {
  return !event.defaultPrevented && !event.isComposing && !event.getModifierState?.("AltGraph") &&
    !isTextInput(event.target) && !isTextInput(activeElement);
}

export function plannerShortcutKey(event) {
  if (typeof event.key !== "string") return "";
  const { key, code } = event;
  // Hebrew letters and the two punctuation keys on the Hebrew letter row.
  // Latin layouts keep their event.key mappings, including layouts with moved letters.
  const hebrew = /^[\u05d0-\u05ea]$/.test(key) || (key === "'" && code === "KeyW") || (key === "/" && code === "KeyQ");
  return hebrew && /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : key;
}

/* After a size is entered the cursor stays in its field. Ctrl+Z there takes the
   change back, as anywhere else; only text still being typed is the field's own. */
export function wireFieldUndo(panel, step) {
  let typing = null;
  const done = () => { typing = null; };
  panel.addEventListener("input", event => { typing = event.target; }, true);
  panel.addEventListener("change", done, true);
  panel.addEventListener("focusout", done, true);
  panel.addEventListener("keydown", event => {
    const key = plannerShortcutKey(event).toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== "z" && key !== "y")) return;
    if (event.defaultPrevented || !isTextInput(event.target) || typing === event.target) return;
    event.preventDefault();
    event.stopPropagation();
    event.target.blur?.(); // a focused field would keep showing the old value
    step(key === "y" || event.shiftKey ? "redo" : "undo");
  });
}
