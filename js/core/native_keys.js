/* Keys that belong to the focused control, not to an editor's one-letter
   shortcuts: a list takes every plain key (it types to find), and a button
   reached from the keyboard takes Space and Enter. A button that a mouse press
   left focused gives them up, so Space over the canvas still opens the views. */
export function controlTakesKey(control, key) {
  if (!control || typeof key !== "string") return false;
  if (control.tagName === "SELECT") return key.length === 1 || key === "Enter";
  if (key !== " " && key !== "Enter") return false;
  if (!control.matches?.('button, summary, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="treeitem"]')) return false;
  return control.matches(":focus-visible") || !!control.closest('[role="dialog"], [role="menu"]');
}
