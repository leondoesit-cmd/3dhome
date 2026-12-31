/* While a home is shared: a small sign in every header about the connection
   to the others. It says only what this copy knows: a guest hears back from
   the owner; the owner is not told what each guest has received. Nothing
   shows for a home of your own. */
import { getLang, onLangChange } from "../i18n.js";
import { isHome } from "../net.js";
import { el, icon } from "./panel.js";

const SIGNS = {
  refused: ["ph-warning-circle", ["Change refused", "שינוי נדחה"],
    ["The owner did not accept a change. Check the plan before continuing.", "בעלי הבית דחו שינוי. בדקו את התוכנית לפני שתמשיכו."]],
  owner: ["ph-users", ["Sharing is on", "השיתוף פעיל"], ["Others can see this home while you work.", "אחרים רואים את הבית הזה בזמן שעובדים עליו."]],
  synced: ["ph-check-circle", ["Changes received", "השינויים התקבלו"], ["The owner of this home has all your changes.", "כל השינויים שלך התקבלו אצל בעלי הבית."]],
  pending: ["ph-paper-plane-tilt", ["Sending changes…", "השינויים נשלחים…"], ["Changes on their way to the owner: ", "שינויים בדרך אל בעלי הבית: "]],
  resyncing: ["ph-arrows-clockwise", ["Updating…", "מתעדכן…"], ["Getting the latest version. Editing waits for a moment.", "מביא את הגרסה האחרונה. העריכה ממתינה לרגע."]],
  offline: ["ph-wifi-slash", ["Not connected", "אין חיבור"], ["Your changes are not reaching the others right now.", "כרגע השינויים שלך לא מגיעים לאחרים."]],
};
const SLOW = 700; // an ordinary edit is confirmed sooner; it need not blink

/* What the sign shows for a state: null hides it. */
export function syncBadge(status, pending, lang, owner = false, refused = false) {
  const sign = SIGNS[status === "synced" && owner ? "owner" : status === "synced" && refused ? "refused" : status];
  if (!sign) return null;
  const at = lang === "he" ? 1 : 0;
  return { status, glyph: sign[0], text: sign[1][at], hint: sign[2][at] + (status === "pending" ? pending : "") };
}

function badgeIn(parent, before) {
  let badge = parent.querySelector(":scope > .st-sync");
  if (!badge) {
    badge = el("span", "st-sync");
    parent.insertBefore(badge, before);
  }
  return badge;
}

export function initSyncBadge(state) {
  const spoken = el("span", "st-sync-spoken");
  spoken.setAttribute("role", "status");
  document.body.append(spoken);
  let shown = "alone", timer = 0;
  function draw() {
    clearTimeout(timer);
    timer = 0;
    const next = syncBadge(state.status, state.pending, getLang(), isHome(), state.refused);
    if (next) {
      for (const share of document.querySelectorAll(".ps-share")) badgeIn(share.parentNode, share);
      for (const hist of document.querySelectorAll(".ps-head .ps-head-hist")) badgeIn(hist, hist.firstChild);
      const phone = document.getElementById("psPhoneHead");
      if (phone) badgeIn(phone, phone.querySelector("[data-ph='undo']"));
    }
    for (const badge of document.querySelectorAll(".st-sync")) {
      badge.hidden = !next;
      if (!next) continue;
      badge.dataset.state = next.status;
      badge.title = next.hint;
      badge.setAttribute("role", "img");
      badge.setAttribute("aria-label", next.text + ". " + next.hint);
      badge.replaceChildren(icon(next.glyph), el("span", "", next.text));
    }
    // routine sending is not read aloud; losing and regaining touch is
    const status = state.status === "synced" && state.refused && !isHome() ? "refused" : state.status;
    const lost = s => s === "offline" || s === "resyncing" || s === "refused";
    if (!next) spoken.textContent = "";
    else if (status !== shown && (lost(status) || lost(shown))) spoken.textContent = next.text;
    shown = status;
  }
  state.addEventListener("change", () => {
    if (state.status !== "pending") draw();
    else if (!timer) timer = setTimeout(draw, SLOW);
  });
  window.addEventListener("editor-ready", draw);
  window.addEventListener("planner-phone-head", draw);
  onLangChange(draw);
  draw();
}
