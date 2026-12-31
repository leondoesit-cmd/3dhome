/* Planner entry points for the optional Cabinet Designer. */
import { onLangChange, t } from "./i18n.js";
import { S } from "./state.js";
import { T, btn, el } from "./ui_cabinet_ctx.js";
import { isCabinetItem } from "./build3d_input.js";
import { proToast, registerEditor } from "./pro_shell.js";

let pending = null, initialized = false;
export function loadCabinet() {
  return pending ||= import("./ui_cabinet.js").catch(error => {
    pending = null;
    throw error;
  });
}

export function cabinetLoadFailed(error) {
  console.error("Cabinet Designer failed to load", error);
  proToast(t("f_loadFail"));
  return false;
}

export async function openSelectedCabinet() {
  const item = S.sel?.kind === "item" && S.sel.ref;
  if (!item) return false;
  const editor = await loadCabinet();
  if (S.sel?.ref !== item || !S.items.includes(item)) return false;
  editor.openCabinet(item);
  return editor.isCabinetOpen();
}

export function initCabinetUI() {
  if (initialized) return;
  initialized = true;
  // "design this cabinet" on the item inspector — enabled for any piece, since
  // converting a plain wardrobe into a modular one is the usual way in
  var host = document.getElementById("itemProps");
  if (host) {
    var rowEl = el("div", "btn-row");
    var b = btn('<i class="ph ph-lockers"></i> <span>' + T("title") + "</span>", function () {
      openSelectedCabinet().catch(cabinetLoadFailed);
    }, "btn-accent");
    b.id = "cabDesignBtn";
    b.style.width = "100%";
    rowEl.appendChild(b);
    // the main action for casework; on a sofa it is only possible, so it steps back
    window.addEventListener("planner-selection", function () {
      b.classList.toggle("btn-accent", S.sel?.kind === "item" && isCabinetItem(S.sel.ref));
    });
    onLangChange(function () {
      b.querySelector("span").textContent = T("title");
    });
    // sit right under the size fields rather than at the very bottom
    var anchor = document.getElementById("i_variant_box");
    if (anchor && anchor.parentNode === host) host.insertBefore(rowEl, anchor.nextSibling);
    else host.appendChild(rowEl);
  }

  /* And the other way in: a cabinet that starts as nothing. The library panel
     is where a new piece comes from, so the button lives beside the model
     editor's — it drops a fresh unit in the plan and opens it free-form and
     empty, with no type and nothing inside. */
  var lib = document.querySelector(".furn-panel") || document.querySelector(".furn-wrap");
  if (lib) {
    var nb = btn('<i class="ph ph-selection-plus"></i> <span>' + T("newCab") + "</span>", function () {
      loadCabinet().then(editor => editor.newCabinet()).catch(cabinetLoadFailed);
    }, "");
    nb.id = "cabNewBtn";
    nb.style.width = "100%";
    nb.style.marginTop = "5px";
    lib.appendChild(nb);
    onLangChange(function () {
      nb.querySelector("span").textContent = T("newCab");
    });
  }
}

registerEditor("cab", {
  open: () => loadCabinet().then(editor => editor.openCabinetEditor()).catch(cabinetLoadFailed),
});
