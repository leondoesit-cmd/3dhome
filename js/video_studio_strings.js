/* Video Studio's own texts, English and Hebrew. */
import { getLang } from "./i18n.js";

const S = {
  upload: ["Upload pictures", "העלאת תמונות"],
  scrub: ["Position in the film", "מיקום בסרט"],
  speed: ["Playback speed", "מהירות ניגון"],
  transition: ["Transition between pictures", "מעבר בין תמונות"],
  repeat: ["Repeat", "חזרה"],
  once: ["Play once", "ניגון פעם אחת"],
  frame: ["Picture {n}: {name}", "תמונה {n}: {name}"],
  earlier: ["Move earlier · {frame}", "הקדמה · {frame}"],
  later: ["Move later · {frame}", "דחייה · {frame}"],
  remove: ["Remove · {frame}", "הסרה · {frame}"],
};

export function videoWord(key, values = {}) {
  return S[key][getLang() === "he" ? 1 : 0].replace(/\{(\w+)\}/g, (_, name) => values[name] ?? "");
}

export const uploadPictures = () => videoWord("upload");
