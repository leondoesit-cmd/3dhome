/* Strings of the makers' catalogues (js/ui_catalog*.js), English and Hebrew
   side by side (js/i18n/*.js are frozen in size). */
import { getLang } from "./i18n.js";

const S = {
  title: ["Product catalogues", "קטלוגים של יצרנים"],
  tab_products: ["Products", "מוצרים"], tab_import: ["Add a catalogue", "הוספת קטלוג"], tab_shop: ["Shopping list", "רשימת קניות"],
  close: ["Close", "סגירה"], back: ["Back", "חזרה"], remove: ["Remove", "הסרה"],
  // products
  search: ["Search by name, item number, colour or size", "חיפוש לפי שם, מק״ט, צבע או מידה"],
  allCatalogs: ["All catalogues", "כל הקטלוגים"], allTypes: ["All kinds", "כל הסוגים"],
  none: ["No catalogues yet. Add a maker's price list, a shop's address or a product page, and its products can be placed here at their real size.", "עדיין אין קטלוגים. אפשר להוסיף מחירון של יצרן, כתובת של חנות או דף מוצר, ולהציב מכאן את המוצרים במידות האמיתיות."],
  noHits: ["No product matches.", "אין מוצר מתאים."],
  sizeLater: ["The size is read from the product's page when you place it", "המידות ייקראו מדף המוצר בזמן ההצבה"],
  readingSize: ["Reading the size from the product's page…", "קורא את המידות מדף המוצר…"], noSize: ["The shop gives no size, so {name} is placed at its usual size", "החנות לא מציינת מידות, ולכן {name} מוצב במידה הרגילה"],
  count: ["{n} products", "{n} מוצרים"], more: ["Show more", "הצגת עוד"],
  place: ["Place", "הצבה"], noType: ["Choose a piece", "בחירת רהיט"], changeType: ["Shown as: {name}. Change", "מוצג כ: {name}. שינוי"],
  missing: ["No {sides} listed, so the usual one is used", "לא צוין {sides}, ולכן נלקחת המידה הרגילה"],
  side_w: ["width", "רוחב"], side_d: ["depth", "עומק"], side_h: ["height", "גובה"],
  severalSizes: ["The page lists several sizes: check that this is the one you want", "בדף מופיעות כמה מידות, וכדאי לבדוק שזו המידה הרצויה"],
  fromDrawing: ["Size taken from the drawing in the PDF, so check it", "המידות נלקחו מהשרטוט ב־PDF, וכדאי לבדוק אותן"],
  part: ["Looks like an accessory", "נראה כמו אביזר"], out: ["Out of stock", "אזל מהמלאי"], gone: ["No longer listed", "כבר לא מופיע"],
  page: ["Product page", "דף המוצר"], findOnline: ["Search the web", "חיפוש ברשת"],
  model3d: ["Use the maker's 3D file", "שימוש בקובץ התלת־ממד של היצרן"], model3dOn: ["The maker's 3D file is used. Choose another", "מוצג לפי קובץ התלת־ממד של היצרן. בחירת קובץ אחר"], modelReading: ["Reading the 3D file…", "קורא את קובץ התלת־ממד…"],
  modelFailed: ["The shop's 3D file could not be used: {why}", "לא ניתן להשתמש בקובץ התלת־ממד של החנות: {why}"], modelShape: ["The proportions of this file differ from the listed size. Check the axis and the size.", "הפרופורציות בקובץ שונות מהמידות הרשומות. כדאי לבדוק את הציר ואת המידות."],
  confirmRemove: ["Remove the catalogue “{name}”? Pieces already in the plan stay.", "להסיר את הקטלוג „{name}”? רהיטים שכבר בתוכנית יישארו."],
  removeCatalog: ["Remove this catalogue", "הסרת הקטלוג"],
  // import
  intro: ["Catalogues as PDF, price lists as Excel or CSV, shop feeds as XML or JSON, or the address of a shop or product page.", "קטלוגים ב־PDF, מחירונים באקסל או CSV, קובצי מוצרים של חנויות ב־XML או JSON, או כתובת של חנות או דף מוצר."],
  address: ["Shop, feed or product address", "כתובת של חנות, קובץ מוצרים או מוצר"], fetch: ["Read address", "קריאת הכתובת"],
  choose: ["Choose a file", "בחירת קובץ"], drop: ["or drop it here", "או לגרור אותו לכאן"], reading: ["Reading…", "קורא…"],
  name: ["Catalogue name", "שם הקטלוג"], brand: ["Maker, if the list does not say", "יצרן, אם לא כתוב ברשימה"], seller: ["Where to buy, if not listed", "היכן קונים, אם לא כתוב"],
  unit: ["Sizes are in", "המידות הן ב"], currency: ["Prices are in", "המחירים הם ב"], sheet: ["Sheet", "גיליון"], notSaid: ["Not stated", "לא צוין"],
  u_mm: ["millimetres", "מילימטרים"], u_cm: ["centimetres", "סנטימטרים"], u_m: ["metres", "מטרים"], u_in: ["inches", "אינצ׳ים"],
  unitGuess: ["The list states no unit; this is a guess from the numbers.", "הרשימה לא מציינת יחידה, וזו הערכה לפי המספרים."],
  columns: ["What each column holds", "מה יש בכל עמודה"], unused: ["Not used", "לא בשימוש"],
  summary: ["{n} products: {typed} matched to a piece, {sized} with a full size, {linked} with a page to buy from", "{n} מוצרים: {typed} הותאמו לרהיט, {sized} עם מידות מלאות, {linked} עם דף לקנייה"],
  moreRead: ["Read more: {done} of {total} product pages read", "לקרוא עוד: נקראו {done} מתוך {total} דפי מוצר"],
  save: ["Add {n} products", "הוספת {n} מוצרים"], cut: ["Only the first products of this shop were read.", "נקראו רק המוצרים הראשונים של החנות."],
  saved: ["{name} saved. New products: {added} · new prices: {changed} · no longer listed: {gone}", "{name} נשמר. מוצרים חדשים: {added} · מחירים חדשים: {changed} · כבר לא מופיעים: {gone}"],
  // fields
  f_sku: ["Item number", "מק״ט"], f_gtin: ["Barcode", "ברקוד"], f_name: ["Name", "שם"], f_brand: ["Maker", "יצרן"], f_series: ["Series", "סדרה"], f_category: ["Category", "קטגוריה"],
  f_w: ["Width", "רוחב"], f_d: ["Depth", "עומק"], f_h: ["Height", "גובה"], f_l: ["Length", "אורך"], f_dia: ["Diameter", "קוטר"], f_size: ["Size in one text", "מידות בטקסט אחד"], f_unit: ["Unit", "יחידה"],
  f_color: ["Colour", "צבע"], f_material: ["Material", "חומר"], f_price: ["Price", "מחיר"], f_salePrice: ["Sale price", "מחיר מבצע"], f_currency: ["Currency", "מטבע"],
  f_url: ["Product page", "דף מוצר"], f_image: ["Picture", "תמונה"], f_model: ["3D model", "מודל תלת־ממד"], f_seller: ["Seller", "מוכר"], f_weight: ["Weight", "משקל"], f_stock: ["Stock", "מלאי"], f_note: ["Description", "תיאור"],
  // real products for a placed piece
  simTitle: ["Real products like this: {name}", "מוצרים אמיתיים דומים: {name}"], simIntro: ["Closest to {size} first. The product takes this piece's place.", "הקרובים ביותר ל־{size} מוצגים ראשונים. המוצר יחליף את הרהיט במקומו."],
  simNone: ["No product of the kind “{name}” in your catalogues.", "אין בקטלוגים שלך מוצר מסוג ״{name}״."], simNot: ["This piece has a design of its own or is locked, so it cannot be swapped.", "לרהיט הזה יש תכנון משלו או שהוא נעול, ולכן אי אפשר להחליף אותו."],
  swap: ["Use this", "החלפה"], bigger: ["Needs more room: {sides}", "דורש יותר מקום: {sides}"], swapped: ["Replaced with {name}", "הוחלף ב־{name}"],
  matchAll: ["Find products for the rest", "חיפוש מוצרים לשאר הרהיטים"], matchMore: ["More choices", "עוד אפשרויות"],
  matchIntro: ["The nearest product in your catalogues for each piece on this storey that has none yet.", "המוצר הקרוב ביותר מהקטלוגים שלך לכל רהיט בקומה הזאת שעדיין אין לו מוצר."],
  matchNothing: ["No matching products in your catalogues for the pieces that are left.", "אין בקטלוגים שלך מוצרים שמתאימים לרהיטים שנותרו."], matchNone: ["Nothing in your catalogues for: {names}", "אין בקטלוגים שלך: {names}"],
  // shopping list
  unlink: ["No longer this product", "ניתוק מהמוצר"],
  shopIntro: ["Furniture across all floors. Order catalogue products on the shop’s page.", "רהיטים מכל הקומות. את מוצרי הקטלוג מזמינים בדף החנות."],
  shopNone: ["No furniture in the plan yet.", "עדיין אין רהיטים בתוכנית."],
  noProduct: ["No product chosen yet", "טרם נבחר מוצר"],
  noPrice: ["No estimate", "אין אומדן"],
  catalogueTotal: ["Catalogue prices", "מחירי הקטלוג"],
  furnitureEstimate: ["Furniture estimate", "אומדן ריהוט"],
  estimateScope: ["The estimate covers all floors. The cost panel covers the active floor and includes infrastructure.", "האומדן כולל את כל הקומות. לוח העלויות מציג את הקומה הפעילה וכולל תשתיות."],
  unlinked: ["{n} other pieces are not from a catalogue.", "{n} רהיטים אחרים אינם מקטלוג."], unpriced: ["{n} without a price", "{n} ללא מחיר"],
  each: ["each", "ליחידה"], resized: ["{n} resized in the plan: the original is {size}", "{n} עם מידה שונה בתוכנית: המקור הוא {size}"],
  buy: ["Open the shop's page", "פתיחת דף החנות"], total: ["Total", "סה״כ"], csv: ["Download list (CSV)", "הורדת הרשימה (CSV)"],
  refresh: ["Update prices", "עדכון מחירים"], refreshing: ["Checking {i} of {n}…", "בודק {i} מתוך {n}…"], refreshed: ["New prices: {changed} · unchanged: {same} · could not be read: {failed}", "מחירים חדשים: {changed} · ללא שינוי: {same} · לא נקראו: {failed}"],
  csvTitles: ["Product|Maker|Item number|Barcode|Seller|Quantity|Price|Total|Currency|Width cm|Depth cm|Height cm|Colour|Rooms|Page", "מוצר|יצרן|מק״ט|ברקוד|מוכר|כמות|מחיר|סה״כ|מטבע|רוחב ס״מ|עומק ס״מ|גובה ס״מ|צבע|חדרים|דף מוצר"],
  // problems
  e_header: ["No column titles were found. The list needs a row with titles such as name, width and price.", "לא נמצאו כותרות עמודות. ברשימה צריכה להיות שורת כותרות כמו שם, רוחב ומחיר."],
  e_xls: ["This is the old Excel format. Save it as .xlsx and choose it again.", "זהו קובץ אקסל בפורמט הישן. יש לשמור אותו כ־xlsx ולבחור שוב."],
  e_pdf: ["This PDF could not be read. Ask the maker for the Excel or CSV list.", "לא ניתן לקרוא את ה־PDF. כדאי לבקש מהיצרן רשימה באקסל או CSV."],
  e_pdfScan: ["This PDF holds only pictures of pages, without text. Ask the maker for a PDF with text, or the Excel list.", "ב־PDF הזה יש רק תמונות של דפים, בלי טקסט. כדאי לבקש מהיצרן PDF עם טקסט או רשימה באקסל."],
  e_pdfLocked: ["This PDF is locked with a password.", "ה־PDF נעול בסיסמה."], readingScan: ["No text in this PDF. Reading the picture of page {i} of {n}…", "אין טקסט ב־PDF. קורא את תמונת עמוד {i} מתוך {n}…"], scanned: ["Read from pictures of {pages} of {of} pages. Check the sizes and prices before you save.", "נקרא מתמונות של {pages} מתוך {of} עמודים. כדאי לבדוק מידות ומחירים לפני השמירה."],
  readingPage: ["Reading page {i} of {n}…", "קורא עמוד {i} מתוך {n}…"],
  e_model: ["it is not a GLB file", "זה אינו קובץ GLB"],
  e_broken: ["The file is damaged or not a catalogue.", "הקובץ פגום או שאינו קטלוג."], e_large: ["The file is too large.", "הקובץ גדול מדי."],
  e_none: ["No products were found there. Try the address of a category page (such as sofas) or of one product, or a file from the maker.", "לא נמצאו שם מוצרים. אפשר לנסות כתובת של דף קטגוריה (כמו ספות), של מוצר אחד, או קובץ מהיצרן."],
  e_robots: ["This site does not allow programs to read that page.", "האתר אינו מאפשר לתוכנות לקרוא את הדף הזה."], e_rate: ["Too many requests. Try again in a minute.", "יותר מדי בקשות. אפשר לנסות שוב בעוד דקה."],
  e_site: ["The site did not answer or refused the request.", "האתר לא ענה או סירב לבקשה."], e_url: ["That is not a web address.", "זו אינה כתובת אינטרנט."],
  e_server: ["Reading addresses needs the app's own server (npm start). Files work without it.", "קריאת כתובות דורשת את השרת של האפליקציה (npm start). קבצים עובדים גם בלעדיו."], e_store: ["The catalogue could not be saved in this browser.", "לא ניתן לשמור את הקטלוג בדפדפן הזה."],
};
export function catText(key, values = {}) {
  const pair = S[key];
  if (!pair) return key;
  // in a Hebrew sentence a value keeps its own direction ("240 cm × 90 cm")
  const he = getLang() === "he";
  return pair[he ? 1 : 0].replace(/\{(\w+)\}/g, (_, k) => { const v = String(values[k] ?? ""); return he && /[a-z\d]/i.test(v) ? "\u2068" + v + "\u2069" : v; });
}
const ERRORS = { "no-header": "e_header", "old-xls": "e_xls", pdf: "e_pdf", "bad-pdf": "e_pdf", "pdf-scan": "e_pdfScan", "pdf-locked": "e_pdfLocked", "too-large": "e_large", "too large": "e_large", "no-products": "e_none", robots: "e_robots", "rate limit": "e_rate", busy: "e_rate", "bad url": "e_url", "not a model": "e_model", offline: "e_server", store: "e_store", "bad-json": "e_broken", "bad-xml": "e_broken", "bad-xlsx": "e_broken" };
export const catError = (code) => catText(ERRORS[code] || (/^site|deadline|failed|not a/.test(code || "") ? "e_site" : "e_broken"));
