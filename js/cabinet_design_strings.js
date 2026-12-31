/* Strings of the cabinet designer's design tools: handle positions, appliance
   classes, several compartments at once, run rules, walls out of plumb, sloped
   ceilings, trim, own boards, grain matching and the two client-facing
   documents. English and Hebrew side by side. */
import { getLang } from "./i18n.js";
import { fmtLen, hebrewUnits } from "./display_units.js";

const D = {
  presetFull: ["You can save up to 30 cabinet presets. Delete one before saving another.", "אפשר לשמור עד 30 תבניות ארון. יש למחוק אחת לפני שמירת תבנית נוספת."],
  // handles
  handlePos: ["Handle position", "מיקום ידיות"],
  hpDoors: ["Doors", "דלתות"], hpDrawers: ["Drawer fronts", "חזיתות מגירה"],
  hpFrom: ["Height measured", "גובה נמדד"],
  from_auto: ["Automatic", "אוטומטי"], from_top: ["From the top of the front", "מראש החזית"], from_middle: ["Middle of the front", "אמצע החזית"],
  from_bottom: ["From the bottom of the front", "מתחתית החזית"], from_floor: ["Centre above the floor", "מרכז מעל הרצפה"],
  hpDist: ["Distance to the hole", "מרחק עד הקדח"], hpFloor: ["Height above the floor", "גובה מעל הרצפה"],
  hpInset: ["Distance from the side edge", "מרחק מהשפה הצדדית"],
  hpDir: ["Direction", "כיוון"], dir_auto: ["Automatic", "אוטומטי"], dir_v: ["Vertical", "אנכי"], dir_h: ["Horizontal", "אופקי"],
  hpAlign: ["Side", "צד"], al_auto: ["Automatic", "אוטומטי"], al_open: ["Opening side", "צד הפתיחה"], al_center: ["Centre", "מרכז"], al_left: ["Left", "שמאל"], al_right: ["Right", "ימין"],
  hpCC: ["Hole spacing", "מרחק בין קדחים"],
  hpOwn: ["Fronts of column {n}", "חזיתות עמודה {n}"], hpDoor: ["Door {n}", "דלת {n}"], hpDrawer: ["Drawer {n}", "מגירה {n}"],
  hpOwnTip: ["Give this front its own position", "לתת לחזית הזו מיקום משלה"], hpFollow: ["Follow the rule", "לפי הכלל"], hpSet: ["Own position", "מיקום משלה"],
  hpNone: ["This handle type has no position to set.", "לסוג הידית הזה אין מיקום לקבוע."],
  hpReset: ["Back to automatic", "חזרה לאוטומטי"], opHandle: ["Handle position", "מיקום ידית"],
  // appliances
  appliance: ["Appliance", "מכשיר"], applNone: ["Not chosen (plain opening)", "לא נבחר (פתח בלבד)"],
  applHelp: ["Common installation sizes of each class. The machine's own installation sheet decides.", "מידות התקנה נפוצות לכל סוג. דף ההתקנה של המכשיר עצמו הוא הקובע."],
  applNiche: ["Opening needed", "פתח נדרש"], applHave: ["Opening now", "הפתח כעת"], applVent: ["Air", "אוורור"],
  ventRear: ["{v} behind", "{v} מאחור"], ventTop: ["{v} above", "{v} מעל"], ventSide: ["{v} each side", "{v} בכל צד"], ventArea: ["grille {v} cm²", "רשת {v} סמ״ר"], ventBelow: ["{v} below", "{v} מתחת"], ventNone: ["none needed", "לא נדרש"],
  applFit: ["Fit the opening", "התאמת הפתח"], applFits: ["The opening fits.", "הפתח מתאים."],
  applNeedW: ["The cabinet has to be at least {v} wide.", "רוחב הארון צריך להיות לפחות {v}."], applNeedD: ["The cabinet has to be {v} deeper.", "הארון צריך להיות עמוק יותר ב־{v}."], applNeedH: ["The cabinet has to be at least {v} high.", "גובה הארון צריך להיות לפחות {v}."],
  applMakeW: ["Make the cabinet {v} wide", "הגדלת רוחב הארון ל־{v}"], applMakeD: ["Make the cabinet {v} deep", "הגדלת עומק הארון ל־{v}"], applMakeH: ["Make the cabinet {v} high", "הגדלת גובה הארון ל־{v}"],
  opAppl: ["Appliance", "מכשיר"], hob: ["Hob in the worktop", "כיריים במשטח"], hobNone: ["None", "ללא"],
  sinkEquipment: ["Inset sink and tap", "כיור שקוע וברז"],
  sinkShelf: ["The sink basin intersects a shelf. Leave {v} clear below the worktop surface.", "אגן הכיור חוצה מדף. יש להשאיר מרווח של {v} מתחת לפני המשטח."],
  sinkSides: ["The sink basin intersects a cabinet side or divider.", "אגן הכיור חוצה דופן או מחיצה בארון."],
  sinkBack: ["The sink needs more space behind the opening for the tap.", "נדרש מרווח גדול יותר מאחורי פתח הכיור לברז."],
  ni_narrow: ["{a}: the opening is {have} wide and needs {need}", "{a}: רוחב הפתח {have}, נדרש {need}"],
  ni_wide: ["{a}: the opening is {have} wide; more than {need} leaves a visible gap", "{a}: רוחב הפתח {have}; מעל {need} נשאר רווח גלוי"],
  ni_low: ["{a}: the opening is {have} high and needs {need}", "{a}: גובה הפתח {have}, נדרש {need}"],
  ni_tall: ["{a}: the opening is {have} high; the class needs {need}", "{a}: גובה הפתח {have}; לסוג הזה מספיק {need}"],
  ni_shallow: ["{a}: {have} deep inside, {need} needed with its ventilation gap", "{a}: עומק פנימי {have}, נדרש {need} כולל מרווח האוורור"],
  ni_notFloor: ["{a} stands on the floor: put it in the bottom compartment", "{a} עומד על הרצפה: יש למקם בתא התחתון"],
  ni_reach: ["{a}: its foot is {have} above the floor; {need}–{most} is comfortable", "{a}: התחתית בגובה {have} מהרצפה; נוח בין {need} ל־{most}"],
  topJoint: ["A worktop joint runs through an opening: move the opening or shorten the run", "חיבור במשטח עובר דרך פתח: יש להזיז את הפתח או לקצר את הרצף"],
  topRail: ["The opening leaves no room for a rail in front of it or behind it: the sides need another tie", "הפתח לא משאיר מקום לקושרת לפניו או מאחוריו: דרוש חיבור אחר בין הדפנות"],
  ni_hobEdge: ["{a}: the cut-out is {have} from the end of the worktop; keep {need}", "{a}: החיתוך במרחק {have} מקצה המשטח; יש להשאיר {need}"],
  ni_hobBack: ["{a}: needs a cabinet at least {need} deep", "{a}: דרוש ארון בעומק {need} לפחות"],
  ni_hobWide: ["{a}: the cut-out passes over the cabinet's sides; {need} of width clears them", "{a}: החיתוך עובר מעל דופנות הארון; רוחב {need} מונע זאת"],
  ni_hobDrawer: ["{a}: keep {need} of air between the hob and the drawer under it", "{a}: יש להשאיר {need} אוויר בין הכיריים למגירה שמתחת"],
  // several compartments
  several: ["Select several", "בחירת כמה תאים"], severalOff: ["Stop selecting", "סיום בחירה"], severalTip: ["Or Ctrl+click / Shift+click compartments in the drawing", "או Ctrl+לחיצה / Shift+לחיצה על תאים בשרטוט"],
  picked: ["{n} compartments selected", "{n} תאים נבחרו"], picked1: ["1 compartment selected", "תא אחד נבחר"], pickMore: ["Click more compartments, or a column's header for the whole column.", "לחצו על תאים נוספים, או על כותרת עמודה לבחירת כולה."],
  mType: ["Type", "סוג"], mixed: ["Mixed", "מעורב"], mHeight: ["Height of each", "גובה כל תא"], mCount: ["Count in each", "כמות בכל תא"], mDoor: ["Front of their columns", "חזית העמודות"],
  mEven: ["Even heights", "גבהים שווים"], mCopy: ["First one into all", "הראשון לכולם"], mCopyTip: ["Copy what the first selected compartment holds into the others", "העתקת תכולת התא הראשון שנבחר לכל האחרים"], mAll: ["Select all", "בחירת הכול"], mSame: ["All of this type", "כל התאים מסוג זה"], mClear: ["Clear", "ניקוי"], mDelete: ["Delete", "מחיקה"],
  mSkipped: ["{n} left as they were: no room", "{n} נשארו ללא שינוי: אין מקום"], opMulti: ["Several compartments", "כמה תאים"],
  // run rules
  runRules: ["Align the run", "יישור הרצף"], runAlone: ["This cabinet stands alone. Rules apply once cabinets stand side by side at the same height and depth.", "הארון עומד לבדו. הכללים פועלים כשארונות צמודים באותו גובה ועומק."],
  runHelp: ["Unit {i} of {n}. The other units follow this one for every rule that is on, now and after each edit.", "יחידה {i} מתוך {n}. שאר היחידות הולכות אחרי הארון הזה בכל כלל פעיל, עכשיו ואחרי כל עריכה."],
  rule_plinth: ["Plinth height and type", "גובה וסוג סוקל"], rule_gap: ["Gap between fronts", "מרווח בין חזיתות"], rule_handles: ["Handles and their position", "ידיות ומיקומן"], rule_fronts: ["Front style, colour and board", "סגנון, צבע ולוח חזית"], rule_lines: ["Compartment and drawer lines", "קווי תאים ומגירות"],
  runDiff: ["Unit {n} differs", "יחידה {n} שונה"], runOk: ["The run lines up.", "הרצף מיושר."], opRules: ["Run alignment", "יישור רצף"], runNow: ["Align once", "יישור חד־פעמי"],
  ruleMiss: ["Unit {n} of the run does not follow: {r}", "יחידה {n} ברצף לא מיושרת: {r}"],
  // walls out of plumb
  walls: ["Walls out of plumb", "קירות לא ישרים"], wallsHelp: ["Measure the opening at two or more heights. The left offset is how far the left wall falls away from a plumb line (minus when it leans in); the back gap is the same for the back wall.", "מדדו את הפתח בשני גבהים או יותר. סטיית שמאל היא כמה הקיר השמאלי מתרחק מקו אנך (מינוס כשהוא נוטה פנימה); רווח אחורי הוא אותו דבר לקיר האחורי."],
  wallsOn: ["Fit between walls", "התאמה בין קירות"], mY: ["Height", "גובה"], mW: ["Width", "רוחב"], mL: ["Left offset", "סטיית שמאל"], mB: ["Back gap", "רווח אחורי"], mAdd: ["Add a height", "הוספת גובה"], mDel: ["Remove this height", "הסרת הגובה"],
  fillL: ["Filler on the left", "פנל מילוי משמאל"], fillR: ["Filler on the right", "פנל מילוי מימין"], fillMin: ["Narrowest filler", "מילוי מינימלי"], fillSpare: ["Extra width for scribing", "תוספת רוחב להתאמה"],
  planBody: ["Widest run that fits: {v}", "רוחב מרבי שנכנס: {v}"], planNow: ["The run is {v} wide.", "רוחב הרצף {v}."], planSide: ["{s}: board {b}, scribed from {a} to {c}", "{s}: לוח {b}, קנט משתנה מ־{a} עד {c}"], planBack: ["The back wall leans {v}; scribe or pack behind the sides.", "הקיר האחורי נוטה {v}; יש להתאים או למלא מאחורי הדפנות."],
  planUse: ["Make the cabinet {v} wide", "התאמת רוחב הארון ל־{v}"], opWalls: ["Walls out of plumb", "קירות לא ישרים"],
  fitWide: ["The run is {v} too wide for the measured opening", "הרצף רחב ב־{v} מהפתח שנמדד"], fitRows: ["Measure the opening at two heights at least", "יש למדוד את הפתח בשני גבהים לפחות"], fitFiller: ["The {s} filler is {v} wide; a wider cabinet or another column would use the space", "פנל המילוי מ{s} ברוחב {v}; ארון רחב יותר או עמודה נוספת ינצלו את המקום"],
  left: ["left", "שמאל"], right: ["right", "ימין"],
  // sloped ceiling
  slope: ["Sloped ceiling", "תקרה משופעת"], slopeSide: ["Low side", "הצד הנמוך"], sl_none: ["No slope", "ללא שיפוע"], sl_left: ["Left", "שמאל"], sl_right: ["Right", "ימין"], sl_back: ["Back", "אחור"],
  slopeLow: ["Height at the low side", "גובה בצד הנמוך"], slopeRun: ["Reaches full height after", "מגיע לגובה מלא אחרי"], slopeInfo: ["Angle {a}°. Boards, back and doors are cut to it.", "זווית {a}°. הלוחות, הגב והדלתות נחתכים בהתאם."], opSlope: ["Sloped ceiling", "תקרה משופעת"],
  sf_blocked_corner: ["A corner unit cannot follow a sloped ceiling", "ארון פינה לא יכול ללכת לפי תקרה משופעת"], sf_blocked_float: ["Floating shelves do not need a slope", "מדפים צפים לא נחתכים לשיפוע"], sf_blocked_worktop: ["A unit with a worktop cannot follow a sloped ceiling", "יחידה עם משטח עבודה לא יכולה ללכת לפי תקרה משופעת"], sf_badSlope: ["The slope has to start below the cabinet's height", "השיפוע צריך להתחיל מתחת לגובה הארון"],
  sf_clash: ["The slope runs through: {k}", "השיפוע עובר דרך: {k}"], sf_hingeRoom: ["The cut door has no room for two hinges", "בדלת החתוכה אין מקום לשני צירים"], sf_swing: ["The door is hinged on its low side and will hit the slope: change its hinge side", "הדלת תלויה בצד הנמוך ותיתקע בשיפוע: יש להחליף צד ציר"], sf_shelfEnd: ["Shelves near the ceiling are shorter", "מדפים סמוך לתקרה קצרים יותר"], sf_doorType: ["This door type cannot be cut to a slope; use a hinged door", "סוג הדלת הזה לא נחתך לשיפוע; השתמשו בדלת צירים"], sf_slab: ["Doors cut by the slope are plain slabs", "דלתות שהשיפוע חותך הן לוח חלק"],
  kind_drawer: ["drawer", "מגירה"], kind_appliance: ["appliance", "מכשיר"], kind_tv: ["television", "טלוויזיה"], kind_safe: ["safe", "כספת"], kind_rail: ["hanging rail", "מוט תלייה"], kind_other: ["fitting", "אביזר"],
  // trim
  trim: ["Cornice, light rail & end panels", "קרניז, סינר ודופנות גמר"], cornice: ["Cornice height", "גובה קרניז"], corniceOut: ["Cornice stands out", "בליטת קרניז"], pelmet: ["Light rail height", "גובה סינר תאורה"], zeroNone: ["0 = none", "0 = ללא"], returns: ["Turn back at", "חזרה לקיר ב"], rt_both: ["Both ends", "שני הקצוות"], rt_left: ["Left end", "קצה שמאל"], rt_right: ["Right end", "קצה ימין"], rt_none: ["No end", "ללא"],
  endL: ["End panel on the left", "דופן גמר משמאל"], endR: ["End panel on the right", "דופן גמר מימין"], trimRun: ["For the whole run of {n} units.", "לכל הרצף, {n} יחידות."], opTrim: ["Trim", "גמרים"],
  tw_corniceTop: ["A cornice is not made on a unit with a worktop", "לא מייצרים קרניז על יחידה עם משטח"], tw_corniceSlope: ["A cornice is not made under a sloped ceiling", "לא מייצרים קרניז מתחת לתקרה משופעת"], tw_pelmet: ["A light rail needs a wall-hung unit", "סינר תאורה דורש יחידה תלויה"], tw_corner: ["Trim is not made for a corner unit", "לא מייצרים גמרים לארון פינה"],
  // grain
  grain: ["Match the grain across fronts", "התאמת כיוון סיב בין חזיתות"], grainTip: ["The fronts of each column are cut from one board, in order", "חזיתות כל עמודה נחתכות מלוח אחד, לפי הסדר"], opGrain: ["Grain matching", "התאמת סיב"],
  gw_nothing: ["No column has two plain fronts to match", "אין עמודה עם שתי חזיתות חלקות להתאמה"], gw_plain: ["The front board has no grain", "ללוח החזית אין סיב"], gw_split: ["The fronts of this column are longer than a sheet; the grain breaks once", "חזיתות העמודה ארוכות מלוח שלם; הסיב נקטע פעם אחת"],
  // own boards
  boards: ["My boards", "הלוחות שלי"], boardsHelp: ["Add a supplier's board once; it is then used for the picture, the cut plan and the price.", "מוסיפים לוח של ספק פעם אחת; הוא משמש להדמיה, לתוכנית הניסור ולמחיר."],
  bAdd: ["Add a board", "הוספת לוח"], bEdit: ["Edit", "עריכה"], bRemove: ["Remove from my boards", "הסרה מהלוחות שלי"], bUseF: ["Use for fronts", "לחזיתות"], bUseC: ["Use for carcass", "לגוף"], bSave: ["Save board", "שמירת לוח"], bCancel: ["Cancel", "ביטול"],
  bName: ["Name", "שם"], bSupplier: ["Supplier", "ספק"], bCode: ["Code", "קוד"], bColour: ["Colour", "צבע"], bPicture: ["Picture of the surface", "תמונת המשטח"], bPictureW: ["Picture width in reality", "רוחב התמונה במציאות"], bNoPicture: ["Remove picture", "הסרת תמונה"], bGrain: ["Has a grain direction", "יש כיוון סיב"], bLen: ["Sheet length", "אורך לוח"], bWid: ["Sheet width", "רוחב לוח"], bThk: ["Thickness", "עובי"], bPrice: ["Price per sheet (₪)", "מחיר ללוח (₪)"],
  bNeedName: ["Give the board a name.", "יש לתת ללוח שם."], bBad: ["Check: {f}", "יש לבדוק: {f}"], bPictureBad: ["This picture could not be read.", "לא ניתן לקרוא את התמונה."], bNotStored: ["Saved in this project only: the browser's storage is full.", "נשמר רק בפרויקט הזה: האחסון בדפדפן מלא."], bInUse: ["Used in this project", "בשימוש בפרויקט"], opBoard: ["Board", "לוח"],
  bTop: ["Also for worktops", "מתאים גם למשטח עבודה"], shOpen1: ["1 opening to cut out", "פתח אחד לחיתוך"], shOpen: ["{n} openings to cut out", "{n} פתחים לחיתוך"], shOutline: ["cut to the drawn outline", "חיתוך לפי קו המתאר"], shBevel: ["{a}° bevelled end", "קצה בזווית {a}°"], shMitre: ["{n} mitred ends", "{n} קצוות גרונג"], shMitre1: ["1 mitred end", "קצה גרונג אחד"], shape: ["Shape", "צורה"],
  bMissing: ["A board of this design is missing here; choose another", "לוח מהתכנון חסר כאן; יש לבחור אחר"], bFrontT: ["Fronts are built 18 mm thick; this board is {v}", "החזיתות נבנות בעובי 18 מ״מ; הלוח הזה {v}"],
  go_handles: ["Handle positions need a cabinet with doors or drawers", "מיקום ידיות דורש ארון עם דלתות או מגירות"], go_trim: ["Trim is not made for this kind of cabinet", "לא מייצרים גמרים לסוג ארון זה"], go_grain: ["Grain matching needs fronts", "התאמת סיב דורשת חזיתות"],
  go_appliance: ["Pick a compartment and set its type to Appliance first", "בחרו תא והגדירו אותו קודם כמכשיר"], go_hob: ["A hob needs a cabinet with a worktop", "כיריים דורשות ארון עם משטח"],
  // site pane
  site: ["Site & run", "אתר ורצף"], siteTip: ["Run alignment, walls out of plumb and sloped ceilings", "יישור רצף, קירות לא ישרים ותקרות משופעות"],
  clientPage: ["Client page", "דף ללקוח"], installation: ["Installation drawing", "שרטוט התקנה"],
  // documents
  scope: ["Show", "מה להציג"], scope_unit: ["This cabinet", "הארון הזה"], scope_run: ["The whole run", "כל הרצף"], scope_all: ["All cabinets", "כל הארונות"],
  cpHelp: ["A page to show the client: pictures, sizes and materials, no workshop data. Saved with the project.", "דף להצגה ללקוח: תמונות, מידות וחומרים, ללא נתוני ייצור. נשמר עם הפרויקט."],
  cpPriceGap: ["The price is left out: some boards have no matching sheet or do not fit on one. See Checks and the cut plan.", "המחיר לא מוצג: ללוחות מסוימים אין פלטה תואמת או שאינם נכנסים בה. ראו בדיקות ותוכנית ניסור."],
  cpCopy: ["Copy the name and layout", "העתקת השם והפריסה"], cpCopyPick: ["From another cabinet…", "מארון אחר…"],
  cpTitle: ["Title", "כותרת"], cpClient: ["Client", "לקוח"], cpNote: ["Note to the client", "הערה ללקוח"], cpPrice: ["Show the price", "הצגת מחיר"], cpSizes: ["Show sizes", "הצגת מידות"], cpDefault: ["Your new cabinets", "הארונות החדשים שלכם"], cpFor: ["Prepared for", "הוכן עבור"], cpDate: ["Date", "תאריך"],
  cpFront: ["Front view", "מבט חזית"], cpUnits: ["What is included", "מה כלול"], cpMaterials: ["Materials and colours", "חומרים וצבעים"], cpHardware: ["Fittings", "פרזול"], cpAppl: ["Prepared for appliances", "הכנה למכשירים"], cpTotal: ["Estimated price", "מחיר משוער"], cpTotalNote: ["An estimate including VAT; the signed quote decides.", "אומדן כולל מע״מ; הצעת המחיר החתומה היא הקובעת."],
  cpApprove: ["Approved by the client", "אישור הלקוח"], cpSign: ["Name, signature and date", "שם, חתימה ותאריך"], cpFronts: ["Fronts", "חזיתות"], cpCarcass: ["Inside", "פנים"], cpTop: ["Worktop", "משטח"], cpHandle: ["Handles", "ידיות"], cpHinge: ["Hinges", "צירים"], cpSlide: ["Drawer runners", "מסילות"], cpUnit: ["Cabinet", "ארון"], cpContents: ["Contents", "תכולה"], opClient: ["Client page", "דף ללקוח"],
  inHelp: ["For the fitter: heights from the floor, unit joints, fillers to scribe, trim and appliance openings.", "למתקין: גבהים מהרצפה, חיבורי יחידות, מילויים להתאמה, גמרים ופתחי מכשירים."],
  inElev: ["Elevation", "חזית"], inPlan: ["Plan", "מבט על"], inUnits: ["Units, left to right", "יחידות, משמאל לימין"], inNo: ["No.", "מס׳"], inFrom: ["Starts at", "מתחיל ב"], inW: ["Width", "רוחב"], inH: ["Height", "גובה"], inD: ["Depth", "עומק"], inBottom: ["Underside above floor", "תחתית מעל הרצפה"], inTop: ["Top above floor", "ראש מעל הרצפה"], inWeight: ["Weight (kg)", "משקל (ק״ג)"], inFix: ["Fixings", "עוגנים"],
  inScribe: ["Fillers to scribe", "מילויים להתאמה"], inScribeHelp: ["Width of the filler at each height above the floor, after scribing.", "רוחב המילוי בכל גובה מעל הרצפה, אחרי ההתאמה."], inTrim: ["Trim", "גמרים"], inPart: ["Part", "חלק"], inLen: ["Length", "אורך"], inMitre: ["Mitred ends", "קצוות גרונג"], inQty: ["Qty", "כמות"], inAppl: ["Appliances", "מכשירים"], inOpening: ["Opening w × h × d", "פתח ר × ג × ע"], inFoot: ["Foot above floor", "תחתית מעל הרצפה"], inSteps: ["Order of work", "סדר העבודה"],
  st_level: ["Find the highest point of the floor and mark a level line at the top of the plinth ({v}).", "מוצאים את הנקודה הגבוהה ברצפה ומסמנים קו מפולס בראש הסוקל ({v})."], st_hang: ["Mark a level line {v} above the floor: the underside of the hung units.", "מסמנים קו מפולס בגובה {v} מהרצפה: תחתית היחידות התלויות."], st_join: ["Set the units from the left, level each one and join neighbours through their sides.", "מציבים את היחידות משמאל, מפלסים כל אחת ומחברים שכנות דרך הדפנות."], st_fix: ["Fix every unit to the wall; tall units against tipping.", "מקבעים כל יחידה לקיר; יחידות גבוהות נגד התהפכות."], st_scribe: ["Scribe the fillers to the wall by the table, then fit them.", "מתאימים את המילויים לקיר לפי הטבלה ומרכיבים."], st_ends: ["Fit the end panels.", "מרכיבים את דופנות הגמר."], st_top: ["Fit the worktop; make the marked cut-outs by the appliance's own template.", "מרכיבים את המשטח; פותחים את החיתוכים לפי תבנית המכשיר."], st_trim: ["Fit the cornice and light rail, mitres first.", "מרכיבים קרניז וסינר תאורה, תחילה הגרונגים."], st_appl: ["Slide the appliances in and check the ventilation gaps in the table.", "מכניסים את המכשירים ובודקים את מרווחי האוורור שבטבלה."], st_doors: ["Hang and adjust the fronts last.", "לבסוף תולים ומכוונים את החזיתות."],
  floor: ["Floor", "רצפה"], unitN: ["Unit {n}", "יחידה {n}"], ceilingLine: ["Ceiling", "תקרה"], notToScale: ["Do not scale from print", "אין למדוד מההדפסה"],
};

export function desT(key, vars) {
  const pair = D[key];
  if (!pair) return key;
  let out = pair[getLang() === "he" ? 1 : 0];
  for (const k in vars || {}) out = out.replace("{" + k + "}", () => String(vars[k]));
  return out;
}
/* What a cut size alone does not say about a shaped board. */
export function shapeNote({ outline, bevel, mitre, holes } = {}) {
  return [outline && desT("shOutline"), bevel && desT("shBevel", { a: bevel }), mitre && desT(mitre === 1 ? "shMitre1" : "shMitre", { n: mitre }), holes && desT(holes === 1 ? "shOpen1" : "shOpen", { n: holes })].filter(Boolean).join(" · ");
}
// in a Hebrew sentence a bare "560 mm" reads "mm 560": the length is isolated
export const desLen = (cm) => {
  const t = fmtLen(cm, { domain: "cabinet" });
  return getLang() === "he" ? "\u2068" + hebrewUnits(t) + "\u2069" : t;
};
export const desKeys = () => Object.keys(D);
