/* Small controls shared by the tabs of the finish window (js/ui_finishes.js). */
export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  if (tag === "button") node.type = "button";
  return node;
}
export function select(options, value, label) {
  const row = el("label", "fin-field"), box = el("select");
  row.append(el("span", "", label), box);
  for (const [id, text] of options) box.append(new Option(text, id));
  box.value = value;
  if (box.selectedIndex < 0) box.selectedIndex = 0;
  return { row, box };
}
/* A row of buttons where one is on (segmented choice / tabs). */
export function choices(list, value, onPick, label, role) {
  const row = el("div", "fin-chips");
  row.setAttribute("role", role === "tab" ? "tablist" : "group");
  row.setAttribute("aria-label", label);
  const mark = (id) => { for (const b of row.children) {
    b.classList.toggle("on", b.dataset.id === id);
    b.setAttribute(role === "tab" ? "aria-selected" : "aria-pressed", String(b.dataset.id === id));
  } };
  for (const [id, text] of list) {
    const b = el("button", "fin-chip", text);
    b.dataset.id = id;
    if (role) b.setAttribute("role", role);
    b.onclick = () => { mark(id); onPick(id); };
    row.append(b);
  }
  mark(value);
  return row;
}
