/* A date or time as the app's language writes it: "26.12.2026, 16:25" in Hebrew
   whatever the computer is set to, kept whole beside text of either direction. */
import { getLang } from "./i18n.js";

export function dateText(value, style = { dateStyle: "short", timeStyle: "short" }) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return "\u2068" + new Intl.DateTimeFormat(getLang() === "he" ? "he-IL" : undefined, style).format(date) + "\u2069";
}
