/* The CAD editor's header, split out of js/pro_ribbon.js. It shares the
   editor's state through live imports from ../pro_ribbon.js. */
import { relocate } from "../pro_compact.js";
import { aiStatusHTML, fitCommandBar, wireShell } from "../pro_shell.js";
import {
  M, PLANNER_BAR_OBSTACLES, isMac, openEveryPanel, placeDesk, headerParts,
} from "../pro_ribbon.js";

/* In this layout the model's view list is a column of icons: each button
   keeps its name as a tooltip and an accessible name. */
function nameViewButtons(views) {
  if (!views || views._psNamed) return;
  views._psNamed = true;
  views.querySelectorAll("button").forEach(function (b) {
    var span = b.querySelector("span"), name = span ? span.textContent.trim() : "";
    if (!name) return;
    if (!b.getAttribute("aria-label")) b.setAttribute("aria-label", name);
    if (!b.hasAttribute("data-tip") && !b.title) b.title = name;
  });
}
/* The planner's bottom bar, as the model editor's: under the views, the
   AI / Cmd bar (with All commands, in place of the ribbon's Every command
   pill) and then the CAD status line (snaps, ortho, grid, the AI chip). The
   views shrink to make room, so the bar covers nothing — in 2D, 3D or split.
   Both pieces go home on a phone, a fold or the classic layout. */
function placePlanBar(on) {
  var canvas = document.getElementById("center-canvas");
  if (!canvas) return;
  var dock = document.getElementById("psPlanBar");
  var bar = canvas.querySelector('.ps-cmdbar[data-ps-bar="plan"]'), status = document.getElementById("cad-status");
  if (!on) {
    // only what this bar holds: on a phone the ask panel borrows the same bar
    if (dock && bar && bar.parentElement === dock) relocate(bar, null);
    if (dock && status && status.parentElement === dock) relocate(status, null);
    if (dock && !dock.hidden) dock.hidden = true;
    // Only mutate classes when set: the body observer runs placeDesk again.
    if (document.body.classList.contains("ps-plan-docked")) document.body.classList.remove("ps-plan-docked");
    return;
  }
  if (!dock) {
    dock = document.createElement("div");
    dock.id = "psPlanBar";
    dock.className = "ps-plan-bar";
    canvas.appendChild(dock);
  }
  if (dock.hidden) dock.hidden = false;
  if (dock !== canvas.lastElementChild) canvas.appendChild(dock);
  addAllCommands(bar, "plan");
  relocate(bar, dock);
  relocate(status, dock);
  if (!document.body.classList.contains("ps-plan-docked")) document.body.classList.add("ps-plan-docked");
}
function labelAllCommands(b) {
  b.setAttribute("aria-label", M("allCmds"));
  b.title = M("allCmds") + " (" + (isMac() ? "⌘K" : "Ctrl K") + ")";
  b.querySelector("span").textContent = M("allCmds");
}
function addAllCommands(bar, editor) {
  if (!bar || bar.querySelector(".ps-allcmds")) return;
  var b = document.createElement("button");
  b.type = "button";
  b.className = "ps-allcmds";
  b.innerHTML = '<i class="ph ph-squares-four" aria-hidden="true"></i><span></span>';
  labelAllCommands(b);
  b.addEventListener("click", function () { openEveryPanel(editor); });
  bar.querySelector(".ps-modes").after(b);
}

function mountProHeader() {
  var top = document.getElementById("topbar");
  if (!top || !headerParts) return;
  // a rebuilt header (language change) brings its own: drop the old ones
  top.querySelectorAll("[data-ps-moved]").forEach(function (n) { n.remove(); });
  var start = top.querySelector(".tb-start") || top, end = top.querySelector(".tb-end") || top;
  [".ps-project", ".pr-editors"].forEach(function (sel) {
    var n = headerParts.querySelector(sel);
    if (n) { n.setAttribute("data-ps-moved", ""); start.appendChild(n); }
  });
  var actions = headerParts.querySelector(".ps-actions");
  if (actions) { actions.setAttribute("data-ps-moved", ""); end.appendChild(actions); }
  // the loose icon buttons the header drops stay one click away in More
  // the dropdown portals its menu to <body> the first time it is wired
  var menu = top.querySelector("#moreMenu .dropdown-menu") ||
    Array.prototype.find.call(document.querySelectorAll("body > .dropdown-menu"), function (m) { return m._dd && m._dd.id === "moreMenu"; });
  if (menu) {
    menu.querySelectorAll(".ps-more-item").forEach(function (n) { n.remove(); });
    ["btn_settings", "langBtn", "shortcutsBtn", "plannerTutorialBtn", "videoStudioBtn"].forEach(function (id) {
      var src = document.getElementById(id);
      if (!src) return;
      var item = document.createElement("button");
      item.type = "button";
      item.className = "ps-more-item";
      item.dataset.source = id;
      item.setAttribute("role", "menuitem");
      var icon = src.querySelector("i");
      item.innerHTML = (icon ? icon.outerHTML : "") + "<span></span>";
      var label = function () { return src.getAttribute("title") || src.getAttribute("aria-label") || id; };
      item.querySelector("span").textContent = label();
      item.addEventListener("click", function () {
        src.click();
        // the language button names what they switch to next
        setTimeout(function () { item.querySelector("span").textContent = label(); }, 0);
      });
      menu.appendChild(item);
    });
  }
  wireShell(top, "plan");
  placeDesk();
}

function fitPlannerBar() {
  var canvas = document.getElementById("center-canvas");
  var bar = canvas && canvas.querySelector(":scope > .ps-cmdbar");
  // docked in the bottom bar (placePlanBar), nothing floats to fit around
  if (!bar) { if (canvas) canvas.style.removeProperty("--ps-bar-clear"); return; }
  fitCommandBar(bar, canvas, PLANNER_BAR_OBSTACLES);
  /* The hints float centred at the bottom too: they stand clear of wherever
     the bar ended up (css reads --ps-bar-clear). */
  var hr = canvas.getBoundingClientRect(), br = bar.getBoundingClientRect();
  if (br.height > 0) canvas.style.setProperty("--ps-bar-clear", Math.round(hr.bottom - br.top + 8) + "px");
  else canvas.style.removeProperty("--ps-bar-clear");
}
function mountStatusChip(tries) {
  var bar = document.getElementById("cad-status");
  if (!bar) { if (tries < 40) setTimeout(function () { mountStatusChip(tries + 1); }, 100); return; }
  if (!bar.querySelector(".ps-ai-status")) bar.insertAdjacentHTML("beforeend", aiStatusHTML());
  wireShell(bar, "plan");
}

export {
  addAllCommands, fitPlannerBar, labelAllCommands, mountProHeader,
  mountStatusChip, nameViewButtons, placePlanBar,
};
