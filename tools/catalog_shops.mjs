/* Reads a few pages of real shops and makers through the app's own catalogue
   reader and compares with what it read before, so a change that helps one shop
   and breaks another shows at once. Nothing is saved; robots.txt is respected.
     node tools/catalog_shops.mjs            every shop in the list
     node tools/catalog_shops.mjs muuto.com https://new.shop/   some, or a new one
   Not part of `npm run check`: shops change, refuse and go down. */
import { pathToFileURL } from "node:url";
import { CATALOG_AGENT, fetchCatalog } from "../server/catalog_fetch.mjs";

/* shop -> products with a type, a full size and a price in the first step, 2026-12-25 */
export const SHOPS = {
  "https://www.muuto.com/": [12, 9, 0], "https://www.vipp.com/": [12, 12, 12], "https://www.audocph.com/": [12, 10, 12], "https://fermliving.com/": [12, 10, 12],
  "https://www.nardioutdoor.com/": [12, 11, 0], "https://www.montanafurniture.com/": [8, 8, 0], "https://www.houe.com/": [11, 11, 0], "https://www.roche-bobois.com/": [10, 10, 9],
  "https://www.miliboo.com/": [12, 10, 12], "https://www.castlery.com/us/": [12, 12, 12], "https://burrow.com/": [12, 12, 12], "https://floydhome.com/": [11, 8, 10],
  "https://www.sofacompany.com/": [12, 12, 12], "https://www.emu.it/": [90, 119, 4],
  "https://www.warmnordic.com/": [7, 12, 12], "https://www.fogia.com/": [12, 9, 0], "https://www.woud.dk/": [7, 8, 11], "https://www.hollandia.co.il/": [403, 10, 865], "https://www.shpitzer.co.il/": [560, 110, 270],
};
const DEADLINE = 40000, SIDE_BY_SIDE = 6;

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": CATALOG_AGENT, Accept: "text/html,application/json,*/*" }, signal: AbortSignal.timeout(20000) });
  return { ok: r.ok, status: r.status, url: r.url, bytes: new Uint8Array(await r.arrayBuffer()), truncated: false };
}
export async function readShop(url) {
  const end = Date.now() + DEADLINE;
  let read;
  try { read = await fetchCatalog(url, { get, stopped: () => Date.now() > end }); } catch (error) { read = { error: String(error?.cause?.code || error?.name || error) }; }
  const list = read.products || [];
  return { url, error: read.error || "", total: read.total || list.length, late: Date.now() > end, got: [list.filter((p) => p.type).length, list.filter((p) => p.w && p.d && p.h).length, list.filter((p) => p.price).length], list };
}
/** A shop fell behind when a count is under three quarters of what it was. */
export const behind = (got, before) => Boolean(before) && got.some((n, i) => n < before[i] * 0.75);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const asked = process.argv.slice(2), all = Object.keys(SHOPS);
  const queue = asked.length ? asked.flatMap((a) => { const known = all.filter((u) => u.includes(a)); return known.length ? known : [/^https?:/.test(a) ? a : "https://" + a]; }) : all;
  const worse = [];
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
    for (let url; (url = queue.shift());) {
      const r = await readShop(url), before = SHOPS[url], fell = !r.error && !r.late && behind(r.got, before);
      if (fell) worse.push(url);
      console.log(`${fell ? "WORSE" : r.error || r.late ? "  -  " : "  ok "} ${url}  typed/sized/priced ${r.got.join("/")}${before ? " (was " + before.join("/") + ")" : ""} of ${r.total}${r.error ? "  " + r.error : ""}${r.late ? "  slow today" : ""}`);
      if (!before) for (const p of r.list.slice(0, 5)) console.log("        " + [p.name.slice(0, 60), p.type, p.w, p.d, p.h, p.price, p.currency].join(" | "));
    }
  }));
  if (worse.length) { console.log("\nFell behind: " + worse.join(", ")); process.exitCode = 1; }
}
