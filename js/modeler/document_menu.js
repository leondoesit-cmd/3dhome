/* The open document as a file: its name, a new one, one from disk. The new
   layout's Project menu and first Save use these. */
import { E, requestDocumentType } from "../modeler.js";
import { t } from "../modeler_strings.js";
import { getLang } from "../i18n.js";
import { proForm } from "../pro_dialog.js";
import { newModel } from "./editor_forms.js";

const WORDS = {
  rename: ["Rename", "שינוי שם"],
  saveTitle: ["Save to library", "שמירה לספרייה"],
  save: ["Save", "שמירה"],
  hint: ["The name appears in the library, in drawings and in parts lists.", "השם מופיע בספרייה, בשרטוטים וברשימות החלקים."],
  empty: ["Write a name.", "כתבו שם."],
};
const word = key => WORDS[key][getLang() === "he" ? 1 : 0];
const openDocument = () => (E.docType === "assembly" ? E.assembly : E.def);

export const documentTitle = () => openDocument()?.name || t("newModel");

/* Still called what the editor called it. */
export function unnamed(name) {
  return !name || [t("newModel"), t("newAssembly")].includes(name);
}

function askName(title, submit, done) {
  const current = documentTitle();
  const ui = proForm({ id: "mdNameForm", editsPlan: false, title, submit, hint: word("hint"),
    fields: [{ key: "name", label: t("name"), text: true, value: unnamed(current) ? "" : current }] }, ({ name }) => {
    if (!name.trim()) return word("empty");
    // through the Settings field, so it is one undo step like typing there
    const input = document.getElementById("mdName");
    input.value = name.trim();
    input.dispatchEvent(new Event("change", { bubbles: true }));
    done?.();
  });
  ui.dialog.querySelector("input")?.select();
}

export const renameDocument = () => askName(word("rename"), word("rename"));
export const nameThenSave = save => askName(word("saveTitle"), word("save"), save);

export async function newDocument(type) {
  if (E.docType !== type) await requestDocumentType(type);
  if (E.docType === type) await newModel();
}
