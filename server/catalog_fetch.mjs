/* GET /api/catalog?url=<page, feed, price list or shop> -> { products, source, kind }
   A PDF catalogue is handed on as it is: the browser reads it.
   GET /api/catalog?model=<a product's 3D file> -> the GLB
   Fetches one address the user typed and answers with the products read from
   it, never with the page itself. A Shopify or WooCommerce shop is read through
   its own public product list, a few pages at a time. robots.txt is obeyed. */
import { distinct, readCatalog, tableProducts, jsonProducts, isPdf, productLinks, readSitemap, isProductPath, sameShop, withoutShelves, furnitureFirst, webUrl } from "../js/catalog/products.js";
import { isGLB } from "../js/model_import/gltf.js";
import { readCurrency } from "../js/catalog/fields.js";

export const CATALOG_AGENT = "ModelForgeCatalog/1.0";
const MAX_BYTES = 40 * 1024 * 1024, MAX_PRODUCTS = 3000, PAGES = 6, PAUSE_MS = 700, LINKED = 12, MAPS = 4;
const MODEL_TYPES = /model\/|octet-stream|gltf|text\/plain|zip/i;
const TYPES = /text\/|pdf|json|xml|csv|spreadsheet|ms-excel|zip|octet-stream/i;

/** Whether robots.txt lets a general agent read `path`. */
export function robotsAllow(text, path) {
  const groups = [];
  let group = null, open = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(raw);
    if (!m) continue;
    if (/^user/i.test(m[1])) { if (!open) groups.push(group = { agents: [], rules: [] }); group.agents.push(m[2].toLowerCase()); open = true; }
    else { open = false; if (group && m[2]) group.rules.push({ allow: /^allow/i.test(m[1]), path: m[2] }); }
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== "*" && a && CATALOG_AGENT.toLowerCase().startsWith(a)));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best = null;
  for (const r of rules) {
    const re = new RegExp("^" + r.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\$(?!$)/g, "\\$"));
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

function robotsGate(get) {
  const robots = new Map();
  const gate = async (target) => {
    const u = new URL(target);
    if (!robots.has(u.origin)) {
      const r = await get(u.origin + "/robots.txt").catch(() => null);
      robots.set(u.origin, r?.ok ? new TextDecoder().decode(r.bytes.subarray(0, 512 * 1024)) : "");
    }
    return robotsAllow(robots.get(u.origin), u.pathname + u.search);
  };
  /** the sitemaps robots.txt names, or the usual address */
  gate.sitemaps = (origin) => { const named = [...(robots.get(origin) || "").matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => webUrl(m[1], origin)).filter((x) => x && sameShop(x, origin)); return named.length ? named : [origin + "/sitemap.xml"]; };
  return gate;
}

/** The 3D file a product page names, and only that: anything but a GLB is refused. */
export async function fetchModel(address, { get }) {
  const url = webUrl(address), allowed = robotsGate(get);
  if (!url) return { error: "bad url", status: 400 };
  if (!(await allowed(url))) return { error: "robots", status: 403 };
  const file = await get(url);
  if (!file.ok) return { error: "site answered " + (file.status || "nothing"), status: 502 };
  if (file.url !== url && !(await allowed(file.url))) return { error: "robots", status: 403 };
  if (file.truncated) return { error: "too large", status: 413 };
  if (!isGLB(file.bytes)) return { error: "not a model", status: 415 };
  return { bytes: file.bytes };
}

/* the product pages a whole shop lists in its sitemap */
/* "/product/x" beside "/es-ES/producto/x" and "/de/produkt/x": the shop's main language, else English */
async function oneLanguage(pages, mixed, allowed) {
  const tongue = (x) => (/^\/([a-z]{2})(?:[-_][a-z]{2})?\//i.exec(new URL(x).pathname) || ["", ""])[1].toLowerCase();
  if (!mixed || new Set(pages.map(tongue)).size < 3) return pages;
  const plain = pages.filter((x) => !tongue(x)), english = pages.filter((x) => tongue(x) === "en"), first = english[0] && new URL(english[0]).pathname.split("/")[1];
  // some shops let only the addresses with a language be read
  const open = async (list) => { for (const x of list.slice(0, 3)) if (await allowed(x)) return true; return false; };
  return plain.length > 9 && (await open(plain)) ? plain : english.length ? english.filter((x) => new URL(x).pathname.split("/")[1] === first) : pages;
}
async function shopPages(home, { get, allowed, stopped }) {
  const { origin, pathname } = new URL(home);
  const queue = allowed.sitemaps(origin).slice(0, MAPS), pages = new Set();
  for (let n = 0; n < queue.length && n < MAPS && !stopped(); n++) {
    if (!(await allowed(queue[n]))) continue;
    const r = await get(queue[n]).catch(() => null);
    if (!r?.ok) continue;
    const { maps = [], pages: found = [] } = readSitemap(new TextDecoder().decode(r.bytes), origin);
    // an index with a map per language: the home page's own one ("it-it"), when it says which
    const tongue = pathname.split("/").filter(Boolean).join("[-_]"), mine = tongue ? maps.filter((x) => new RegExp("[-_/]" + tongue + "(?![a-z])", "i").test(x)) : [];
    const isProducts = (x) => /product/i.test(x), next = (mine.length ? mine : maps).filter((x) => !queue.includes(x));
    queue.splice(n + 1, 0, ...next.filter(isProducts)); queue.push(...next.filter((x) => !isProducts(x))); // the map of the products before the news
    const products = /product/i.test(new URL(queue[n]).pathname);
    for (const page of found) if (new URL(page).pathname.length > 1 && (products || isProductPath(new URL(page).pathname))) pages.add(page);
  }
  // one language of the shop: the one the home page is in
  const here = pathname.replace(/\/?$/, "/"), own = [...pages].filter((x) => new URL(x).pathname.startsWith(here));
  return oneLanguage(own.length ? own : [...pages], here === "/", allowed);
}

/** get(url) -> { ok, status, bytes, url, truncated }. A shop read page by page answers a few
 *  products and `next`: the number to pass as `from` for the ones after them, out of `total`. */
export async function fetchCatalog(address, { get, from = 0, pause = (ms) => new Promise((r) => setTimeout(r, ms)), stopped = () => false }) {
  const url = webUrl(address), allowed = robotsGate(get);
  if (!url) return { error: "bad url", status: 400 };
  if (!(await allowed(url))) return { error: "robots", status: 403 };
  const page = await get(url);
  if (!page.ok) return { error: page.status === 415 ? "not a catalogue" : "site answered " + (page.status || "nothing"), status: page.status === 400 ? 400 : 502 };
  if (page.truncated) return { error: "too large", status: 413 };
  if (page.url !== url && !(await allowed(page.url))) return { error: "robots", status: 403 };
  if (isPdf(page.bytes)) return { bytes: page.bytes, type: "application/pdf" }; // the browser has the PDF reader
  const at = new URL(page.url), base = at.href;
  const head = new TextDecoder().decode(page.bytes.subarray(0, 2 * 1024 * 1024)), html = /^\s*<!doctype html/i.test(head) || /<html/i.test(head.slice(0, 5000)); // Shopify may put a long script before <html>
  const currency = readCurrency((/Shopify\.currency\s*=\s*\{[^}]*"active":"([A-Z]{3})"/.exec(head) || /"priceCurrency"\s*:\s*"([A-Z]{3})"/.exec(head) || /"currency(?:_code)?"\s*:\s*"([A-Z]{3})"/.exec(head) || [])[1]) || "";
  const o = { base, currency };

  let read = null, problem = null;
  try { read = await readCatalog(page.bytes, o); } catch (error) { if (!error?.code) throw error; problem = error.code; }
  let products = read?.kind === "table" ? read.tables.flatMap((t) => tableProducts(t.table, o)) : read?.products || [];
  const single = html && /\/products?\/[^/]+/.test(at.pathname) && products.length > 0;
  if (html && !single) {
    const list = /cdn\.shopify\.com|Shopify\.shop/.test(head) ? { path: (/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/collections\/[^/]+/i.exec(at.pathname) || [""])[0] + "/products.json", size: "limit", per: 250 }
      : /woocommerce|\/wp-json\/wc\//i.test(head) ? { path: "/wp-json/wc/store/v1/products", size: "per_page", per: 100 } : null;
    const more = [];
    for (let n = 1; list && n <= PAGES && !stopped() && more.length < MAX_PRODUCTS; n++) {
      const target = at.origin + list.path + "?" + new URLSearchParams({ [list.size]: list.per, page: n });
      if (!(await allowed(target))) break;
      if (n > 1) await pause(PAUSE_MS);
      const r = await get(target);
      // the shop's own list is there, only not now: its pages would give the same products without their sizes
      if (r.status === 429 && !more.length && !products.length) return { error: "rate limit", status: 422 };
      if (!r.ok || r.truncated) break;
      let data;
      try { data = JSON.parse(new TextDecoder().decode(r.bytes)); } catch { break; }
      const got = Array.isArray(data) ? data : data?.products;
      if (!Array.isArray(got) || !got.length) break;
      more.push(...jsonProducts(data, { ...o, base: at.origin + "/" }));
      if (got.length < list.per) break;
    }
    if (more.length > products.length) products = more;
  }
  let next = 0, total = 0;
  // a list that only shows pictures: read the first products it links to
  if (html && !products.length) {
    let pages = productLinks(head, base);
    if (/^\/(?:[a-z]{2,4}(?:-[a-z]{2})?\/?){0,3}$/i.test(at.pathname)) {
      const last = (x) => new URL(x).pathname.replace(/\/$/, ""), seen = new Set(pages.map(last));
      pages = pages.concat((await shopPages(base, { get, allowed, stopped })).filter((x) => !seen.has(last(x))));
    }
    pages = furnitureFirst(withoutShelves(pages));
    total = pages.length;
    // a dozen pages; when those hold nothing (care guides, samples), a dozen more
    for (let n = from; n < pages.length && n < from + LINKED * (products.length ? 1 : 2) && !stopped(); n++) {
      const target = pages[n];
      next = n + 1;
      if (!(await allowed(target))) continue;
      await pause(PAUSE_MS);
      const r = await get(target).catch(() => null);
      if (r?.status === 429) { next = n; problem = "rate limit"; break; } // the shop asks for a rest: stop here, the next step starts at this page
      if (!r?.ok || r.truncated) continue;
      try { products.push(...((await readCatalog(r.bytes, { ...o, base: r.url || target })).products || []).slice(0, 1)); } catch (error) { if (!error?.code) throw error; }
    }
  }
  const rest = next && next < total && !(problem === "rate limit" && next === from) ? { next, total } : {};
  if (!products.length && (!rest.next || problem === "rate limit")) return { error: problem || "no-products", status: 422 };
  products = distinct(products);
  return { kind: read?.kind || "page", source: base, products: products.slice(0, MAX_PRODUCTS), more: products.length > MAX_PRODUCTS, ...rest };
}

export function createCatalogRoute({ json, safeHttpGet, limiter, remoteAddress, maxInflight = 4, deadlineMs = 40000 }) {
  let inflight = 0;
  return async function catalog(req, u, res) {
    if (req.method !== "GET") return json(res, 405, { error: "method" });
    const address = (u.searchParams.get("url") || u.searchParams.get("model") || "").trim().slice(0, 1000);
    const model = !u.searchParams.get("url"), cap = MAX_BYTES;
    if (!webUrl(address)) return json(res, 400, { error: "bad url" });
    const token = limiter.take(remoteAddress(req));
    if (!token.ok) { res.setHeader("Retry-After", String(Math.ceil(token.retryAfterMs / 1000))); return json(res, 429, { error: "rate limit" }); }
    if (inflight >= maxInflight) { res.setHeader("Retry-After", "5"); return json(res, 503, { error: "busy" }); }
    inflight++;
    const stop = new AbortController(), closed = () => { if (!res.writableEnded) stop.abort(); };
    res.on("close", closed);
    const timer = setTimeout(() => stop.abort(), deadlineMs);
    try {
      const get = async (url) => {
        const r = await safeHttpGet(url, { signal: stop.signal, deadlineMs: 20000, timeoutMs: 15000, maxBytes: cap, binary: true, accept: model ? new RegExp(MODEL_TYPES.source + "|" + TYPES.source, "i") : TYPES,
          headers: { "User-Agent": CATALOG_AGENT, Accept: "text/html,application/json,application/xml,text/csv,*/*;q=0.8", "Accept-Language": "he,en;q=0.9" } });
        return { ...r, bytes: r.bytes || new Uint8Array(), truncated: (r.bytes?.length || 0) >= cap };
      };
      const out = model ? await fetchModel(address, { get }) : await fetchCatalog(address, { get, from: Math.min(5000, Math.max(0, Math.trunc(Number(u.searchParams.get("from"))) || 0)), stopped: () => stop.signal.aborted });
      if (res.destroyed) return;
      if (stop.signal.aborted && out.error) return json(res, 504, { error: "deadline exceeded" });
      if (out.bytes) {
        res.writeHead(200, { "Content-Type": out.type || "model/gltf-binary", "Content-Length": out.bytes.length, "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
        return res.end(out.bytes);
      }
      const { status = 200, ...body } = out;
      json(res, status, body);
    } catch { if (!res.destroyed && !res.headersSent) json(res, 502, { error: "failed" }); }
    finally { clearTimeout(timer); res.off("close", closed); inflight--; }
  };
}
