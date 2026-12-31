/* The card over an empty canvas: which plane to draw the first sketch on, or
   a file to open; an empty assembly gets its first part instead of planes.
   js/modeler/welcome_coach.js (syncEmptyStart) shows and hides it, and
   js/modeler/ribbon_panels.js answers its buttons. */
import { copyText, firstPartHint, firstPartTitle } from "./assembly_copy_text.js";

// each plane as it stands in the view: lying flat, facing left, facing right
const SHAPES = { top: "M12 7l9 5-9 5-9-5z", front: "M6 5l12 5v9L6 14z", right: "M18 5L6 10v9l12-5z" };
const PLANES = { top: () => copyText("Top", "עליון"), front: () => copyText("Front", "חזית"), right: () => copyText("Right", "ימין") };

export const emptyStartQuestion = (assembly) => assembly ? firstPartHint() : copyText("Draw on which plane?", "על איזה מישור לשרטט?");

/* The card's inside. `t` is the editor's dictionary. */
export function emptyStartMarkup(t) {
  return '<b class="md-empty-q">' + emptyStartQuestion(false) + "</b>" +
    Object.keys(SHAPES).map((plane) => '<button type="button" data-origin-plane="' + plane + '" title="' + t("view_" + plane) + '">' +
      '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="' + SHAPES[plane] + '"/></svg><span>' + PLANES[plane]() + "</span></button>").join("") +
    '<button type="button" data-first-part><i class="ph ph-pencil-simple" aria-hidden="true"></i><span>' + firstPartTitle() + "</span></button>" +
    '<button type="button" data-open-file><i class="ph ph-folder-open" aria-hidden="true"></i><span>' + t("welcomeOpen") + "</span></button>";
}
