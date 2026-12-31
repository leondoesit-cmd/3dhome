/* A project the user has not named yet shows its default name in their language;
   the file keeps the one default, so a name they typed is never translated. */
import { getLang } from "./i18n.js";

export const DEFAULT_PROJECT_NAME = "Home project";
export function projectTitle(workspace) {
  const name = workspace?.name || DEFAULT_PROJECT_NAME;
  return name === DEFAULT_PROJECT_NAME && getLang() === "he" ? "פרויקט הבית" : name;
}
