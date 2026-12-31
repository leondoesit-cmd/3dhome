/* Strings for Photo mode's panel, saved camera views, the real sun and lamp
   ratings, English and Hebrew side by side. Kept out of js/i18n/*.js, which
   are frozen at their size by the structure gate. */
import { getLang } from "./i18n.js";

const S = {
  // Photo mode panel
  title: ["Photo mode", "מצב צילום"],
  secPicture: ["Picture", "תמונה"],
  secLight: ["Light", "תאורה"],
  secLens: ["Camera lens", "עדשת המצלמה"],
  secColour: ["Color and finish", "צבע וגימור"],
  secFile: ["File", "קובץ"],
  more: ["More settings", "הגדרות נוספות"],
  size: ["Resolution", "רזולוציה"],
  shape: ["Shape", "יחס תמונה"],
  samples: ["Samples", "דגימות"],
  samplesTip: ["More samples take longer and leave less noise", "יותר דגימות נמשכות זמן רב יותר ומשאירות פחות רעש"],
  brightness: ["Brightness", "בהירות"],
  look: ["Look", "מראה"],
  denoise: ["Noise removal", "ניקוי רעש"],
  hour: ["Time of day", "שעה ביום"],
  save: ["Save", "שמירה"],
  saveTip: ["Save the finished photo to a file", "שמירת התמונה המוכנה לקובץ"],
  previewNote: ["Preview of the framing. Press “Render photo” for the finished picture.", "תצוגה מקדימה של המסגור. לחצו על ”צור תמונה“ לקבלת התמונה המוכנה."],
  ready: ["Ready to render", "מוכן לרינדור"],
  noPhoto: ["Render a photo first", "יש ליצור תמונה תחילה"],
  stale: ["Setting changed. Render again to apply it.", "ההגדרה השתנתה. צרו את התמונה מחדש כדי להחיל אותה."],
  saveFailed: ["The photo could not be saved: {msg}", "לא ניתן לשמור את התמונה: {msg}"],
  // white balance
  balance: ["White balance", "איזון לבן"],
  balanceScene: ["As in the 3D view", "כמו בתצוגת ה־3D"],
  balanceAuto: ["Auto", "אוטומטי"],
  balanceKelvin: ["Set temperature", "לפי טמפרטורה"],
  kelvin: ["Temperature (K)", "טמפרטורה (K)"],
  balanceTip: ["The color temperature that should look white. Lower makes the photo cooler.", "טמפרטורת הצבע שתיראה לבנה. ערך נמוך יותר מקרר את התמונה."],
  // depth of field
  focal: ["Lens (mm)", "עדשה (מ״מ)"],
  aperture: ["Background blur", "טשטוש רקע"],
  apertureOff: ["Off, all sharp", "כבוי, הכול חד"],
  focus: ["Focus distance", "מרחק מיקוד"],
  focusAuto: ["Center of the frame", "מרכז התמונה"],
  focusHint: ["Click the picture to focus on that spot.", "לחצו על התמונה כדי למקד באותה נקודה."],
  focusReset: ["Focus on the center", "מיקוד במרכז"],
  focusSet: ["Focus set to {d}", "המיקוד נקבע ל־{d}"],
  focusNone: ["Nothing to focus on there", "אין שם משטח למיקוד"],
  // file
  format: ["Save as", "שמירה בתור"],
  png8: ["PNG", "PNG"],
  png16: ["PNG, 16-bit", "PNG, ‏16 ביט"],
  transparent: ["Transparent background", "רקע שקוף"],
  transparentTip: ["Sky, ground and studio backdrop are left out of the photo", "השמיים, הקרקע ורקע הסטודיו לא ייכללו בתמונה"],
  // saved views
  views: ["Saved views", "מבטים שמורים"],
  viewsButton: ["Views", "מבטים"],
  viewSave: ["Save this view", "שמירת המבט הנוכחי"],
  viewName: ["View {n}", "מבט {n}"],
  viewNone: ["No saved views yet. Frame the 3D view and save it to come back to it later.", "אין עדיין מבטים שמורים. מסגרו את תצוגת ה־3D ושמרו אותה כדי לחזור אליה."],
  viewGo: ["Go to {name}", "מעבר אל {name}"],
  viewRename: ["Rename", "שינוי שם"],
  viewUpdate: ["Replace with the current view", "החלפה במבט הנוכחי"],
  viewDelete: ["Delete", "מחיקה"],
  viewSaved: ["Saved “{name}”", "”{name}“ נשמר"],
  viewUpdated: ["“{name}” now shows the current view", "”{name}“ מציג כעת את המבט הנוכחי"],
  viewDeleted: ["Deleted “{name}”", "”{name}“ נמחק"],
  viewFull: ["This project already holds the most views it can.", "הפרויקט כבר מכיל את מספר המבטים המרבי."],
  viewWalk: ["Walk", "סיור"],
  viewOrbit: ["Orbit", "מבט־על"],
  viewPick: ["Include {name} in the batch", "הכללת {name} באצווה"],
  // batch
  batchRun: ["Render {n} views", "רינדור {n} מבטים"],
  batchOne: ["Render 1 view", "רינדור מבט אחד"],
  batchNote: ["Renders the ticked views one after another with these settings, then downloads them.", "מרנדר את המבטים המסומנים בזה אחר זה בהגדרות אלה, ואז מוריד אותם."],
  batchCancel: ["Stop the batch", "עצירת האצווה"],
  batchAt: ["{i} of {n}: {name}", "{i} מתוך {n}: {name}"],
  batchDone: ["Downloaded {n} photos", "הורדו {n} תמונות"],
  batchDoneOne: ["Downloaded 1 photo", "הורדה תמונה אחת"],
  batchPartial: ["Downloaded {n} photos; {bad} could not be rendered", "הורדו {n} תמונות; {bad} לא רונדרו"],
  batchNothing: ["No photo was finished", "אף תמונה לא הושלמה"],
  // real sun
  sunReal: ["Real sun for a place and date", "שמש אמיתית לפי מקום ותאריך"],
  sunCity: ["City", "עיר"],
  sunCityPick: ["Choose a city…", "בחרו עיר…"],
  sunLat: ["Latitude", "קו רוחב"],
  sunLon: ["Longitude", "קו אורך"],
  sunDate: ["Date", "תאריך"],
  sunZone: ["Clock", "שעון"],
  sunSite: ["Using the project's site location", "לפי מיקום האתר של הפרויקט"],
  sunUseSite: ["Use the site location", "שימוש במיקום האתר"],
  sunNoPlace: ["Choose a city or enter coordinates.", "בחרו עיר או הזינו קואורדינטות."],
  sunHigh: ["Sun {el}° high, from {dir}", "השמש בגובה {el}°, מכיוון {dir}"],
  sunLow: ["The sun is below the horizon", "השמש מתחת לאופק"],
  sunTimes: ["Sunrise {rise}, sunset {set}", "זריחה {rise}, שקיעה {set}"],
  sunUp: ["The sun does not set on this date", "השמש אינה שוקעת בתאריך זה"],
  sunDown: ["The sun does not rise on this date", "השמש אינה זורחת בתאריך זה"],
  // lamps
  bulbPreset: ["Bulb preset", "נורה מוכנה"],
  bulbPick: ["Custom", "מותאם אישית"],
  bulbAll: ["All {n} bulbs", "כל {n} הנורות"],
  bulbWhite: ["White, set temperature", "לבן לפי טמפרטורה"],
  kelvinLamp: ["Color temperature (K)", "טמפרטורת צבע (K)"],
  lumens: ["Light output (lm)", "שטף אור (לומן)"],
  lumensTip: ["Lumens printed on the bulb's box. Empty uses the fixture's own rating.", "הלומן הרשום על אריזת הנורה. שדה ריק משתמש בערך של גוף התאורה."],
  bulb_candle: ["LED candle, 25 W equivalent", "נר LED, תחליף ל־25W"],
  bulb_filament: ["Vintage filament LED", "LED פילמנט וינטג׳"],
  bulb_led40: ["LED, 40 W equivalent", "LED, תחליף ל־40W"],
  bulb_led60: ["LED, 60 W equivalent", "LED, תחליף ל־60W"],
  bulb_led75: ["LED, 75 W equivalent", "LED, תחליף ל־75W"],
  bulb_led100: ["LED, 100 W equivalent", "LED, תחליף ל־100W"],
  bulb_halogen: ["Halogen, 46 W", "הלוגן 46W"],
  bulb_spot: ["GU10 spot, 50 W equivalent", "ספוט GU10, תחליף ל־50W"],
  bulb_panel: ["LED ceiling panel", "פאנל LED לתקרה"],
  bulb_daylight: ["Daylight LED, 60 W equivalent", "LED אור יום, תחליף ל־60W"],
};

export function photoText(key, vars) {
  const pair = S[key];
  let text = pair ? pair[getLang() === "he" ? 1 : 0] : key;
  for (const name in vars) text = text.replaceAll("{" + name + "}", vars[name]);
  return text;
}
export const photoStringKeys = () => Object.keys(S);
export const photoStringPair = key => S[key];

const DIRS = [["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
  ["צפון", "צפון־מזרח", "מזרח", "דרום־מזרח", "דרום", "דרום־מערב", "מערב", "צפון־מערב"]];
export const compassText = degrees => DIRS[getLang() === "he" ? 1 : 0][Math.round(degrees / 45) % 8];
