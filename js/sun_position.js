/* Where the sun really stands: place, calendar date and local clock time in,
   elevation and azimuth out (NOAA's solar equations, good to about 0.1°).
   Pure (no DOM, no three). The choice is stored on the document's workspace
   as S.workspace.sun = { on, date, lat, lon, zone }; lat/lon left null follow
   the site location (js/site.js). With it off, js/view3d/backdrop.js keeps its
   stylised 6-to-18 sun and every older project looks as it did. */
const RAD = Math.PI / 180;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const SUN_CITIES = Object.freeze([
  ["Tel Aviv", "תל אביב", 32.0853, 34.7818, "Asia/Jerusalem"],
  ["Jerusalem", "ירושלים", 31.7683, 35.2137, "Asia/Jerusalem"],
  ["Haifa", "חיפה", 32.794, 34.9896, "Asia/Jerusalem"],
  ["Beersheba", "באר שבע", 31.253, 34.7915, "Asia/Jerusalem"],
  ["Eilat", "אילת", 29.5577, 34.9519, "Asia/Jerusalem"],
  ["London", "לונדון", 51.5074, -0.1278, "Europe/London"],
  ["Paris", "פריז", 48.8566, 2.3522, "Europe/Paris"],
  ["Berlin", "ברלין", 52.52, 13.405, "Europe/Berlin"],
  ["Madrid", "מדריד", 40.4168, -3.7038, "Europe/Madrid"],
  ["Stockholm", "סטוקהולם", 59.3293, 18.0686, "Europe/Stockholm"],
  ["New York", "ניו יורק", 40.7128, -74.006, "America/New_York"],
  ["Chicago", "שיקגו", 41.8781, -87.6298, "America/Chicago"],
  ["Los Angeles", "לוס אנג׳לס", 34.0522, -118.2437, "America/Los_Angeles"],
  ["São Paulo", "סאו פאולו", -23.5505, -46.6333, "America/Sao_Paulo"],
  ["Dubai", "דובאי", 25.2048, 55.2708, "Asia/Dubai"],
  ["Mumbai", "מומבאי", 19.076, 72.8777, "Asia/Kolkata"],
  ["Singapore", "סינגפור", 1.3521, 103.8198, "Asia/Singapore"],
  ["Tokyo", "טוקיו", 35.6762, 139.6503, "Asia/Tokyo"],
  ["Sydney", "סידני", -33.8688, 151.2093, "Australia/Sydney"],
].map(([en, he, lat, lon, zone]) => Object.freeze({ en, he, lat, lon, zone })));

/* Elevation above the horizon and compass azimuth (clockwise from north),
   both in degrees, at a moment in UTC milliseconds. */
export function solarPosition(utc, lat, lon) {
  const century = (utc / 86400000 + 2440587.5 - 2451545) / 36525;
  const meanLong = (280.46646 + century * (36000.76983 + century * 0.0003032)) % 360;
  const anomaly = (357.52911 + century * (35999.05029 - 0.0001537 * century)) * RAD;
  const ecc = 0.016708634 - century * (0.000042037 + 0.0000001267 * century);
  const centre = Math.sin(anomaly) * (1.914602 - century * (0.004817 + 0.000014 * century)) +
    Math.sin(2 * anomaly) * (0.019993 - 0.000101 * century) + Math.sin(3 * anomaly) * 0.000289;
  const node = (125.04 - 1934.136 * century) * RAD;
  const apparent = (meanLong + centre - 0.00569 - 0.00478 * Math.sin(node)) * RAD;
  const tilt = (23 + (26 + (21.448 - century * (46.815 + century * (0.00059 - century * 0.001813))) / 60) / 60 +
    0.00256 * Math.cos(node)) * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(apparent));
  const y = Math.tan(tilt / 2) ** 2, l = meanLong * RAD;
  const equation = 4 / RAD * (y * Math.sin(2 * l) - 2 * ecc * Math.sin(anomaly) +
    4 * ecc * y * Math.sin(anomaly) * Math.cos(2 * l) - 0.5 * y * y * Math.sin(4 * l) -
    1.25 * ecc * ecc * Math.sin(2 * anomaly));
  const minutes = ((utc / 60000) % 1440 + 1440) % 1440;
  const hourAngle = ((minutes + equation + 4 * lon) / 4 - 180) * RAD;
  const p = lat * RAD;
  const sin = Math.sin(p) * Math.sin(declination) + Math.cos(p) * Math.cos(declination) * Math.cos(hourAngle);
  const azimuth = Math.atan2(-Math.cos(declination) * Math.sin(hourAngle),
    Math.sin(declination) * Math.cos(p) - Math.cos(declination) * Math.cos(hourAngle) * Math.sin(p));
  return { elevation: Math.asin(Math.max(-1, Math.min(1, sin))) / RAD, azimuth: (azimuth / RAD + 360) % 360 };
}

const clocks = new Map();
function clock(zone) {
  if (!clocks.has(zone)) {
    let format = null;
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric",
        month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    } catch { /* an unknown zone name from an imported file */ }
    clocks.set(zone, format);
  }
  return clocks.get(zone);
}

export function validZone(zone) {
  return typeof zone === "string" && !!zone && !!clock(zone);
}

/* Minutes a zone's clock runs ahead of UTC at a moment. */
export function zoneOffset(zone, utc) {
  const format = clock(zone);
  if (!format) return 0;
  const p = Object.fromEntries(format.formatToParts(utc).map(part => [part.type, Number(part.value)]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - utc) / 60000);
}

/* UTC milliseconds of a wall-clock hour (0–24, fractional) on a date. */
export function clockToUtc(date, hour, zone) {
  const [, y, m, d] = DATE.exec(date).map(Number), wall = Date.UTC(y, m - 1, d) + hour * 3600000;
  // twice, so an hour next to a clock change uses the offset it falls in
  const first = wall - zoneOffset(zone, wall) * 60000;
  return wall - zoneOffset(zone, first) * 60000;
}

export function validDate(date) {
  const m = DATE.exec(typeof date === "string" ? date : "");
  if (!m) return false;
  const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return at.getUTCFullYear() === +m[1] && at.getUTCMonth() === +m[2] - 1 && at.getUTCDate() === +m[3];
}

/* The zone to assume for a place nobody has named one for: this computer's
   when its clock fits the longitude, otherwise the nautical zone. */
export function guessZone(lon, date, here = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const noon = validDate(date) ? Date.parse(date + "T12:00:00Z") : 0;
  if (validZone(here) && Math.abs(zoneOffset(here, noon) / 60 - lon / 15) <= 1.75) return here;
  const hours = Math.round(lon / 15);
  return hours ? "Etc/GMT" + (hours > 0 ? "-" : "+") + Math.abs(hours) : "Etc/GMT";
}

const inRange = (v, limit) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= limit;

/* What the controls show: the stored choice and the place it resolves to. */
export function sunChoice(state) {
  const saved = state?.workspace?.sun, site = state?.site;
  const own = inRange(saved?.lat, 90) && inRange(saved?.lon, 180);
  const fromSite = !own && inRange(site?.lat, 90) && inRange(site?.lon, 180);
  const lat = own ? saved.lat : fromSite ? site.lat : null, lon = own ? saved.lon : fromSite ? site.lon : null;
  const date = validDate(saved?.date) ? saved.date : null;
  return { on: saved?.on === true, date, lat, lon, fromSite,
    zone: validZone(saved?.zone) ? saved.zone : lon == null ? null : guessZone(lon, date) };
}

/* The place and date that drive the light, or null for the stylised sun. */
export function placedSun(state) {
  const c = sunChoice(state);
  return c.on && c.date && c.lat != null ? c : null;
}

export function sunAt(place, hour) {
  return solarPosition(clockToUtc(place.date, hour, place.zone), place.lat, place.lon);
}

/* Local hours the sun's upper edge crosses the horizon; null where it stays
   up or down all day. */
export function sunTimes(place) {
  const height = hour => sunAt(place, hour).elevation + 0.833;
  let rise = null, set = null, before = height(0);
  for (let k = 1; k <= 144; k++) {
    const after = height(k / 6);
    if (before < 0 !== after < 0) {
      let lo = (k - 1) / 6, hi = k / 6;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (height(mid) < 0 === before < 0) lo = mid;
        else hi = mid;
      }
      if (before < 0) rise ??= hi;
      else set = hi;
    }
    before = after;
  }
  return { rise, set };
}
