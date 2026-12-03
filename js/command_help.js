/* Two sentences of help for CAD editor commands (I9, after SolidCraft's
   command_help): what the command does, then how to use it. English and
   Hebrew side by side. tests/command_help.test.mjs checks that every entry is
   two sentences in each language and that a command without help is on
   tests/data/command_help_missing.json, a list that may only shrink: adding
   help for a command means taking it off that list. */
import { getLang } from "./i18n.js";

const HELP = {
  select: ["Picks sketch entities, faces, edges and bodies. Click to pick one, drag a box to pick many, and hold Shift to add to the selection.",
    "בוחר ישויות סקיצה, פאות, קצוות וגופים. לחצו לבחירת פריט, גררו מלבן לבחירת כמה, והחזיקו Shift כדי להוסיף לבחירה."],
  wall: ["Draws a chain of straight lines in the active sketch. Click each corner, type a length and Tab to an angle, or type @dx,dy for an offset from the last point.",
    "משרטט שרשרת קווים ישרים בסקיצה הפעילה. לחצו בכל פינה, הקלידו אורך ו-Tab לזווית, או הקלידו ‎@dx,dy‎ להיסט מהנקודה האחרונה."],
  srect: ["Draws a rectangle from one corner to the opposite corner. Drag it out, or type the width, Tab, and the height.",
    "משרטט מלבן מפינה לפינה הנגדית. גררו אותו, או הקלידו רוחב, Tab, וגובה."],
  centerrectangle: ["Draws a rectangle symmetric about its centre with driving width and height dimensions. Enter the width, height and centre coordinates.",
    "משרטט מלבן סימטרי סביב נקודת מרכז, עם מידות מניעות לרוחב ולגובה. הזינו את הרוחב, הגובה וקואורדינטות המרכז."],
  scirc: ["Draws a circle from its centre. Click the centre, then drag or type the diameter.",
    "משרטט עיגול ממרכזו. לחצו על המרכז, ואז גררו או הקלידו את הקוטר."],
  dimensionedcircle: ["Draws a circle with a driving diameter. Enter the centre coordinates and diameter, and keep Fix center on to fully define the circle.",
    "משרטט עיגול עם מידת קוטר מניעה. הזינו את קואורדינטות המרכז ואת הקוטר, והשאירו את קיבוע המרכז פעיל כדי להגדיר את העיגול במלואו."],
  sarc: ["Draws an arc from a centre point, a start and an end. Click the centre, then the start, then where the arc should stop.",
    "משרטט קשת ממרכז, נקודת התחלה ונקודת סיום. לחצו על המרכז, ואז על ההתחלה, ואז היכן שהקשת נעצרת."],
  arc3point: ["Draws an arc through three points. Click both ends, then a point the arc passes through.",
    "משרטט קשת דרך שלוש נקודות. לחצו על שני הקצוות, ואז על נקודה שהקשת עוברת בה."],
  tangentarc: ["Continues a line or arc with an arc that leaves it smoothly. Start on the end of the last entity and click where the arc ends.",
    "ממשיך קו או קשת בקשת שיוצאת מהם בצורה חלקה. התחילו בקצה הישות האחרונה ולחצו היכן שהקשת מסתיימת."],
  sslot: ["Draws a straight slot with round ends. Click both centres, then drag or type the width.",
    "משרטט חריץ ישר עם קצוות מעוגלים. לחצו על שני המרכזים, ואז גררו או הקלידו את הרוחב."],
  spoly: ["Draws a regular polygon from its centre. Drag or type the diameter, and Tab to the number of sides.",
    "משרטט מצולע משוכלל ממרכזו. גררו או הקלידו את הקוטר, ו-Tab למספר הצלעות."],
  dimensionedpolygon: ["Draws a regular polygon sized by the diameter of its circumscribed circle. Enter the number of sides, centre coordinates, diameter and rotation.",
    "משרטט מצולע משוכלל שקוטר המעגל החוסם קובע את גודלו. הזינו את מספר הצלעות, את קואורדינטות המרכז, את הקוטר ואת זווית הסיבוב."],
  sketchpoint: ["Adds a standalone point to the sketch. Click where you want to place it.",
    "מוסיף נקודה עצמאית לסקיצה. לחצו במקום שבו תרצו למקם אותה."],
  sketchtext: ["Turns text into closed, editable letter profiles for embossing or engraving. Enter the text, letter height and position in the sketch.",
    "הופך טקסט לפרופילים סגורים של אותיות שאפשר לערוך ולהשתמש בהם להבלטה או לחריטה. הזינו את הטקסט, את גובה האותיות ואת מיקומן בסקיצה."],
  dim: ["Adds a driving dimension to sketch entities. Pick one or two entities, place the number, and type the value you want.",
    "מוסיף מידה מניעה לישויות בסקיצה. בחרו ישות אחת או שתיים, מקמו את המספר והקלידו את הערך הרצוי."],
  trim: ["Cuts away the part of an entity up to where it meets others. Click the piece to remove.",
    "חותך את החלק של ישות עד המקום שבו היא פוגשת אחרות. לחצו על הקטע שיש להסיר."],
  extend: ["Lengthens a line or arc until it meets the next entity. Click near the end you want to extend.",
    "מאריך קו או קשת עד שהם פוגשים את הישות הבאה. לחצו ליד הקצה שברצונכם להאריך."],
  sketchfillet: ["Rounds the corner where two sketch entities meet. Pick the corner and type the radius.",
    "מעגל את הפינה שבה שתי ישויות סקיצה נפגשות. בחרו את הפינה והקלידו רדיוס."],
  offset: ["Copies entities at a fixed distance to one side. Pick the entities, type the distance, and choose the side.",
    "מעתיק ישויות במרחק קבוע לצד אחד. בחרו את הישויות, הקלידו מרחק ובחרו צד."],
  constr: ["Draws construction lines and toggles construction on existing sketch geometry. Click two points to draw a line, or click an existing curve to toggle it.",
    "משרטט קווי עזר ומאפשר להפוך ישות סקיצה רגילה לישות עזר ולהפך. לחצו על שתי נקודות לשרטוט קו עזר, או לחצו על עקומה קיימת כדי לשנות את הסיווג שלה."],
  convertentities: ["Turns selected model edges into sketch entities that follow the model. Pick edges in the active sketch, then apply the conversion.",
    "ממיר קצוות נבחרים של המודל לישויות סקיצה שמתעדכנות עם המודל. בחרו קצוות בסקיצה הפעילה ואשרו את ההמרה."],
  project: ["Projects the bodies' outlines onto the sketch plane as construction geometry. With model edges selected in an active sketch, it opens Convert Entities for those edges.",
    "מטיל את מתאר הגופים על מישור הסקיצה כגאומטריית עזר. אם נבחרו קצוות של המודל בסקיצה הפעילה, הפקודה פותחת עבורם את כלי המרת הישויות."],
  mirror: ["Mirrors sketch entities across a line and keeps them symmetric. Pick the entities, then the mirror line.",
    "משקף ישויות סקיצה סביב קו ושומר על סימטריה. בחרו את הישויות, ואז את קו השיקוף."],
  pattern: ["Repeats sketch entities in rows and columns. Pick the entities, then set the count and spacing in each direction.",
    "חוזר על ישויות סקיצה בשורות ועמודות. בחרו את הישויות, ואז קבעו מספר ומרווח בכל כיוון."],
  circpattern: ["Repeats sketch entities around a centre. Pick the entities and a centre point or guide circle, then set the total count and the angle between copies.",
    "משכפל ישויות סקיצה במערך מעגלי סביב מרכז. בחרו את הישויות ונקודת מרכז או מעגל מנחה, ואז קבעו את מספר המופעים הכולל ואת הזווית בין העותקים."],
  newsketch: ["Starts a sketch on a plane or a flat face. Pick the plane or face first, or choose one after starting.",
    "מתחיל סקיצה על מישור או פאה שטוחה. בחרו קודם את המישור או הפאה, או בחרו אחד אחרי ההתחלה."],
  finishsketch: ["Closes the sketch and keeps what you drew. The next feature can then use its closed profiles.",
    "סוגר את הסקיצה ושומר את מה ששרטטתם. התכונה הבאה תוכל להשתמש בפרופילים הסגורים שלה."],
  directbox: ["Creates a solid box from a rectangle on the work plane. Set the depth, then drag from one corner to the opposite corner.",
    "יוצר תיבה מוצקה ממלבן על מישור העבודה. קבעו את העומק, ואז גררו מפינה אחת לפינה הנגדית."],
  directcyl: ["Creates a solid cylinder from a circle on the work plane. Set the depth for the cylinder height, then drag from the centre to the rim.",
    "יוצר גליל מוצק מעיגול על מישור העבודה. קבעו את גובה הגליל בשדה העומק, ואז גררו מהמרכז להיקף."],
  directcone: ["Adds a cone or a truncated cone at the origin. Enter the base radius, top radius and height.",
    "מוסיף חרוט או חרוט קטום בראשית הצירים. הזינו את רדיוס הבסיס, את הרדיוס העליון ואת הגובה."],
  extrude: ["Pulls a closed sketch profile into a solid. Pick the profile, then drag the arrow or type the depth.",
    "מושך פרופיל סקיצה סגור לגוף מוצק. בחרו את הפרופיל, ואז גררו את החץ או הקלידו עומק."],
  pushpull: ["Pulls a flat face out into new material. Pick one flat face; its outline becomes a sketch and Extrude opens with the arrow ready to drag.",
    "מושך פאה מישורית החוצה לחומר חדש. בחרו פאה מישורית אחת; קו המתאר שלה הופך לסקיצה ו\"שליפה\" נפתחת עם חץ מוכן לגרירה."],
  pushpullcut: ["Pushes a flat face into the body to cut a pocket. Pick one flat face; its outline becomes a sketch and Extrude Cut opens with the arrow ready.",
    "דוחף פאה מישורית לתוך הגוף כדי לחתוך כיס. בחרו פאה מישורית אחת; קו המתאר שלה הופך לסקיצה ו\"חיתוך שליפה\" נפתח עם חץ מוכן."],
  faceboundary: ["Copies the exact outline of a flat face into the sketch, optionally offset. The copy follows later edits to that face.",
    "מעתיק את קו המתאר המדויק של פאה מישורית לסקיצה, אפשר בהיסט. ההעתק מתעדכן כשהפאה משתנה."],
  extrudecut: ["Cuts material away along a closed sketch profile. Pick the profile and the body, then choose the depth or Through all.",
    "חותך חומר לאורך פרופיל סקיצה סגור. בחרו את הפרופיל ואת הגוף, ואז בחרו עומק או \"דרך הכול\"."],
  revolvefeature: ["Spins a sketch profile around an axis to make a solid. Pick the profile and the axis line, then set the angle.",
    "מסובב פרופיל סקיצה סביב ציר ליצירת גוף. בחרו את הפרופיל ואת קו הציר, ואז קבעו זווית."],
  sweepfeature: ["Moves a profile along a path to make a solid. Pick the profile sketch, then the path.",
    "מעביר פרופיל לאורך מסלול ליצירת גוף. בחרו את סקיצת הפרופיל, ואז את המסלול."],
  loftfeature: ["Blends a solid between two or more profiles on different planes. Pick the profiles in the order the shape should pass through them.",
    "יוצר גוף מעבר בין שני פרופילים או יותר על מישורים שונים. בחרו את הפרופילים בסדר שבו הצורה עוברת דרכם."],
  filletfeature: ["Rounds the edges of a solid. Pick the edges and type the radius; if it does not fit, the preview says the largest that does.",
    "מעגל קצוות של גוף. בחרו את הקצוות והקלידו רדיוס; אם הוא לא מתאים, התצוגה המקדימה תציין את הגדול ביותר שמתאים."],
  chamferfeature: ["Bevels the edges of a solid with a flat cut. Pick the edges and type the distance.",
    "משפע קצוות של גוף בחיתוך שטוח. בחרו את הקצוות והקלידו את המרחק."],
  shellfeature: ["Hollows a solid to a wall thickness. Pick the faces to open and type the thickness.",
    "מחלל גוף לעובי דופן. בחרו את הפאות שייפתחו והקלידו את העובי."],
  draftfeature: ["Tilts faces by an angle so a part can leave a mould. Pick the faces, the neutral plane and the angle.",
    "מטה פאות בזווית כדי שהחלק יוכל לצאת מתבנית. בחרו את הפאות, את המישור הניטרלי ואת הזווית."],
  holefeature: ["Drills standard or custom holes into a face. Pick the face, place the centres, and choose the size and depth.",
    "קודח חורים תקניים או מותאמים בפאה. בחרו את הפאה, מקמו את המרכזים, ובחרו מידה ועומק."],
  patternfeature: ["Repeats features or bodies in a row, a grid or around an axis. Pick what to repeat, then the direction and count.",
    "חוזר על תכונות או גופים בשורה, ברשת או סביב ציר. בחרו מה לשכפל, ואז כיוון ומספר."],
  mirrorfeature: ["Mirrors features or bodies across a plane. Pick what to mirror, then the plane or a flat face.",
    "משקף תכונות או גופים סביב מישור. בחרו מה לשקף, ואז את המישור או פאה שטוחה."],
  booleanfeature: ["Joins, subtracts or intersects two bodies. Pick the body to keep, then the tool body and the operation.",
    "מאחד, מחסר או חותך שני גופים. בחרו את הגוף שנשאר, ואז את גוף הכלי ואת הפעולה."],
  refplane: ["Adds a reference plane to sketch or mirror on. Offset it from a face or plane, or set it through points and edges.",
    "מוסיף מישור ייחוס לשרטוט או לשיקוף. הזיזו אותו מפאה או ממישור, או קבעו אותו דרך נקודות וקצוות."],
  refpoint: ["Adds a reference point to the part. Pick a model vertex first, or run the command with no vertex selected to place the point at the origin.",
    "מוסיף נקודת ייחוס לחלק. בחרו קודם קודקוד במודל, או הפעילו את הפקודה בלי לבחור קודקוד כדי למקם את הנקודה בראשית הצירים."],
  measure: ["Measures distances, angles, lengths and areas between picked geometry. Pick two items to see the distance and angle between them.",
    "מודד מרחקים, זוויות, אורכים ושטחים בין גאומטריה נבחרת. בחרו שני פריטים כדי לראות את המרחק והזווית ביניהם."],
  section: ["Cuts the view open on a plane without changing the part. Drag the plane or type its offset; turn it off to see the whole part again.",
    "חותך את התצוגה במישור בלי לשנות את החלק. גררו את המישור או הקלידו היסט; כבו אותו כדי לראות שוב את כל החלק."],
  regen: ["Rebuilds the whole history with the exact kernel. Use it after an import or when a feature shows a stale result.",
    "בונה מחדש את כל ההיסטוריה עם הליבה המדויקת. השתמשו בזה אחרי ייבוא או כשתכונה מציגה תוצאה לא עדכנית."],
  mass: ["Shows the mass, volume, centre of mass and inertia of the bodies. Set the material first for a real mass.",
    "מציג מסה, נפח, מרכז מסה ואינרציה של הגופים. קבעו קודם חומר כדי לקבל מסה אמיתית."],
  stocksize: ["Sets the stock dimensions and material for a solid. Select the solid, then choose a material and enter a width, height and depth that enclose it.",
    "קובע את המידות והסוג של חומר הגלם לגוף מוצק. בחרו גוף, ואז בחרו חומר והזינו רוחב, גובה ועומק כך שחומר הגלם יכיל את הגוף."],
  equations: ["Opens Variables & equations for the part. Add a named variable with a value or expression, then use its name in a driving dimension.",
    "פותח את ״משתנים ומשוואות״ של החלק. הוסיפו משתנה עם שם וערך או ביטוי, ואז השתמשו בשמו במידה מניעה."],
  customprops: ["Opens the custom properties of the part or assembly. Add, edit or remove name and value pairs, then click Save.",
    "פותח את המאפיינים המותאמים של החלק או ההרכבה. הוסיפו, ערכו או הסירו זוגות של שם וערך, ואז לחצו על שמירה."],
  stepout: ["Exports the exact solids as a STEP file for other CAD programs. The file keeps true curves, not triangles.",
    "מייצא את הגופים המדויקים כקובץ STEP לתוכנות CAD אחרות. הקובץ שומר עקומות אמיתיות, לא משולשים."],
  stlout: ["Exports the part as an STL mesh for 3D printing. Finer settings give smoother curves and larger files.",
    "מייצא את החלק כרשת STL להדפסה בתלת־ממד. הגדרות עדינות יותר נותנות עקומות חלקות יותר וקבצים גדולים יותר."],
  drawing: ["Opens a drawing sheet with views of the part. Add views and dimensions, then print or export the sheet.",
    "פותח גיליון שרטוט עם מבטים של החלק. הוסיפו מבטים ומידות, ואז הדפיסו או ייצאו את הגיליון."],
  assembly: ["Starts an assembly made of parts. Insert components, then connect them with mates.",
    "מתחיל הרכבה שבנויה מחלקים. הכניסו רכיבים, ואז חברו אותם באילוצי הרכבה."],
  mates: ["Connects assembly components so they move the way the real parts do. Pick a face, edge or axis on each component, then the mate type.",
    "מחבר רכיבי הרכבה כך שינועו כמו החלקים האמיתיים. בחרו פאה, קצה או ציר בכל רכיב, ואז את סוג האילוץ."],
  interference: ["Finds where assembly components overlap. Each clash is listed with its volume so you can fix the parts.",
    "מאתר היכן רכיבי ההרכבה חופפים. כל התנגשות מוצגת עם הנפח שלה כדי שתוכלו לתקן את החלקים."],
  explode: ["Spreads assembly components apart to show how they fit together. Add steps that move components, and play them back.",
    "מפריד את רכיבי ההרכבה כדי להראות איך הם מתחברים. הוסיפו שלבים שמזיזים רכיבים, והפעילו אותם."],
  bom: ["Lists every part in the assembly with its quantity. Export the list as a table for ordering.",
    "מציג רשימה של כל החלקים בהרכבה עם הכמות שלהם. ייצאו את הרשימה כטבלה להזמנה."],
};

export const COMMAND_HELP_IDS = Object.freeze(Object.keys(HELP));

export function commandHelp(id) {
  const pair = HELP[id];
  return pair ? (getLang() === "he" ? pair[1] : pair[0]) : "";
}

// Both languages, for the coverage test.
export function commandHelpPair(id) {
  return HELP[id] ? HELP[id].slice() : null;
}

// Append the help to a button's tooltip, once.
export function applyCommandHelp(button, id) {
  const help = commandHelp(id);
  if (!button || !help) return;
  const base = button.title || button.getAttribute("aria-label") || "";
  if (base.includes(help)) return;
  button.title = base ? base + "\n" + help : help;
}
