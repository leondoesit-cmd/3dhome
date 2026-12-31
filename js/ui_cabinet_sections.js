/* Jumping to one design tool inside the designer's panes. The ribbon and the
   command search press these buttons (cab:go:<name>); they open the right pane
   and bring the section into view, or say what has to be there first. */
import { desT } from "./cabinet_design_strings.js";
import { E, api, el, sp } from "./ui_cabinet_ctx.js";

const PANE = { handles: "hw", trim: "look", grain: "look", boards: "look", rules: "site", walls: "site", slope: "site", appliance: "insp", hob: "insp", multi: "insp" };

function go(name) {
  if (!sp()) return false;
  if (api.setLevel && E.level === "technical") api.setLevel("composition");
  api.setTab(PANE[name], false);
  const pane = E.host.querySelector('[data-pane="' + PANE[name] + '"]');
  if (name === "multi") {
    const b = pane.querySelector('[data-des="multi"]');
    if (b) { b.click(); return true; }
  }
  const target = pane.querySelector('[data-sec="' + name + '"]');
  if (!target) {
    // the type list has the way in: show all of it, not just the usual five
    if (name === "appliance" && E.sel?.sec != null) { E.allTypes = true; api.fillInspector(); pane.scrollIntoView({ block: "start" }); }
    api.flashHint(desT("go_" + name));
    return false;
  }
  target.scrollIntoView({ block: "start" });
  (target.matches("h5") ? target.nextElementSibling : target)?.querySelector("input, select, button")?.focus({ preventScroll: true });
  return true;
}
export function mountSections() {
  const box = el("div", "", '<button data-go="handles"></button><button data-go="trim"></button><button data-go="grain"></button><button data-go="boards"></button>' +
    '<button data-go="rules"></button><button data-go="walls"></button><button data-go="slope"></button>' +
    '<button data-go="appliance"></button><button data-go="hob"></button><button data-go="multi"></button>');
  box.hidden = true;
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    b.dataset.pane = PANE[b.dataset.go];
    b.dataset.started = String(go(b.dataset.go));
  });
  E.host.appendChild(box);
}
