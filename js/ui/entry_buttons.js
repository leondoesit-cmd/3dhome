/* The buttons of the typed-size card (js/cad_hud.js): what the size is measured
   on, and Create / Cancel, so a typed size never depends on finding Enter. */
import { t } from "../i18n.js";

const LABEL = { rect: "room_new_ok", slabvoid: "entry_cut", wall: "tool_wall" };

function button(id, onclick) {
  const b = document.createElement("button");
  b.type = "button";
  if (id) b.id = id;
  b.onclick = onclick;
  return b;
}

/* `centre()` reads the choice, `choose(centre)` changes it. The size card's own
   pair has ids; a second pair on the page (the start screen) goes without. */
export function basisChoice({ centre, choose, ids = ["cadRectInside", "cadRectBasis"] }) {
  const el = document.createElement("span");
  el.className = "cad-e-basis";
  el.hidden = true;
  el.setAttribute("role", "group");
  const inside = button(ids[0], () => choose(false)), middle = button(ids[1], () => choose(true));
  el.append(inside, middle);
  return {
    el, buttons: [inside, middle],
    sync() {
      el.setAttribute("aria-label", t("rect_basis"));
      inside.textContent = t("rect_inside");
      middle.textContent = t("rect_centre");
      inside.setAttribute("aria-pressed", String(!centre()));
      middle.setAttribute("aria-pressed", String(centre()));
    }
  };
}

export function entryActions({ accept, cancel }) {
  const el = document.createElement("span");
  el.className = "cad-e-act";
  const no = button("cadEntryCancel", cancel), yes = button("cadEntryAccept", accept);
  yes.className = "btn-accent";
  el.append(no, yes);
  return {
    el, buttons: [no, yes],
    sync(tool, ready) {
      yes.hidden = !LABEL[tool];
      if (!yes.hidden) yes.textContent = t(LABEL[tool]);
      yes.disabled = !ready;
      no.textContent = t("cancel");
    }
  };
}
