/* Turns what was read (rows, a feed, a page) into products:
   { id, sku, gtin, name, brand, series, category, w, d, h, color, colorName,
     material, price, currency, url, image, model, seller, weight, stock,
     type, variant, how, issues: [] }
   Sizes are cm in the app's frame: width along the front, depth, height. */
import { normalizeText, parseJsonLd, htmlToText, pageTitle, decodeEntities } from "../prodsize.js";
import { CATALOG_FIELDS, findHeader, frontSize, guessTableUnit, nameFront, pageSize, readColor, readCurrency, readHeader, readLength, readPrice, readSizeText, sizeOrder, englishSides, ownWords } from "./fields.js";
import { matchType, matchVariant } from "./match.js";
import { readPdf } from "./pdf.js";
import { webUrl } from "./placing.js";
import { CatalogError, parseDelimited, parseXML, decodeText, readXlsx, xmlFind, MAX_ROWS } from "./tables.js";

export { webUrl };
export const isPdf = (bytes) => bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

const text = (v, max = 160) => normalizeText(decodeEntities(String(v ?? ""))).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
function hash(s) { let a = 2166136261; for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 16777619) >>> 0; return a.toString(36); }

const ROUND = /\bround\b|\brund(er|e|es)?\b|עגול/i;
const SOFA = /\b(?:sofa|couch)|ספ[הת](?![א-ת])/i;
const FLAT = /rug|carpet|mirror|art|poster|tv|clock|shelf|curtain|שטיח|מראה|תמונה|טלוויזיה|שעון|מדף|וילון/i;
/** raw = values by field name (js/catalog/fields.js), units = { field: unit }.
 *  o = { unit, order, currency, brand, seller, base, types: { type: [variant ids] } } */
const UPRIGHT = /^(chair|officeChair|barstool)$/, TALL = /^(bookshelf|wardrobe|tall|coatRack)$/;
export function makeProduct(raw, o = {}) {
  const units = o.units || {}, own = raw.unit || o.unit, sizes = {};
  for (const f of ["w", "d", "h", "l", "dia"]) { const v = readLength(raw[f], units[f] || own); if (v !== null) sizes[f] = v; }
  if (raw.size) for (const [f, v] of Object.entries(readSizeText(raw.size, units.size || own, o.order))) if (sizes[f] === undefined && v) sizes[f] = v;
  const name = text(raw.name), note = text(raw.note, 4000), image = imageAddress(raw.image);
  // "Karma (90): … Karma (140): …": the block of the mattress this one has
  const bed = SOFA.test(name) && /(\d{2,3})\s*[x×*\/]\s*(?:19|20)\d/i.exec([raw.size, name, raw.color].join(" ")), block = bed ? note.indexOf("(" + bed[1] + ")") : -1;
  if (Object.keys(sizes).length < 2) { // the size is often in the words only
    const described = SOFA.test(name) ? note.replace(/(?:mattress|מזרן|מזרון)[^.·|]{0,40}?\d{2,3}\s*[x×*\/]\s*\d{2,3}/gi, " ") : note;
    // "3x3 Solana" is a fabric sample; only a rug is sold as 2x3 without saying metres
    const named = /rug|carpet|שטיח/i.test(name + " " + (raw.category || "")) ? name : name.replace(/(?<![\d.,])\d\s*[x×]\s*\d(?![\d.,]|\s*(?:m\b|מ))/gi, " ");
    for (const words of [named, ...(block > 0 ? [note.slice(block)] : []), described]) {
      const found = readSizeText(words);
      // free text also names seats, legs and boxes: a few cm is not a sofa
      for (const [f, v] of Object.entries(found)) if (sizes[f] === undefined && (v >= 10 || Object.values(found).filter((x) => x >= 10).length > 1 && v >= 1.5 && FLAT.test(name + " " + (raw.category || "")))) sizes[f] = v;
      if (Object.keys(sizes).length > 1) break;
    }
  }
  const p = { sku: text(raw.sku, 60) || (/[-/]([a-z]?\d{6,14})\/?$/i.exec(String(raw.url || "").split(/[?#]/)[0]) || [])[1] || "", gtin: (/^\D*(\d{8}|\d{12,14})\D*$/.exec(String(raw.gtin ?? "").replace(/[\s-]/g, "")) || [])[1] || "", name, brand: text(raw.brand, 60) || o.brand || "", series: text(raw.series, 60),
    category: text(raw.category, 120), colorName: text(raw.color, 60), material: text(raw.material, 80), url: webUrl(raw.url, o.base), image: image ? webUrl(image.split(/[,;]\s*(?=https?:)/)[0], o.base) : "",
    model: /\.(glb|gltf|obj|stl)(\?|$)/i.test(raw.model || "") ? webUrl(raw.model, o.base) || text(raw.model, 200) : "", seller: text(raw.seller, 60) || o.seller || "" };
  // 0.01 stands for "ask us"
  const real = (v) => { const n = readPrice(v); return n >= 1 ? n : null; }, price = real(raw.price), sale = real(raw.salePrice);
  p.price = sale && price && sale < price ? sale : price ?? sale;
  p.currency = p.price ? readCurrency(raw.salePrice) || readCurrency(raw.price) || readCurrency(raw.currency) || units.currency || o.currency || "" : "";
  if (raw.stock !== undefined && raw.stock !== "") p.stock = /out|sold|discontinu|false|לא במלאי|אזל|^0$/i.test(String(raw.stock)) ? "out" : "in";
  const match = matchType({ ...p, note }, sizes), size = frontSize(sizes, match.type);
  if (match.type === "sofa" && size.w == null && size.d == null && note) { // only its mattress was given: the sofa itself may be described further on
    const said = readSizeText((block > 0 ? note.slice(block) : note).replace(/\d{2,3}\s*[x×*\/]\s*(?:19|20)\d(?!\d)/gi, " "));
    for (const f of ["w", "d", "h"]) if (said[f] >= 40) size[f] ??= said[f];
  }
  // "86 x 57.5 x 52" on a chair, "200 x 80 x 35" on a bookcase: nobody said so, but the height stands first
  if ((UPRIGHT.test(match.type || "") && size.w >= 70 && size.d <= 65 && size.h <= 62 && size.h > 20) || (TALL.test(match.type || "") && size.w >= 100 && size.h <= 65 && size.d > size.h)) [size.h, size.w, size.d] = [size.w, size.d, size.h];
  // a round table's two numbers are its diameter and its height; a set of two has two diameters
  if (ROUND.test(name + " " + (raw.category || "")) && /table|coffee/i.test(match.type || "") && size.h == null && size.w && size.d && size.w !== size.d && sizes.dia === undefined) {
    if (!/\b(set|pair|nest)/i.test(name) && !/סט|זוג|צמד/.test(name) && size.d >= 25 && size.d <= 80) size.h = size.d;
    else size.w = /\bset|\bpair|\bnest|סט|זוג|צמד/i.test(name) ? Math.max(size.w, size.d) : Math.min(size.w, size.d); // one that opens stands closed
    size.d = size.w;
  }
  if (size.w == null && size.d && (match.type === "roundTable" || ROUND.test(name))) size.w = size.d; // "D50 x H45": the diameter
  if (size.w == null && size.d == null) { const w = nameFront(name, match.type); if (w) { size.w = w; if (match.type === "roundTable") size.d = w; } }
  Object.assign(p, { w: size.w ?? null, d: size.d ?? null, h: size.h ?? null, color: readColor(p.colorName) || readColor(name) || readColor(p.material), type: match.type, how: match.how });
  p.variant = match.type ? matchVariant(match.type, p, o.types?.[match.type]) : null;
  if (raw.sizeFrom) p.sizeFrom = raw.sizeFrom;
  p.issues = [...(name ? [] : ["name"]), ...["w", "d", "h"].filter((f) => p[f] === null), ...(match.type ? [] : ["type"]), ...(match.part ? ["part"] : []), ...(p.url ? [] : ["url"])];
  const code = p.sku && p.gtin ? [p.sku, p.gtin].join("|") : p.sku || p.gtin;
  p.id = "p_" + hash([p.brand, code || [p.name, p.w, p.d, p.h, p.colorName].join("|")].join("|").toLowerCase());
  return p;
}
export function productFamily(p) {
  return JSON.stringify([p.brand || "", p.seller || "", p.sku || p.gtin || p.name]);
}

const locale = /^(https?:\/\/[^/]+)\/([a-z]{2}(?:-[a-z]{2})?)\//i;
const pageKey = p => (p.url || "").replace(locale, "$1/");

// A name alone can be a translation. A shared photo or page can also tie
// together translations with different slugs or different automatic matches.
export function sameListing(a, b) {
  if (a.gtin && b.gtin && a.gtin !== b.gtin) return false;
  if (a.image && b.image) return a.image === b.image;
  if (a.type && b.type && a.type !== b.type) return false;
  if (!a.url || !b.url || a.name === b.name || pageKey(a) === pageKey(b)) return true;
  const left = locale.exec(a.url), right = locale.exec(b.url);
  return !!left && !!right && left[1] === right[1] && left[2] !== right[2];
}

/* Keep the later language within a reading, or the first when reading on.
   Only use price to distinguish simultaneous offers of the same variant. */
export function distinct(list, keep = false) {
  const groups = new Map(), rows = [], families = new Map();
  // Group the strongest evidence first. A sparse translation must never
  // replace the reference used to tell two pictured products apart.
  const ordered = list.map((p, index) => ({
    p, index, evidence: JSON.stringify([p.image || "", pageKey(p), p.type || "", p.name]),
  })).sort((a, b) => a.evidence < b.evidence ? 1 : a.evidence > b.evidence ? -1 : 0);
  for (const { p, index } of ordered) {
    if (!p.name && !p.sku) continue;
    const family = productFamily(p);
    const variant = JSON.stringify([family, p.w, p.d, p.h, p.colorName, p.gtin || ""]);
    const key = JSON.stringify([variant, p.price, p.currency]);
    const group = groups.get(key) || [];
    const had = group.find(row => sameListing(row.reference, p));
    if (had) {
      had.first = Math.min(had.first, index);
      if (keep ? index < had.index : index > had.index) {
        had.product = p;
        had.index = index;
      }
      continue;
    }
    const row = { reference: p, product: p, index, first: index, family, variant, group };
    group.push(row);
    groups.set(key, group);
    rows.push(row);
    families.set(family, (families.get(family) || 0) + 1);
  }
  const offers = new Map();
  for (const row of rows) {
    const p = row.reference;
    const evidence = row.group.length > 1 ? [p.image || pageKey(p) || p.type] : [];
    if (row.group.some(other => other !== row && (other.reference.image || pageKey(other.reference)) === evidence[0])) {
      evidence.push(p.type);
    }
    row.identity = JSON.stringify([row.variant, ...evidence]);
    offers.set(row.identity, (offers.get(row.identity) || 0) + 1);
  }
  return rows.sort((a, b) => a.first - b.first).slice(0, MAX_ROWS).map(({ product: p, family, identity }) => {
    if (families.get(family) === 1 && !p.seller) return p;
    const key = offers.get(identity) === 1 ? identity : JSON.stringify([identity, p.price, p.currency]);
    return { ...p, id: "p_" + hash(key) };
  });
}

/* ---- tables ---- */
export function readTable(rows, links = []) {
  const header = findHeader(rows);
  if (!header) return null;
  // a list without a name column has the name in its description
  if (!header.columns.some((x) => x?.field === "name")) { const said = header.columns.find((x) => x?.field === "note") || header.columns.find((x) => x?.field === "series"); if (said) said.field = "name"; }
  const columns = header.columns, top = rows[header.row], body = rows.slice(header.row + 1), units = {};
  let order = "wdh";
  columns.forEach((c, i) => { if (c?.unit) units[c.field] = c.unit; if (c?.currency) units.currency = c.currency; if (c?.field === "size") order = sizeOrder(top[i]); });
  const bare = []; // sizes that state no unit anywhere
  columns.forEach((c, i) => { if (c && ["w", "d", "h", "l", "dia"].includes(c.field) && !c.unit) body.forEach((r) => { if (/^\d+([.,]\d+)?$/.test(r[i] || "")) bare.push(Number(r[i].replace(",", "."))); }); });
  return { header: header.row, titles: top, columns, body, links: links.slice(header.row + 1), units, order, unit: guessTableUnit(bare), unitGuessed: bare.length > 0 && !columns.some((c) => c?.field === "unit") };
}
/** fields: which field each column holds (null = unused); the user may correct it. */
export function tableProducts(table, o = {}) {
  const fields = o.fields || table.columns.map((c) => c?.field || null), out = [];
  let section = "";
  for (let r = 0; r < table.body.length; r++) {
    const row = table.body[r], filled = row.filter(Boolean);
    if (filled.length === 1 && !fields.includes("category")) { section = filled[0]; continue; } // a heading between the rows
    const raw = section ? { category: section } : {};
    fields.forEach((f, i) => { if (f && row[i]) raw[f] = row[i]; });
    const linked = (table.links[r] || []).filter(Boolean);
    if (linked.length) { raw.url ??= linked.find((u) => !/\.(jpe?g|png|webp|gif)(\?|$)/i.test(u)); raw.image ??= linked.find((u) => /\.(jpe?g|png|webp|gif)(\?|$)/i.test(u)); }
    if (/^https?:/.test(raw.name || "")) delete raw.name;
    out.push(makeProduct(raw, { ...o, unit: o.unit || table.unit, units: table.units, order: table.order }));
  }
  return distinct(out);
}

/* ---- JSON ---- */
const first = (v) => (Array.isArray(v) ? v[0] : v);
function imageAddress(images) {
  for (const image of [images].flat()) {
    for (const address of [image, image?.contentUrl, image?.url, image?.src]) {
      if (typeof address === "string" && address.trim()) return address.trim();
    }
  }
  return "";
}
const value = (v) => { v = first(v); return v && typeof v === "object" ? v.name ?? v.value ?? v["@value"] ?? v.url ?? v.contentUrl ?? v.src ?? "" : v ?? ""; };
/* what anyone pays: a price for club members comes with a tier */
const priceIn = (o) => [o, ...[o.priceSpecification].flat()].find((x) => x && !x.validForMemberTier && (x.price ?? x.lowPrice)) || null;
export function fromSchema(node, base) {
  const offers = [node.offers].flat().filter(Boolean).flatMap((o) => (o.offers ? [o.offers].flat() : [o])), offer = offers.find((o) => priceIn(o)) || offers[0] || {}, terms = priceIn(offer) || {};
  const extra = Object.fromEntries([node.additionalProperty].flat().filter((x) => x?.name).map((x) => [readHeader(x.name)?.field, typeof x.value === "object" ? value(x.value) : x.value + (x.unitText ? " " + x.unitText : "")]).filter(([k]) => k));
  const model = [node.subjectOf, node.associatedMedia, node.hasPart].flat().filter((x) => /3DModel/i.test(String(x?.["@type"]))).flatMap((x) => [x.encoding].flat()).find((x) => x?.contentUrl)?.contentUrl;
  return { ...extra, name: value(node.name), brand: value(node.brand || node.manufacturer), sku: value(node.sku || node.mpn || node.productID), gtin: value(node.gtin13 || node.gtin || node.gtin14 || node.gtin12 || node.gtin8), series: value(node.isVariantOf || node.model),
    category: value(node.category), w: node.width ?? extra.w, d: node.depth ?? extra.d, h: node.height ?? extra.h, l: node.length ?? extra.l, size: value(node.size) || extra.size, color: value(node.color) || extra.color, material: value(node.material) || extra.material,
    price: terms.price ?? terms.lowPrice, currency: terms.priceCurrency || offer.priceCurrency, stock: /OutOfStock|SoldOut|Discontinued/i.test(offer.availability || "") ? "out" : offer.availability ? "in" : "",
    seller: value(offer.seller), url: webUrl(value(offer.url) || value(node.url), base) || base, image: imageAddress(node.image), model, note: value(node.description) };
}
function fromShopify(p, base) {
  const at = base ? webUrl("/products/" + p.handle, base) : "";
  const names = (p.options || []).map((o) => String(o.name || o)), pick = (v, re) => { const i = names.findIndex((n) => re.test(n)); return i < 0 ? "" : v["option" + (i + 1)] || ""; };
  return (p.variants?.length ? p.variants : [{}]).map((v) => {
    const plain = !v.title || /^default/i.test(v.title);
    return { name: p.title + (plain ? "" : " · " + v.title), brand: p.vendor, sku: v.sku || String(v.id || p.id || ""), category: p.product_type, series: p.title, price: v.price, stock: v.available === false ? "out" : v.available ? "in" : "",
      color: pick(v, /colou?r|farbe|צבע|finish/i), material: pick(v, /material|fabric|חומר|בד/i), size: pick(v, /size|dimension|größe|מידה|גודל/i), gtin: v.barcode, note: htmlToText(p.body_html || ""), image: imageAddress(v.featured_image) || imageAddress(p.images), url: at && (plain ? at : at + "?variant=" + v.id) };
  });
}
const fromWoo = (p) => ({ name: p.name, sku: p.sku || String(p.id), brand: value(p.brands), category: (p.categories || []).map((c) => c.name).join(" > "), price: p.prices ? Number(p.prices.price) / 10 ** (p.prices.currency_minor_unit ?? 2) : p.price, currency: p.prices?.currency_code, url: p.permalink, image: imageAddress(p.images),
  w: p.dimensions?.width, d: p.dimensions?.depth, l: p.dimensions?.length, h: p.dimensions?.height, stock: p.is_in_stock === false ? "out" : p.is_in_stock ? "in" : "", note: htmlToText((p.short_description || "") + " " + (p.description || "")) });

export function jsonProducts(data, o = {}) {
  const lists = [data?.products, data?.items, data?.data, data?.results, data?.catalog, data?.["@graph"], data].filter(Array.isArray), list = lists.find((l) => l.length) || (data && typeof data === "object" ? [data] : []);
  const raws = list.slice(0, MAX_ROWS).flatMap((p) => {
    if (!p || typeof p !== "object") return [];
    if (p["@type"]) return /Product/.test(String(p["@type"])) ? [fromSchema(p, o.base)] : [];
    if (p.handle && p.variants) return fromShopify(p, o.base);
    if (p.prices && p.permalink) return [fromWoo(p)];
    const raw = {}, units = {}; // any other list: fields by their names, one level deep
    const take = (obj) => { for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object" && !Array.isArray(v) && /size|dimension|measure/i.test(k)) { take(v); continue; }
      const h = readHeader(k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_ ](mm|cm|in)$/i, " ($1)"));
      if (h && raw[h.field] === undefined) {
        raw[h.field] = CATALOG_FIELDS.includes(h.field) && !["image", "w", "d", "h", "l", "dia"].includes(h.field) ? value(v) : v;
        if (h.unit) units[h.field] = h.unit;
      }
    } };
    take(p);
    return [{ ...raw, units }];
  });
  const bare = raws.flatMap((r) => (r.units ? ["w", "d", "h", "l"].filter((f) => !r.units[f] && /^\d+(\.\d+)?$/.test(String(r[f] ?? ""))).map((f) => Number(r[f])) : []));
  const unit = o.unit || guessTableUnit(bare);
  return distinct(raws.map(({ units, ...raw }) => makeProduct(raw, { ...o, unit, units })));
}

/* ---- feeds and pages ---- */
export function xmlProducts(source, o = {}) {
  const root = parseXML(source);
  let nodes = ["item", "entry", "product", "Product", "PRODUCT", "article"].map((n) => xmlFind(root, n)).find((l) => l.length) || [];
  if (!nodes.length) throw new CatalogError("no-products");
  return distinct(nodes.slice(0, MAX_ROWS).map((node) => {
    const raw = {}, units = {};
    const put = (name, v, unit) => { const h = readHeader(name); if (h && v && raw[h.field] === undefined) { raw[h.field] = v; if (unit || h.unit) units[h.field] = unit || h.unit; } };
    for (const [k, v] of Object.entries(node.attrs)) put(k, v);
    const walk = (n, deep) => n.children.forEach((c) => {
      const v = c.text.trim() || c.attrs.href || "";
      if (v) put(c.name.replace(/^g:/, ""), v, c.attrs.unit);
      else if (deep < 2) walk(c, deep + 1);
    });
    walk(node, 0);
    return makeProduct(raw, { ...o, units });
  }));
}
/* <meta itemprop="price" content="419.99">, <meta property="product:price:amount" content="…"> */
function markedPrice(html) {
  const said = (name) => { for (const [tag] of html.matchAll(new RegExp("<[a-z]+\\b[^>]*\\b(?:itemprop|property|name)=[\"']" + name + "[\"'][^>]*>", "gi"))) { const v = /\bcontent=["']([^"']+)/i.exec(tag)?.[1]; if (v) return v; } return ""; };
  const price = said("price") || said("(?:product|og):price:amount"), currency = said("priceCurrency") || said("(?:product|og):price:currency");
  return price && readPrice(price) ? { price, ...(currency && { currency }) } : {};
}
export function pageProducts(html, o = {}) {
  const all = htmlToText(html).slice(0, 60000), words = ownWords(all), nodes = parseJsonLd(html);
  let stated = null;
  const groups = nodes.filter((n) => n.name && /ProductGroup/i.test(String(n["@type"]))), grouped = groups.length === 1 && nodes.length > 1;
  const meta = (p) => new RegExp("<meta[^>]+(?:property|name)=[\"']" + p + "[\"'][^>]*content=[\"']([^\"']*)", "i").exec(html)?.[1] || new RegExp("<meta[^>]+content=[\"']([^\"']*)[\"'][^>]*(?:property|name)=[\"']" + p + "[\"']", "i").exec(html)?.[1];
  const site = decodeEntities(meta("og:site_name") || "").trim();
  // "Cling table – Northern" on Northern's own site is the Cling table
  const own = (title) => { const t = decodeEntities(title || "").trim(), cut = t.replace(/\s+[-\u2013\u2014|·:]\s+[^-\u2013\u2014|·:]+$/, ""); return site && cut !== t && t.slice(cut.length).replace(/^[\s\-\u2013\u2014|·:]+/, "").toLowerCase() === site.toLowerCase() ? cut : t; };
  // one product group and its variants: the variants are what is sold, the group only names them
  const list = nodes.filter((n) => n.name && !(grouped && n === groups[0])).map((n) => fromSchema(n, o.base)).map((p) => ({ ...p, name: own(p.name) }));
  if (!list.length) {
    const said = meta("og:title") && (/product/i.test(meta("og:type") || "") || meta("product:price:amount"));
    // a maker's own page often marks nothing: its address and a size it states say it is a product
    if (!said && !(o.base && isProductPath(new URL(o.base).pathname) && !isShelf(html, o.base) && labelledSize(words))) return [];
    const heading = htmlToText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || "").replace(/\s+/g, " ").trim();
    if (!said) stated = readSizeText(words);
    const titled = [heading, own(pageTitle(html)), own(meta("og:title"))].find((x) => x && !/^\s*(?:products?|home)\s*$/i.test(x)), slug = slugWords(o.base || "https://x/");
    list.push({ name: said ? own(meta("og:title")) : titled || slug, image: meta("og:image"), price: meta("product:price:amount"), currency: meta("product:price:currency"), brand: decodeEntities(meta("product:brand") || "") || site, url: o.base, category: shelfOf(o.base) });
  }
  // the size is often only in the page's words; that is safe when the page is about one product
  // (its colours are listed as "Nomad Sofa - Clay", "Nomad Sofa - Moss")
  const short = list.reduce((a, p) => (!a || p.name.length < a.length ? p.name : a), ""), one = grouped || list.every((p) => p.name.startsWith(short));
  const groupNote = grouped ? fromSchema(groups[0], o.base).note || "" : "";
  const sizesNamed = new Set(list.map((p) => (/\b(small|medium|large|x-large|narrow|wide|\d+[- ]seater)\b/i.exec(p.name) || [""])[0].toLowerCase()));
  let found = (one && (pageSize(words, short) || pageSize(all, short))) || (stated && { size: stated });
  if (found?.mattress && matchType({ name: list[0].name, category: list[0].category }, {}).type === "sofa") found = null; // a sofa bed's mattress
  if (list.length === 1 && !list[0].price) Object.assign(list[0], markedPrice(html));
  // the shop's own 3D view of the one product on the page
  const model = one && !list.some((p) => p.model) ? (/<model-viewer\b[^>]*?\bsrc\s*=\s*["']([^"']+)/i.exec(html) || /["'(]((?:https?:)?\\?\/\\?\/[^"'()\s<>]+?\.glb(?:\?[^"'()\s<>]*)?)["')]/i.exec(html) || [])[1] : "";
  if (model) for (const p of list) p.model = webUrl(decodeEntities(model).replace(/\\\//g, "/"), o.base);
  const read = distinct(list.map((raw) => makeProduct({ ...raw, ...(found && ["w", "d", "h", "l"].every((f) => !raw[f]) && !/\d/.test(raw.size || "") && { ...found.size, ...((found.several || (grouped && sizesNamed.size > 1)) && { sizeFrom: "several" }) }), note: one ? (raw.note || groupNote) + " " + words : raw.note }, o)));
  // the same product twice on one page, once without its price
  return read.filter((p) => p.price || !read.some((x) => x !== p && x.price && x.name === p.name && x.url === p.url && x.colorName === p.colorName));
}

/** The product pages a list links to, on the same site, in the order of the page. */
const PRODUCT_PATH = /\/(?:products?|produits?|produkt(?:e|er|y)?|prodott[io]|productos?|producten|items?|p|shop)\/[^/]+(?:\/[^/]+){0,2}\/?$|\/collections\/[^/]+\/[^/]+\/?$|-p?\d{5,}(?:\.html)?\/?$|\/collection\/(?:[^/]+\/){2,3}[^/]+\/?$/i, SHELF_PATH = /\/(?:category|cat|tag|brand|cart)\//i;
export const isProductPath = (path) => PRODUCT_PATH.test(path) && !SHELF_PATH.test(path);
/* sides called by their names, not two numbers that happen to stand together */
const labelledSize = (words) => ["width|רוחב|\\bw", "depth|length|עומק|אורך|\\b[dl]", "height|גובה|\\bh", "diameter|קוטר|ø"].filter((side) => new RegExp("(?:" + side + ")\\s*[:·=(]*\\s*(?:cm|mm|in|ס\"מ)?\\)?\\s*[:·]*\\s*\\d", "i").test(englishSides(words))).length > 1;
/** A page with several pages of its own shop below its address is a shelf ("/products/sofas"). */
function isShelf(html, base) {
  const own = new URL(base).pathname.replace(/\/$/, "") + "/", below = new Set();
  for (const m of String(html).matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#?]+)/gi)) { const url = webUrl(decodeEntities(m[1]), base); const path = url && new URL(url).pathname; if (path && path.startsWith(own) && path !== own) below.add(path); }
  return below.size > 1;
}
/** The addresses that are not shelves holding others of the list. */
export function withoutShelves(pages) {
  const held = new Map();
  for (const page of pages) for (let at = page.lastIndexOf("/", page.length - 2); at > 9; at = page.lastIndexOf("/", at - 1)) held.set(page.slice(0, at), (held.get(page.slice(0, at)) || 0) + 1);
  return pages.filter((page) => !((held.get(page.replace(/\/$/, "")) || 0) > 1));
}
/* ".../collections/chairs/click": the shelf the page stands on */
function shelfOf(address) {
  const parts = address ? new URL(address).pathname.split("/").filter(Boolean) : [];
  return parts.length > 2 && !PRODUCT_WORD.test(parts[parts.length - 2]) ? parts[parts.length - 2].replace(/[-_]+/g, " ") : "";
}
const PRODUCT_WORD = /^(?:products?|collections?|items?|shop|p|[a-z]{2}(?:-[a-z]{2})?)$/i;
/** Pages whose address names a piece of furniture come first; among them the kind of address
 *  most pages have ("/product/…", 379) before the shelves' ("/products/…", 40). */
export function furnitureFirst(pages) {
  const known = (page) => { const m = matchType({ name: slugWords(page) }, {}); return Boolean(m.type) && !m.part; };
  const kind = (page) => new URL(page).pathname.split("/").filter((part) => part && !/^[a-z]{2}(?:-[a-z]{2})?$/i.test(part))[0] || "", count = new Map();
  for (const page of pages) count.set(kind(page), (count.get(kind(page)) || 0) + 1);
  const first = pages.filter(known).sort((a, b) => count.get(kind(b)) - count.get(kind(a))), rest = new Set(first);
  return [...first, ...pages.filter((page) => !rest.has(page))];
}
const slugWords = (address) => { const last = new URL(address).pathname.split("/").filter(Boolean).pop() || ""; try { return decodeURIComponent(last).replace(/[-_]+/g, " "); } catch { return last.replace(/[-_]+/g, " "); } };
export function productLinks(html, base) {
  const own = new URL(base), out = new Set();
  for (const m of String(html).matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#]+)/gi)) {
    const url = webUrl(decodeEntities(m[1]), base), u = url && new URL(url);
    if (u && u.origin === own.origin && u.pathname !== own.pathname && isProductPath(u.pathname)) out.add(u.origin + u.pathname);
  }
  return [...out];
}

const bareHost = (address) => new URL(address).hostname.replace(/^www\./, "");
/** One shop under its own domain: with or without www, or on a subdomain of it. */
export const sameShop = (address, base) => { const a = bareHost(address), b = bareHost(base); return a === b || a.endsWith("." + b); };
/** The addresses of a sitemap: { maps } of an index, the product ones only when it names them, or { pages }. */
export function readSitemap(xml, base) {
  const locs = [...String(xml).matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => webUrl(decodeEntities(m[1]), base)).filter((x) => x && sameShop(x, base));
  if (!/<sitemapindex/i.test(xml)) return { pages: [...new Set(locs)] };
  const named = locs.filter((x) => /product|(?<!s)item|catalog/i.test(x) && !/categor|collection|image|tag|brand/i.test(x));
  return { maps: named.length ? named : locs };
}

/** Any file or download by what is in it.
 *  -> { kind, products } or { kind: "table", tables: [{ name, table }] } */
export async function readCatalog(bytes, o = {}) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const tables = (await readXlsx(bytes)).map((s) => ({ name: s.name, table: readTable(s.rows, s.links) })).filter((s) => s.table);
    if (!tables.length) throw new CatalogError("no-header");
    return { kind: "table", tables };
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new CatalogError("old-xls");
  if (isPdf(bytes)) {
    if (!o.openPdf) throw new CatalogError("pdf");
    let read;
    try { read = await readPdf(bytes, { open: o.openPdf, reader: o.openPages, progress: o.progress }); } catch (error) { throw new CatalogError(error?.name === "PasswordException" ? "pdf-locked" : "bad-pdf"); }
    if (read.scanned) throw new CatalogError("pdf-scan");
    const tables = read.tables.map((s) => ({ name: s.name, table: readTable(s.rows) })).filter((s) => s.table);
    const products = distinct(read.raws.map(({ dims, ...raw }) => makeProduct({ ...raw, ...dims }, { ...o, currency: o.currency || read.currency }))).filter((p) => p.price || p.sku || p.type); // a size alone is a drawing, not a product
    if (!tables.length && !products.length) throw new CatalogError("no-products");
    for (const { table } of tables) { table.units.currency ??= read.currency; if (read.unit && !Object.keys(table.units).some((f) => /^(w|d|h|l|dia|size)$/.test(f))) { table.unit = read.unit; table.unitGuessed = false; } }
    return { ...(tables.length ? { kind: "table", tables, products } : { kind: "pdf", products }), ...(read.seen && { seen: read.seen }) };
  }
  const source = decodeText(bytes), start = source.replace(/^\ufeff/, "").trimStart().slice(0, 400);
  if (/^[[{]/.test(start)) {
    let data;
    try { data = JSON.parse(source.replace(/^\ufeff/, "")); } catch { throw new CatalogError("bad-json"); }
    return { kind: "json", products: jsonProducts(data, o) };
  }
  if (/^<(!doctype html|html|head)/i.test(start) || /<html/i.test(start)) return { kind: "page", products: pageProducts(source, o) };
  if (/^</.test(start)) return { kind: "feed", products: xmlProducts(source, o) };
  const table = readTable(parseDelimited(source));
  if (!table) throw new CatalogError("no-header");
  return { kind: "table", tables: [{ name: "", table }] };
}
