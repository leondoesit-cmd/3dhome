/* Adding a maker's catalogue: read a file or an address, let the user correct
   what the columns mean, show what came out, then keep it. */
import { button, askServer, el, openPages, openPdf, productRow, select } from "./ui_catalog.js";
import { CATALOG_FIELDS } from "./catalog/fields.js";
import { distinct, readCatalog, tableProducts } from "./catalog/products.js";
import { MAX_TABLE_BYTES } from "./catalog/tables.js";
import { catalogId, mergeProducts, saveCatalog } from "./catalog/store.js";
import { catError, catText as c } from "./catalog_strings.js";

const CURRENCY = ["ILS", "EUR", "USD", "GBP", "CHF", "SEK", "DKK", "PLN", "CAD", "AUD", "JPY"];
const SAMPLE = 6;
const field = (label, input) => { const row = el("label", "mi-field"); row.append(el("span", null, label), input); return row; };
const textInput = (value, change) => { const i = el("input"); i.type = "text"; i.dir = "auto"; i.value = value; i.oninput = () => change(i.value.trim()); return i; };

export function importView(catalogs, done) {
  const box = el("div", "cat-view"), work = el("div", "cat-view"), status = el("p", "cat-status");
  status.setAttribute("role", "status");
  const say = (text, bad) => { status.textContent = text; status.classList.toggle("error", !!bad); };
  const fail = (error) => { work.replaceChildren(); say(catError(error?.code), true); if (!error?.code) console.warn("catalogue import", error); };

  async function takeFile(file) {
    if (!file) return;
    if (file.size > MAX_TABLE_BYTES) return fail({ code: "too-large" });
    say(c("reading")); work.replaceChildren();
    await new Promise((r) => setTimeout(r, 30)); // let the message paint first
    try {
      const read = await readCatalog(new Uint8Array(await file.arrayBuffer()), { openPdf, openPages, progress: (i, n, seen) => say(c(seen ? "readingScan" : "readingPage", { i, n })) });
      if (read.kind !== "table" && !read.products.length) throw Object.assign(new Error("empty"), { code: "no-products" });
      say(read.seen ? c("scanned", read.seen) : ""); review(read, file.name.replace(/\.[^.]+$/, ""), file.name);
    } catch (error) { fail(error); }
  }
  async function takeAddress() {
    const url = /^https?:\/\//i.test(address.value.trim()) ? address.value.trim() : "https://" + address.value.trim();
    let host;
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { return fail({ code: "bad url" }); }
    say(c("reading")); work.replaceChildren(); go.disabled = true;
    try { const read = await askServer(url); say(read.seen ? c("scanned", read.seen) : read.more ? c("cut") : ""); review(read, host, read.source, host, url); } catch (error) { fail(error); } finally { go.disabled = false; }
  }

  function review(read, name, source, shop = "", url = "") {
    const o = { name, brand: "", seller: shop, currency: "", unit: "", sheet: 0, fields: null };
    const form = el("div", "mi-form"), columns = el("div", "cat-columns"), sample = el("div", "cat-list"), summary = el("p", "cat-status"), guess = el("small", "cat-warn");
    let products = [];
    const table = () => read.tables?.[o.sheet]?.table;
    const compute = () => {
      const opts = { brand: o.brand, seller: o.seller, currency: o.currency, ...(o.unit && { unit: o.unit }) };
      const plain = (read.products || []).map((p) => ({ ...p, brand: p.brand || o.brand, seller: p.seller || o.seller, currency: p.currency || (p.price ? o.currency : "") }));
      products = distinct(table() ? [...tableProducts(table(), { ...opts, fields: o.fields }), ...plain] : plain); // a PDF page may hold both
      summary.textContent = c("summary", { n: products.length, typed: products.filter((p) => p.type).length, sized: products.filter((p) => p.w && p.d && p.h).length, linked: products.filter((p) => p.url).length });
      sample.replaceChildren(...products.slice(0, SAMPLE).map((p) => productRow(p, { redraw: compute })));
      save.textContent = c("save", { n: products.length }); save.disabled = !products.length;
    };
    const drawColumns = () => {
      const t = table();
      if (!t) return;
      o.fields = t.columns.map((x) => x?.field || null);
      guess.textContent = t.unitGuessed && !o.unit ? c("unitGuess") : "";
      const grid = el("table"), head = el("tr"), titles = el("tr");
      t.titles.forEach((title, i) => {
        const pick = select([["", c("unused")], ...CATALOG_FIELDS.map((f) => [f, c("f_" + f)])], o.fields[i] || "", (v) => {
          if (v) o.fields.forEach((f, j) => { if (f === v && j !== i) { o.fields[j] = null; head.children[j].firstChild.value = ""; } });
          o.fields[i] = v || null; compute();
        }, title || String(i + 1)), th = el("th");
        th.append(pick); head.append(th); titles.append(el("th", null, title));
      });
      grid.append(head, titles, ...t.body.slice(0, 4).map((r) => { const tr = el("tr"); t.titles.forEach((_, i) => { const td = el("td", null, (r[i] || "").slice(0, 60)); td.dir = "auto"; tr.append(td); }); return tr; }));
      columns.replaceChildren(el("strong", null, c("columns")), grid);
    };
    const save = button("", async () => {
      const id = catalogId(o.name || name), old = catalogs.find((x) => x.id === id), merged = mergeProducts(old?.products || [], products);
      save.disabled = true;
      try { await saveCatalog({ id, name: o.name || name, brand: o.brand, source, importedAt: Date.now(), products: merged.products }); } catch { save.disabled = false; return say(catError("store"), true); }
      done(c("saved", { name: o.name || name, ...merged }));
    }, "btn-accent");
    const set = (key) => (v) => { o[key] = v; compute(); };
    if (read.tables?.length > 1) form.append(field(c("sheet"), select(read.tables.map((t, i) => [String(i), t.name || String(i + 1)]), "0", (v) => { o.sheet = Number(v); drawColumns(); compute(); })));
    form.append(field(c("name"), textInput(name, (v) => { o.name = v; })), field(c("brand"), textInput("", set("brand"))), field(c("seller"), textInput(shop, set("seller"))));
    if (table()) form.append(field(c("unit"), select(["mm", "cm", "m", "in"].map((u) => [u, c("u_" + u)]), table().unit, (v) => { guess.textContent = ""; set("unit")(v); })));
    form.append(field(c("currency"), select([["", c("notSaid")], ...CURRENCY.map((x) => [x, x])], "", set("currency"))));
    // a shop read page by page: a dozen pages at a time, as many as the user wants
    const further = button("", async () => {
      further.disabled = true; say(c("reading"));
      try {
        const next = await askServer(url, read.next);
        read.products = distinct([...read.products, ...next.products], true); read.next = next.next; read.total = next.total ?? read.total;
        say(""); compute();
      } catch (error) { say(catError(error?.code), true); if (!error?.code) console.warn("catalogue import", error); }
      further.disabled = false; showFurther();
    });
    const showFurther = () => { further.hidden = !read.next; further.textContent = read.next ? c("moreRead", { done: read.next, total: read.total }) : ""; };
    drawColumns(); compute(); showFurther();
    work.replaceChildren(form, guess, columns, summary, sample, further, save);
  }

  const address = el("input"), go = button(c("fetch"), takeAddress), files = el("input"), drop = el("div", "mi-drop"), line = el("div", "cat-bar");
  address.type = "url"; address.dir = "ltr"; address.placeholder = "https://"; address.setAttribute("aria-label", c("address"));
  address.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); takeAddress(); } };
  files.type = "file"; files.hidden = true; files.accept = ".csv,.tsv,.txt,.xlsx,.xls,.xml,.json,.html,.htm,.pdf";
  files.onchange = () => { takeFile(files.files[0]); files.value = ""; };
  drop.append(button(c("choose"), () => files.click(), "btn-accent"), el("span", "t", c("drop")), files);
  const over = (on) => (e) => { e.preventDefault(); drop.classList.toggle("over", on); };
  drop.addEventListener("dragover", over(true)); drop.addEventListener("dragleave", over(false));
  drop.addEventListener("drop", (e) => { over(false)(e); takeFile(e.dataTransfer.files[0]); });
  line.append(address, go);
  box.append(el("p", "t", c("intro")), drop, field(c("address"), line), status, work);
  return box;
}
