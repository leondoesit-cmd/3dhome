/* After a wall drag that a fixed dimension no longer agrees with: what the
   app kept, what else would have to move, and the choice. The wider move is
   drawn on the plan (js/plan2d/overlays.js drawWallEditPreview) before it is
   accepted; the decision itself is js/wall_edit_proposal.js. */
import { uiDir } from "../text_dir.js";
import { S } from "../state.js";
import { getLang, onLangChange } from "../i18n.js";
import { onAfterRender, render2D } from "../plan2d.js";
import { fmtMovement } from "../display_units.js";
import { flash } from "../ui.js";
import { gameActive, placeStrip } from "./selection_bar.js";
import { el } from "./panel.js";
import { wallCardFacts, wallCardWords } from "./wall_card_text.js";

let wallCard = null, shown = null, shownLang = "";

export function wallCardOpen() {
  return !!S.wallEditProposal?.local && document.body.matches(".studio, .st-phone") && !gameActive();
}

function cardButton(label, action, primary) {
  const b = el("button", primary ? "primary" : "", label);
  b.type = "button";
  b.addEventListener("click", () => {
    const proposal = S.wallEditProposal;
    if (proposal && proposal[action]() === false) flash(wallCardWords().stale);
    render2D();
  });
  return b;
}

function refresh() {
  const proposal = wallCardOpen() ? S.wallEditProposal : null;
  if (!proposal) { if (wallCard) wallCard.hidden = true; shown = null; return; }
  if (!wallCard) {
    wallCard = el("section", "st-next st-wall-card");
    wallCard.id = "st-wall-card";
    document.getElementById("center-canvas").append(wallCard);
  }
  wallCard.hidden = !placeStrip(wallCard);
  if (shown === proposal && shownLang === getLang()) return;
  shown = proposal;
  shownLang = getLang();
  wallCard.dir = uiDir(shownLang);
  const facts = wallCardFacts(proposal), words = wallCardWords(facts, fmtMovement);
  const text = el("div", "st-next-text"), row = el("div", "st-next-actions");
  text.setAttribute("role", "status");
  text.append(el("strong", "", words.title), el("span", "", words.detail));
  row.append(cardButton(words.keep, "keepLocal", true));
  if (facts.canMove) row.append(cardButton(words.wide, "accept"));
  row.append(cardButton(words.undo, "cancel"));
  wallCard.setAttribute("aria-label", words.title);
  wallCard.replaceChildren(text, row);
}

export function initWallCard() {
  onAfterRender(refresh);
  onLangChange(refresh);
  window.addEventListener("resize", refresh);
}
