/* One picture in the Video Studio's strip: choose it, move it, remove it. */
import { videoWord } from "../video_studio_strings.js";

const CARD = ".video-studio-frame-card";

function iconButton(icon, label, run) {
  const button = document.createElement("button");
  button.type = "button";
  button.innerHTML = '<i class="ph ph-' + icon + '" aria-hidden="true"></i>';
  button.title = label;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", run);
  return button;
}

/* The first picture cannot go earlier, nor the last one later. */
function markEnds(strip) {
  const cards = strip.querySelectorAll(CARD);
  cards.forEach((card, i) => {
    card.querySelector('[data-do="earlier"]').disabled = i === 0;
    card.querySelector('[data-do="later"]').disabled = i === cards.length - 1;
  });
}

/* Every change redraws the strip, so the keyboard's place is put back. */
function focusOn(strip, index, what) {
  const cards = strip.querySelectorAll(CARD);
  const card = cards[Math.min(index, cards.length - 1)];
  const button = card?.querySelector('[data-do="' + what + '"]');
  (button?.disabled ? card.querySelector('[data-do="pick"]') : button)?.focus();
}

export function markCurrentFrame(strip, index) {
  strip.querySelectorAll(CARD).forEach((card, i) => {
    card.classList.toggle("active", i === index);
    card.querySelector('[data-do="pick"]').setAttribute("aria-pressed", String(i === index));
  });
}

export function appendFrameCard(strip, studio, frame, idx) {
  const label = videoWord("frame", { n: idx + 1, name: frame.label || "" });
  const card = document.createElement("div");
  card.className = "video-studio-frame-card";
  card.dataset.index = String(idx);

  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "video-studio-frame-pick";
  pick.setAttribute("aria-label", label);
  const thumb = document.createElement("img");
  thumb.src = frame.src;
  thumb.alt = "";
  pick.appendChild(thumb);
  pick.addEventListener("click", () => studio.goToFrame(idx));

  const badge = document.createElement("span");
  badge.className = "video-studio-frame-badge";
  badge.textContent = String(idx + 1);

  const name = document.createElement("small");
  name.textContent = name.title = frame.label;

  const actions = document.createElement("div");
  actions.className = "video-studio-frame-actions";
  const move = (step, what) => () => {
    studio.moveFrame(idx, idx + step);
    focusOn(strip, idx + step, what);
  };
  const buttons = {
    earlier: iconButton("caret-left", videoWord("earlier", { frame: label }), move(-1, "earlier")),
    later: iconButton("caret-right", videoWord("later", { frame: label }), move(1, "later")),
    remove: iconButton("trash", videoWord("remove", { frame: label }), () => {
      studio.removeFrame(idx);
      focusOn(strip, idx, "remove");
    }),
  };
  pick.dataset.do = "pick";
  for (const [what, button] of Object.entries(buttons)) {
    button.dataset.do = what;
    actions.appendChild(button);
  }

  card.append(pick, badge, name, actions);
  strip.appendChild(card);
  markEnds(strip);
  markCurrentFrame(strip, studio.currentIndex);
}
