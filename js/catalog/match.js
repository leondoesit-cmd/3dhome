/* Which piece of the app stands for a product: the type (sofa, desk, …), its
   shape variant and colour. By name and category, then corrected by the size. */
import { normalizeText } from "../prodsize.js";

const TYPES = {
  cabsys: "modular cabinet|storage system|modular wardrobe|ארון מודולרי|מערכת אחסון",
  wardrobe: "wardrobe|closet|armoire|kleiderschrank|garderobe|guardaroba|armario|ארון בגדים|ארון הזזה|ארון קיר|ארון|ארונות בגדים|ארונות הזזה|ארונות",
  sofa: "chaise longue|chaise lounge|chaise module|chaise section|chaise unit|corner module|2 seater|3 seater|4 seater|5 seater|sofa|couch|sofa bed|sleeper sofa|futon|schlafsofa|canapé lit|ספה נפתחת|ספת מיטה|ספה מיטה|loveseat|settee|sectional|canapé|divano|sofá|ספה|ספת|ספות|סלון פינתי|מערכת ישיבה|ספות נפתחות",
  daybed: "daybed|day bed|tagesbett|מיטת יום|מיטת נוער|ספת נוער|ספות נוער", armchair: "armchair|arm chair|lounge chair|accent chair|club chair|wing chair|sessel|fauteuil|poltrona|sillón|כורסה|כורסא|כורסת|כורסאות|כורסות",
  recliner: "recliner|relaxsessel|כורסת טלוויזיה|כורסה נפתחת|ריקליינר", bed: "bed|bed frame|double bed|platform bed|bett|lit|letto|cama|מיטה|מיטת|מיטה זוגית|בסיס מיטה|מיטות|מיטות זוגיות",
  bunk: "bunk bed|loft bed|etagenbett|hochbett|מיטת קומותיים|מיטת קומתיים|מיטת גלריה", crib: "crib|cot|baby bed|babybett|מיטת תינוק|עריסה|לול",
  table: "table|dining table|kitchen table|esstisch|tisch|tavolo|mesa|שולחן|שולחן אוכל|פינת אוכל|שולחנות|שולחנות אוכל|פינות אוכל", roundTable: "round table|round dining table|runder tisch|שולחן עגול",
  coffee: "coffee table|cocktail table|couchtisch|table basse|tavolino|mesa de centro|שולחן סלון|שולחן קפה|שולחנות סלון|שולחנות קפה", sideTable: "side table|end table|accent table|beistelltisch|שולחן צד|שולחן עזר|שולחנות צד",
  nestingTables: "nesting tables|nest of tables|satztisch|שולחנות קינון", console: "console table|console|hall table|konsole|konsolentisch|קונסולה|קונסולת כניסה", dressTable: "dressing table|vanity table|makeup table|schminktisch|coiffeuse|שולחן איפור|שידת איפור",
  desk: "desk|writing desk|computer desk|work desk|schreibtisch|bureau|scrivania|escritorio|שולחן כתיבה|שולחן עבודה|שולחן מחשב|שולחנות כתיבה|שולחנות עבודה|שולחנות מחשב|שולחנות משרד", standingDesk: "standing desk|sit stand desk|sit-stand desk|height adjustable desk|höhenverstellbarer schreibtisch|שולחן עמידה|שולחן מתכוונן",
  chair: "chair|dining chair|side chair|stuhl|chaise|sedia|silla|כיסא|כסא|כיסא אוכל|כסא פינת אוכל|כיסאות|כסאות|כיסאות אוכל", barstool: "bar stool|barstool|barstol|counter stool|barhocker|tabouret de bar|כיסא בר|כסא בר|שרפרף בר|כיסאות בר|כסאות בר", officeChair: "כסא מנהל|כיסא מנהל|כיסא מנהלים|כסאות מנהלים|כיסאות מנהלים|office chair|desk chair|task chair|swivel chair|gaming chair|bürostuhl|כיסא משרדי|כסא משרדי|כיסא מחשב|כיסא גיימינג|כיסאות משרד|כסאות משרד",
  rockingChair: "rocking chair|schaukelstuhl|כיסא נדנדה|כסא נדנדה", stool: "stool|hocker|tabouret|sgabello|taburete|שרפרף|הדום ישיבה|שרפרפים", bench: "bench|sitzbank|banc|panca|banco|ספסל|ספסלים", pouf: "pouf|ottoman|footstool|pouffe|פוף|הדום|הדומים|פופים", beanBag: "bean bag|sitzsack|פוף שק",
  bookshelf: "bookcase|bookshelf|bookshelves|shelving|shelving unit|shelf unit|bücherregal|regal|bibliothèque|libreria|estantería|כוננית|כוננית ספרים|ספרייה|ספריה|יחידת מדפים|יחידות מדפים|כונניות|כונניות ספרים|ספריות", ladderShelf: "ladder shelf|leiterregal|מדף סולם", wallShelf: "wall shelf|floating shelf|shelf|wandregal|étagère murale|mensola|מדף|מדף צף|מדף קיר|מדפים צפים|מדפי קיר",
  displayCabinet: "display cabinet|glass cabinet|china cabinet|glass-door cabinet|vitrine|vitrina|ויטרינה", sideboard: "sideboard|buffet|credenza|anrichte|aparador|מזנון|קומודה|שידת סלון|קומודות|מזנונים", tvunit: "tv unit|tv stand|tv bench|tv cabinet|media console|media unit|tv-board|lowboard|meuble tv|porta tv|mueble tv|מזנון טלוויזיה|מזנון לסלון|שידת טלוויזיה",
  nightstand: "nightstand|night stand|bedside table|bedside cabinet|nachttisch|table de chevet|comodino|mesita de noche|שידת לילה|ארונית לילה|שידות לילה", dresser: "dresser|chest of drawers|drawer chest|drawer unit|kommode|commode|cassettiera|cómoda|שידה|שידת מגירות|שידת החתלה|שידות|שידות לחדר שינה|שידות מגירות", shoeCab: "shoe cabinet|shoe rack|shoe storage|schuhschrank|ארון נעליים|ארונית נעליים",
  coatRack: "coat rack|coat stand|hat stand|garderobenständer|portemanteau|מתלה מעילים|קולב עומד", wallHooks: "wall hooks|hook rack|coat hooks|מתלה קיר|ווי תלייה", filingCab: "filing cabinet|file cabinet|aktenschrank|ארונית תיוק|ארון תיוק", barCart: "bar cart|servierwagen|עגלת בר|עגלת הגשה", wineRack: "wine rack|weinregal|מתקן יין|מדף יין",
  pantry: "pantry|larder|ארון מזווה|מזווה|ארון מזון", island: "kitchen island|kücheninsel|אי מטבח|אי למטבח", base: "base cabinet|base unit|unterschrank|ארון תחתון|ארון בסיס", upper: "wall cabinet|upper cabinet|wall unit|hängeschrank|oberschrank|ארון עליון|ארון תלוי", tall: "tall cabinet|high cabinet|tall unit|hochschrank|ארון גבוה",
  fridge: "fridge|refrigerator|fridge freezer|kühlschrank|réfrigérateur|frigorifero|frigorífico|מקרר", wineFridge: "wine fridge|wine cooler|weinkühlschrank|מקרר יין", dishwasher: "dishwasher|geschirrspüler|lave-vaisselle|lavastoviglie|lavavajillas|מדיח|מדיח כלים", oven: "oven|backofen|four encastrable|four électrique|four à micro ondes|forno|horno|תנור", microwave: "microwave|mikrowelle|מיקרוגל", cooktop: "cooktop|hob|kochfeld|כיריים", hood: "range hood|cooker hood|extractor hood|dunstabzugshaube|קולט אדים|קולט", washer: "washing machine|washer|waschmaschine|lave-linge|lavatrice|lavadora|מכונת כביסה", dryer: "tumble dryer|dryer|trockner|sèche-linge|asciugatrice|secadora|מייבש כביסה|מייבש",
  coffeeMachine: "espresso machine|coffee machine|coffee maker|kaffeemaschine|מכונת קפה|מכונת אספרסו", kettle: "kettle|wasserkocher|קומקום", toaster: "toaster|טוסטר|מצנם",
  sink: "kitchen sink|sink|spüle|évier|lavello|fregadero|כיור|כיור מטבח", vanity: "bathroom vanity|vanity unit|vanity|washbasin cabinet|waschtisch|meuble vasque|ארון אמבטיה|כיור עם ארון|ארון כיור", pedestalSink: "pedestal sink|pedestal basin|standwaschbecken|כיור על רגל", toilet: "toilet|wc|אסלה|מושב אסלה תלוי", bidet: "bidet|בידה", bathtub: "bathtub|bath tub|bath|badewanne|baignoire|vasca|bañera|אמבטיה", shower: "shower enclosure|shower cabin|shower|dusche|douche|doccia|ducha|מקלחון|מקלחת", towelRail: "towel rail|towel warmer|towel radiator|handtuchheizkörper|מחמם מגבות|מתקן מגבות", radiator: "radiator|heizkörper|רדיאטור|תנור חימום|תנורי חימום|מפזר חום|מפזרי חום|מקרן חום|fan heater|space heater",
  tv: "tv|television|oled|qled|fernseher|טלוויזיה|מסך טלוויזיה", soundbar: "soundbar|sound bar|סאונדבר|מקרן קול", speaker: "floor speaker|tower speaker|standlautsprecher|רמקול", monitor: "computer monitor|monitor|bildschirm|מסך מחשב", printer: "printer|drucker|מדפסת",
  rug: "rug|carpet|area rug|teppich|tapis|tappeto|alfombra|שטיח|שטיחי|שטיחים|שטיחון|מחצלת", curtain: "curtain|curtains|drapes|vorhang|gardine|rideau|tenda|cortina|וילון|וילונות", art: "wall art|painting|poster|canvas print|wandbild|תמונה לקיר|תמונת קיר|ציור", clock: "wall clock|clock|wanduhr|שעון קיר|שעון", wallMirror: "wall mirror|mirror|wandspiegel|spiegel|miroir|specchio|espejo|מראת קיר|מראה|ראי|מראות|מראות תלייה", floorMirror: "floor mirror|full length mirror|standspiegel|מראה עומדת|מראת גוף|מראות עומדות", floorVase: "floor vase|vase|bodenvase|אגרטל", plant: "plant|artificial plant|potted plant|pflanze|plante|pianta|צמח|עציץ", laundryBasket: "laundry basket|hamper|wäschekorb|סל כביסה",
  floorLamp: "floor lamp|standing lamp|stehlampe|stehleuchte|lampadaire|מנורת רצפה|מנורה עומדת|מנורת עמידה", tableLamp: "table lamp|portable lamp|rechargeable lamp|desk lamp|bedside lamp|tischlampe|tischleuchte|lampe de table|מנורת שולחן|מנורת לילה", wallLamp: "wall lamp|wall light|sconce|wandleuchte|applique|מנורת קיר", pendant: "pendant|pendant light|pendant lamp|hanging lamp|pendelleuchte|suspension|מנורה תלויה|מנורת תלייה", chandelier: "chandelier|kronleuchter|lustre|נברשת", ceilingLight: "ceiling light|ceiling lamp|flush mount|deckenleuchte|plafonnier|plafoniera|מנורת תקרה|צמוד תקרה|פלפון", trackLight: "track light|spotlight rail|שינה חשמלית|פס צבירה", ceilingFan: "ceiling fan|deckenventilator|מאוורר תקרה",
  sunLounger: "sun lounger|sunbed|deck chair|sonnenliege|מיטת שיזוף", parasol: "parasol|sun umbrella|patio umbrella|sonnenschirm|שמשייה|שמשיה", patioSet: "patio set|garden set|outdoor dining set|gartenset|פינת ישיבה לגינה|סט גינה", roomDivider: "room divider|folding screen|paravent|raumteiler|מחיצה|פרגוד", piano: "piano|klavier|פסנתר", fireplace: "fireplace|kamin|cheminée|קמין", ac: "air conditioner|split unit|klimaanlage|מזגן|מזגן עילי",
};
/* Products that only name a piece they belong to: a cover, a leg, a set of bolts. */
const PARTS = /\b(cover|slipcover|cushion|pillow|mattress|topper|protector|legs?|handles?|knobs?|insert|bulb|shade only|spare|bezug|kissen|matratze|housse|coussin|matelas|rails?|kit|swatch|swatches|sample|gift card)\b|כיסוי|כרית|מזרן|מזרון|ידית|רגליים ל|נורה|חלק חילוף/i;
/* Things a home shop sells next to the furniture that name a piece but are not one. */
const OTHER = /\b((?:bed|table) runners?|bedspreads?|blankets?|throws?|placemats?|coasters?|napkins?|brush(?:es)?|faucets?|taps?|cleaner|detergent|shampoo|soap|dispenser|sheet set|bed ?sheets?|bedding|duvet|pillowcases?|towels?|tablecloths?|toilet seats?|plates?|bowls?|cutlery|knife|knives|hinges?|toys?)\b|(?:^|[\s"(])(?:מברשת|מברשות|ברז|ברזי|ברזים|סוללת|נוזל|שמפו|סבון|סבונייה|סבוניות|דיספנסר|מצעים|סדין|סדיני|ציפה|ציפית|מגבת|מגבות|מפת שולחן|מפות|מושב אסלה|מושבי אסלה|צלחת|צלחות|קערה|קערות|סכין|סכיני|סכו"ם|ציר|צירים|צעצועים|ניקוי|חיטוי|קולבי|ראש מקלחת)(?=$|[\s,"')])|סט מיטה/i;
/* a shop's shelf that says nothing about the thing on it */
const GENERIC = /^\s*(?:home|house|furniture|products?|all|new|sale|living|decor|indoor|outdoor|simple|default|ריהוט|רהיטים|מוצרים|כללי|מבצעים|לבית|חדש)?\s*$/i;
const EVERYDAY = new Set(["sink", "plant", "shower", "bathtub", "base", "tall", "upper", "island", "fireplace", "console", "tv", "oven", "hood", "clock", "wallShelf"]);
const PHRASES = Object.entries(TYPES).flatMap(([type, names]) => names.split("|").map((n) => ({ type, words: clean(n) }))).sort((a, b) => b.words.length - a.words.length);
export const MATCHED_TYPES = Object.freeze(Object.keys(TYPES));

function clean(s) { return " " + normalizeText(String(s || "")).toLowerCase().replace(/[^\p{L}\p{N}"']+/gu, " ").trim() + " "; }
/* the name of the thing itself: "Wardrobe with mirror", "TV bench, oak" */
const head = (s) => String(s || "").split(/\s+(?:with|w\/?|for|incl\.?|including|mit|für|avec|pour|con|per|para|עם|כולל|עבור)\s+|\s[-–—|]\s|[,(;:/]/i);

function phraseIn(text) {
  const hits = PHRASES.map((p) => ({ ...p, at: text.lastIndexOf(p.words.replace(/ $/, "")) }))
    .filter((p) => p.at >= 0 && /^(?:s|es|en|n|ים|ות)? /.test(text.slice(p.at + p.words.length - 1)));
  if (!hits.length) { // "כוורות וכונניות": the Hebrew "and" is written on the word
    const apart = text.replace(/ ו(?=[א-ת]{3})/g, " ");
    return apart === text ? null : phraseIn(apart);
  }
  const inside = (a, b) => b !== a && b.at <= a.at && b.at + b.words.length >= a.at + a.words.length && b.words.length > a.words.length;
  // French for a chair, but the long seat of a sofa beside any word for one
  const seat = hits.some((p) => p.type === "sofa");
  const own = hits.filter((a) => !(seat && a.words === " chaise ") && !hits.some((b) => inside(a, b)));
  const hebrew = /[א-ת]/.test(text);
  // the last noun is the thing in English and German, the first one in Hebrew
  own.sort((a, b) => (hebrew ? a.at - b.at : b.at - a.at) || b.words.length - a.words.length);
  return own[0].type;
}

/** -> { type, how: "name"|"category"|"text"|null, part: true when it is only an accessory } */
export function matchType(p, sizes = {}) {
  const segments = head(p.name).map(clean).filter((s) => s.trim());
  let type = null, how = null;
  for (const s of segments) if ((type = phraseIn(s))) { how = "name"; break; }
  if (OTHER.test(segments[0] || "") || (OTHER.test(clean(p.category)) && how !== "name")) return { type: null, how: null, part: true };
  const part = PARTS.test(segments[0] || "") && !/\b(bed|sofa)\s+with\b/i.test(p.name || "");
  const listed = String(p.category || "").split(/[>›|]|\s\/\s/).reverse().map((s) => phraseIn(clean(s))).find(Boolean);
  // "Sink Down Left End" among the sectionals is a sofa: a short everyday word
  // gives way to the shelf the shop put it on
  if (listed && (!type || (EVERYDAY.has(type) && !EVERYDAY.has(listed) && (type !== "console" || listed === "sofa")))) { type = listed; how = "category"; }
  if (!type && !part && p.note && GENERIC.test(p.category || "") && (type = phraseIn(clean(String(p.note).slice(0, 160))))) how = "text";
  return { type: type && bySize(type, p, sizes), how, part };
}
function bySize(type, p, { w, d, h, dia }) {
  const text = clean(p.name);
  if (type === "table" || type === "roundTable") {
    if (h && h < 56) return "coffee";
    return dia || type === "roundTable" || / round | rund | ronde? | עגול/.test(text) ? "roundTable" : "table";
  }
  if (type === "coffee" && h > 65 && w > 100) return "table";
  // a mattress size (100 x 200) or seats in the name: still a sofa
  if (type === "sofa" && w && w < 105 && !(d >= 150) && !/ (?:דו|תלת) ?מושבית|[2-9] seater|[2-9] seat |\b[2-9] posti\b/.test(text)) return "armchair";
  if (type === "stool" && h > 58) return "barstool";
  if (type === "wallMirror" && h > 145) return "floorMirror";
  if (type === "sideboard" && h && h < 58) return "tvunit";
  if (type === "wardrobe" && h && h < 120) return "dresser";
  if (type === "wallShelf" && h > 60) return "bookshelf";
  if (type === "tv") return "tv";
  return type;
}

const VARIANTS = [
  ["sofa", /\b(right|rechts|droite)\b|ימין/i, "sectionalR", /sectional|corner|chaise|l-shape|ecksofa|angle|פינת|שזלונג/i], ["sofa", /./, "sectionalL", /sectional|corner|chaise|l-shape|ecksofa|angle|פינת|שזלונג/i],
  ["sofa", /./, "chesterfield", /chesterfield|צ'סטרפילד/i], ["sofa", /./, "leather", /leather|leder|cuir|pelle|עור/i], ["sofa", /./, "scandi", /scandi|wooden legs|סקנדינבי/i],
  ["wardrobe", /mirror|spiegel|miroir|מראה/i, "mirrorSlide", /sliding|schwebe|coulissant|הזזה/i], ["wardrobe", /./, "sliding", /sliding|schwebe|coulissant|scorrevole|corredera|הזזה/i], ["wardrobe", /./, "open", /\bopen\b|פתוח/i],
  ["bed", /./, "storage", /storage|bettkasten|coffre|contenitore|ארגז/i], ["bed", /./, "upholstered", /upholster|fabric|velvet|polster|capitonn|מרופד/i], ["bed", /./, "fourposter", /four.?poster|canopy|אפיריון/i],
  ["table", /./, "marble", /marble|marmor|marbre|marmo|שיש/i], ["table", /./, "glass", /glass|glas\b|verre|vetro|זכוכית/i], ["table", /./, "trestle", /trestle|אבירים/i], ["table", /./, "hairpin", /hairpin/i], ["table", /./, "pedestal", /pedestal|רגל מרכזית/i], ["table", /./, "industrial", /industrial|metal legs|תעשייתי/i],
  ["chair", /./, "padded", /upholster|padded|velvet|polster|מרופד/i], ["chair", /./, "metal", /metal|steel|מתכת/i],
  ["armchair", /./, "wing", /wing|ohrensessel/i], ["armchair", /./, "tub", /\btub\b|barrel/i], ["bathtub", /black|שחור/i, "blackFree", /freestanding|עומדת|פרי סטנדינג/i], ["bathtub", /./, "freestanding", /freestanding|עומדת|פרי סטנדינג/i],
  ["toilet", /black|שחור/i, "wallHungBlack", /wall.?hung|wall.?mounted|תלוי/i], ["toilet", /./, "wallHung", /wall.?hung|wall.?mounted|תלוי/i], ["shower", /./, "walkIn", /walk.?in/i], ["shower", /./, "quadrant", /quadrant|פינתי|מעוגל/i],
  ["pendant", /./, "globe", /globe|ball|כדור/i], ["pendant", /./, "drum", /drum/i], ["pendant", /./, "dome", /dome|כיפה/i], ["floorLamp", /./, "arc", /\barc\b|קשת/i], ["floorLamp", /./, "tripod", /tripod|חצובה/i], ["bookshelf", /./, "cube", /cube|קוביות/i],
];
/* finish families of the panel furniture, used when the type has that variant */
const FINISH = [["walnut", /walnut|nussbaum|noyer|אגוז/i], ["oak", /oak|eiche|chêne|rovere|אלון/i], ["birch", /birch|birke|ליבנה/i], ["marble", /marble|marmor|שיש/i], ["steel", /stainless|steel|inox|נירוסטה/i], ["graphite", /graphite|anthracit|charcoal|dark gr[ae]y|גרפיט|אנתרציט/i], ["brass", /brass|gold|פליז|זהב/i], ["chrome", /chrome|כרום/i],
  ["navy", /navy|כחול כהה/i], ["sage", /sage|מרווה/i], ["gloss", /high.?gloss|hochglanz|מבריק/i], ["black", /black|schwarz|noir|nero|שחור/i], ["white", /white|weiß|weiss|blanc|bianco|לבן/i], ["grey", /gr[ae]y|grau|gris|אפור/i], ["wood", /wood|holz|bois|legno|עץ/i]];

/** The shape or finish variant the words ask for; `known` are the ids the type has. */
export function matchVariant(type, p, known = []) {
  const text = [p.name, p.material, p.color].filter(Boolean).join(" ");
  const shape = VARIANTS.find(([t, also, id, re]) => t === type && known.includes(id) && re.test(text) && also.test(text));
  if (shape) return shape[2];
  const finish = FINISH.find(([id, re]) => known.includes(id) && re.test([p.color, p.material, p.name].filter(Boolean).join(" ")));
  return finish ? finish[0] : null;
}
