/* The start screen as a dialog: focus starts on the first choice and stays
   inside, Escape and the X keep the plan that is on screen, and "Open last
   save" only shows when there is one. What each choice does is applyStart in
   js/planner_chrome.js; the markup is #start-screen in index.html. */
import { activeEditor } from "./pro_shell.js";
import { canEditPlan, S } from "./state.js";
import { startMsg } from "./studio_shell/start_strings.js";
import { loadLocalProject } from "./core/project_store.js";

let backTo = null;

// An editor can open above a still-visible start screen between frames.
export function startHasKeyboard(screen) {
  return !screen.hidden && activeEditor() === "plan" && !document.querySelector("dialog[open]");
}

function focusables(screen) {
  return [...screen.querySelectorAll("button, input")].filter(b => !b.disabled && b.offsetParent !== null && getComputedStyle(b).visibility === "visible");
}

/* Called after the screen is shown. */
export function startScreenOpened(screen) {
  if (document.activeElement && document.activeElement !== document.body) backTo = document.activeElement;
  const viewer = !canEditPlan();
  const card = screen.querySelector(".start-card");
  card.querySelector(".start-viewer")?.remove();
  for (const btn of card.querySelectorAll("[data-start]:not([data-start=skip])")) btn.disabled = viewer;
  if (viewer) {
    const reason = document.createElement("p");
    reason.className = "start-viewer";
    reason.textContent = startMsg("viewer");
    card.prepend(reason);
  }
  if (document.body.matches(".studio, .st-phone")) return;
  const saved = screen.querySelector('[data-start="saved"]');
  if (saved) {
    saved.hidden = true;
    loadLocalProject().then(raw => { saved.hidden = !raw; }, () => {});
  }
  // at the first start the page is still covered by its loader, where nothing takes the focus: try again
  let tries = 60;
  const focusFirst = () => {
    if (!startHasKeyboard(screen) || screen.contains(document.activeElement)) return;
    focusables(screen).find(b => !b.matches(".start-x"))?.focus({ preventScroll: true });
    if (--tries && !screen.contains(document.activeElement)) setTimeout(focusFirst, 100);
  };
  requestAnimationFrame(focusFirst);
}

export function startScreenClosed() {
  if (backTo?.isConnected) backTo.focus({ preventScroll: true });
  backTo = null;
}

export function wireStartScreen(screen, dismiss) {
  // on the window, first: with the screen open no key may reach the plan behind it
  window.addEventListener("keydown", event => {
    if (!startHasKeyboard(screen) || !screen.offsetParent && getComputedStyle(screen).display === "none") return;
    if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); dismiss(); return; }
    event.stopImmediatePropagation();
    if (event.key === "Tab") {
      const all = focusables(screen), at = all.indexOf(document.activeElement);
      if (at < 0 || (event.shiftKey ? at === 0 : at === all.length - 1)) {
        event.preventDefault();
        (event.shiftKey ? all[all.length - 1] : all[0])?.focus();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      const editing = screen.contains(document.activeElement) && document.activeElement.matches("input, textarea");
      if (!editing || !/^[acvxz]$/i.test(event.key)) event.preventDefault();
    }
  }, true);
}
