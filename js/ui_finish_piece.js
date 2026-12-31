/* The furniture tab of the finish window: choose finishes for the parts of the
   selected piece, see them on a picture of it, then apply them together.
   Nothing on the plan changes before Apply, and Apply is one undo step. */
import { S } from "./state.js";
import { flash } from "./ui.js";
import { pendingRoomPrompts } from "./floors.js"; // called when the floor is left
import { flabel } from "./furniture.js";
import { applyFinishChoices, finishKind, finishKindLabel, finishPartsOf, piecesForChoices, roomOfItem } from "./finish_actions.js";
import { finishOfPart, lookOf, withChoices } from "./item_look_draft.js";
import { favourites, noteRecent, recentIds, toggleFavourite, toggleTypeFavourite, typeFavourites } from "./finish_store.js";
import { finishSwatch } from "./material_swatch.js";
import { FINISHES } from "./material_finishes.js";
import { MATERIALS, isMaterialRef, materialFromRef, materialRef, materialThumbUrl } from "./material_library.js";
import { PRESET_TEXTURES, TEXTURE_CATEGORIES, translateSearchQuery } from "./textures.js";
import { lookRequest, thumbAsync } from "./thumbs.js";
import { sheetById, sheetLabel } from "./stock.js";
import { getLang } from "./i18n.js";
import { finishText as T, nameOf } from "./finish_strings.js";
import { choices, el, select } from "./ui_finish_kit.js";

/* Everything this tab offers: derived finishes, plus the baked
   gallery materials under their gallery names. */
let catalogue = null;
function finishCatalogue() {
  if (catalogue) return catalogue;
  const baked = new Set(MATERIALS.map((m) => m.id));
  catalogue = [
    ...FINISHES.map((f) => ({ id: f.id, name: f.name, cat: f.cat, tags: f.tags, derived: true })),
    ...PRESET_TEXTURES.filter((p) => baked.has(p.id)).map((p) => ({ id: p.id, name: p.name, cat: p.cat, tags: p.tags || [] })),
  ].map((f) => ({ ...f, hay: (f.name.en + " " + f.name.he + " " + f.tags.join(" ") + " " + f.cat).toLowerCase() }));
  return catalogue;
}
export function matchesFinish(finish, query) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((term) => finish.hay.includes(term) || finish.hay.includes(translateSearchQuery(term).toLowerCase()));
}
function chipPicture(finish) {
  if (finish.derived) return finishSwatch(finish.id, 72);
  const img = el("img");
  img.alt = "";
  img.loading = "lazy";
  img.src = materialThumbUrl(finish.id);
  return img;
}


function starButton(on, label, toggle) {
  const star = el("button", "fin-star");
  star.append(el("i", "ph " + (on ? "ph-star-fill" : "ph-star")));
  star.setAttribute("aria-pressed", String(on));
  star.setAttribute("aria-label", label);
  star.title = label;
  star.onclick = toggle;
  return star;
}

/* A designed cabinet is ordered in real boards. A finish here is only how it
   looks, so say which board the order still names. */
function boardNote(it, partId, hasFronts, pending) {
  const slots = { "cab:doors": ["front"], "cab:body": ["carcass"], "cab:top": ["top"] }[partId] || ["carcass", ...(hasFronts ? ["front"] : [])];
  const names = [...new Set(slots.map((slot) => sheetById(it.cab.stock?.[slot])).filter(Boolean).map((sheet) => sheetLabel(sheet, getLang() !== "he")))];
  const box = el("div", "fin-order");
  box.append(el("p", "fin-note", T(names.length ? "board_note" : "board_note_plain", { board: names.join(" + ") })));
  const open = el("button", "", T(pending ? "board_open_drop" : "board_open"));
  open.onclick = async () => {
    const { openCabinet } = await import("./ui_cabinet.js");
    box.dispatchEvent(new CustomEvent("fin-close", { bubbles: true }));
    openCabinet(it);
  };
  box.append(open);
  return box;
}

/** @param {{ apply: HTMLButtonElement, note: HTMLElement, close: () => void }} foot  the window's Apply button and the line beside it */
export function furnitureTab(host, foot) {
  let it = S.sel && S.sel.kind === "item" ? S.sel.ref : null;
  if (!it) return void host.append(el("p", "fin-note", T("pick_item")));
  const parts = finishPartsOf(it);
  if (!parts.length) return void host.append(el("p", "fin-note", T("no_parts")));
  let part = parts[0], cat = "suits", query = "", look = lookOf(it), chosen = [], approved = "";
  const place = () => JSON.stringify([S.workspace?.documentKey, S.workspace?.activeFloor]), home = place(), kind = finishKind(it), kindName = finishKindLabel(it);
  const side = el("div", "fin-side"), main = el("div", "fin-main"), picture = el("img", "fin-preview");
  picture.alt = T("preview");
  host.append(side, main);
  side.append(picture, el("strong", "", flabel(it.type)));

  let asked = 0;
  function show(shown) {
    const mine = ++asked;
    picture.classList.add("busy");
    thumbAsync(lookRequest(it.type, { ...it, tex: undefined, texScale: undefined, texBump: undefined, texTint: undefined,
      texParts: undefined, materialOverrides: undefined, ...(it.cab && { cab: structuredClone(it.cab) }), ...shown })).then((url) => {
      if (mine !== asked) return;
      picture.classList.remove("busy");
      if (url) picture.src = url;
    });
  }

  const room = roomOfItem(it);
  const scopes = ["one", ...(room ? ["type_room"] : []), "type_home", ...(room ? ["room"] : [])].map((id) => [id, T(id, { kind: kindName })]);
  const scope = select(scopes, "one", T("apply_to"));
  scope.box.onchange = syncFoot;
  side.append(scope.row);
  const summary = el("div", "fin-chosen"), order = el("div", "fin-order-slot");
  side.append(summary, order);

  // Undo, another floor or someone sharing the home can replace or remove pieces while this is open.
  // Leaving the floor ends the draft for good, also when the person comes back to it.
  let left = false;
  const leave = () => { left = true; pendingRoomPrompts.delete(leave); };
  pendingRoomPrompts.add(leave);
  const live = () => (!left && place() === home && S.items.find((o) => o.id === it.id && finishKind(o) === kind)) || null;
  const targets = () => (chosen.length ? piecesForChoices(it, chosen, scope.box.value) : []);
  const mark = (list) => JSON.stringify([lookOf(it), list.map((o) => [o.id, lookOf(o)])]);
  function syncFoot() {
    const list = targets(), n = list.length;
    approved = mark(list);
    foot.apply.disabled = !n;
    foot.apply.textContent = n > 1 ? T("apply_n", { n }) : T("apply");
    foot.note.textContent = !chosen.length ? "" : n ? chosenName(chosen.at(-1).ref) : T("locked");
  }
  foot.apply.onclick = () => {
    const now = live();
    if (!now) { flash(T("gone"), "error"); return void foot.close(); }
    it = now;
    // Apply changes exactly the pieces and looks this window showed
    if (mark(targets()) !== approved) {
      look = withChoices(it, chosen, parts);
      show(look);
      draw();
      syncFoot();
      foot.note.textContent = T("moved_on"); // stays until the next choice
      return;
    }
    const n = applyFinishChoices(it, chosen, scope.box.value);
    if (!n) return void flash(T("same"));
    for (const c of chosen) if (materialFromRef(c.ref)) noteRecent(materialFromRef(c.ref).id);
    flash(n > 1 ? T("done_n", { n }) : T("done_one", { name: flabel(it.type) }));
    foot.close();
  };
  // the whole piece replaces what was chosen for its parts
  const withChoice = (ref, more) => [...(part.id === "whole" ? [] : chosen.filter((c) => c.part !== part.id)), { part: part.id, ref, more }];
  function choose(ref, more) {
    chosen = withChoice(ref, more);
    look = withChoices(it, chosen, parts); // the picture and Apply build the look the same way
    show(look);
    draw();
    syncFoot();
  }

  main.append(choices(parts.map((r) => [r.id, nameOf(r)]), part.id, (id) => { part = parts.find((r) => r.id === id); cat = "suits"; drawCats(); draw(); }, T("part")));
  const search = el("input", "fin-search");
  search.type = "search";
  search.placeholder = T("search_hint");
  search.setAttribute("aria-label", T("search"));
  search.oninput = () => { query = search.value.trim(); draw(); };
  const cats = el("div"), grid = el("div", "fin-grid");
  main.append(search, cats, grid);

  function drawCats() {
    const names = new Map(TEXTURE_CATEGORIES.map((c) => [c.id, nameOf(c)]));
    const used = [...new Set(finishCatalogue().map((f) => f.cat))].filter((c) => c !== "outdoor" && c !== "brick");
    cats.replaceChildren(choices([["suits", T("suits")], ["fav", T("favourites")], ["recent", T("recent")], ["all", T("all")],
      ...used.map((c) => [c, names.get(c) || c])], cat, (id) => { cat = id; draw(); }, T("title")));
  }
  function card(finish, current, favs) {
    const wrap = el("div", "fin-card"), name = finish ? nameOf(finish) : T("original"), b = el("button", "fin-pick");
    if (finish) b.append(chipPicture(finish));
    else b.append(el("i", "ph ph-arrow-counter-clockwise"));
    b.append(el("span", "", name));
    b.setAttribute("aria-pressed", String(finish ? current === finish.id : current === null));
    b.onclick = () => choose(finish && materialRef(finish.id));
    let wait;
    b.onpointerenter = (e) => { if (e.pointerType === "mouse") wait = setTimeout(() => show(withChoices(it, withChoice(finish && materialRef(finish.id)), parts)), 180); };
    b.onpointerleave = () => { clearTimeout(wait); show(look); };
    wrap.append(b);
    if (finish) wrap.append(starButton(!!favs[finish.id], T(favs[finish.id] ? "fav_remove" : "fav_add", { name }), () => { star(finish); draw(); }));
    return wrap;
  }
  function star(finish) {
    toggleFavourite({ id: finish.id, cat: finish.cat, name: finish.name, scale: materialFromRef(materialRef(finish.id)).sizeCm, textureUrl: materialRef(finish.id) });
  }
  /* A picture of the user's own, or one from the online libraries. */
  function photoCard(on) {
    const wrap = el("div", "fin-card"), b = el("button", "fin-pick");
    b.append(el("i", "ph ph-image-square"), el("span", "", T("photo")));
    b.setAttribute("aria-pressed", String(on));
    b.onclick = async () => {
      const { openTextureGallery } = await import("./ui_textures.js");
      openTextureGallery(part.own ? "cab_" + part.own : "item", (url, scale, more) => choose(url, url ? { scale, ...more } : undefined));
    };
    wrap.append(b);
    return wrap;
  }
  const finishOf = (ref) => materialFromRef(ref) && finishCatalogue().find((f) => f.id === materialFromRef(ref).id);
  const chosenName = (ref) => (finishOf(ref) ? nameOf(finishOf(ref)) : ref ? T("photo_own") : T("original"));
  /* A favourite from the online libraries: a picture, not one of the finishes above. */
  function savedPicture(record, ref) {
    const wrap = el("div", "fin-card"), b = el("button", "fin-pick"), img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.src = record.thumb || record.textureUrl;
    b.append(img, el("span", "", nameOf(record)));
    b.setAttribute("aria-pressed", String(ref === record.textureUrl));
    b.onclick = () => choose(record.textureUrl, { scale: record.scale });
    wrap.append(b, starButton(true, T("fav_remove", { name: nameOf(record) }), () => { toggleFavourite(record); draw(); }));
    return wrap;
  }
  function drawChosen(ref) {
    const finish = finishOf(ref);
    summary.replaceChildren(el("span", "fin-note", nameOf(part)), el("strong", "", chosenName(ref)));
    if (finish) {
      const on = typeFavourites(kind).includes(finish.id), b = el("button", "fin-type-fav");
      b.append(el("i", "ph " + (on ? "ph-star-fill" : "ph-star")), el("span", "", T("fav_type", { kind: kindName })));
      b.setAttribute("aria-pressed", String(on));
      b.onclick = () => { toggleTypeFavourite(kind, finish.id); draw(); };
      summary.append(b);
    }
    const pictures = [look.tex, ...Object.values(look.texParts || {})].filter((r) => r && !isMaterialRef(r));
    order.replaceChildren(...(it.cab && ref ? [boardNote(it, part.id, parts.some((p) => p.own === "doors"), chosen.length > 0)] : []),
      ...(pictures.length > 1 ? [el("p", "fin-note", T("photos_share"))] : []));
  }
  function draw() {
    const all = finishCatalogue(), favs = favourites(), ref = finishOfPart(look, part.id);
    const current = ref ? materialFromRef(ref)?.id || "" : null, own = typeFavourites(kind).map((id) => all.find((f) => f.id === id)).filter(Boolean);
    const cards = (list) => list.map((f) => card(f, current, favs)), heading = (text) => el("h4", "fin-heading", text);
    const wanted = (list) => (query ? list.filter((f) => matchesFinish(f, query)) : list);
    let out;
    if (cat === "fav") {
      const mine = wanted(own), general = wanted(all.filter((f) => favs[f.id] && !own.includes(f)));
      const pictures = part.id === "whole" || part.own ? wanted(Object.values(favs).filter((f) => f?.textureUrl && !isMaterialRef(f.textureUrl) && !all.some((o) => o.id === f.id))
        .map((f) => ({ ...f, hay: [nameOf(f), f.cat, ...(f.tags || [])].join(" ").toLowerCase() }))) : [];
      out = [...(mine.length ? [heading(T("fav_of_type", { kind: kindName })), ...cards(mine)] : []),
        ...(general.length + pictures.length ? [...(mine.length ? [heading(T("fav_general"))] : []), ...cards(general), ...pictures.map((f) => savedPicture(f, ref))] : [])];
    } else {
      let list;
      if (cat === "recent") list = recentIds().map((id) => all.find((f) => f.id === id)).filter(Boolean);
      else if (cat === "suits" && !query) {
        // floors and wall plaster are not furniture finishes: leave them to "All"
        list = all.filter((f) => part.cats.includes(f.cat) && !/^fx_(plank|herring|mineral|tile)/.test(f.id) && !own.includes(f));
        list.sort((a, b) => part.cats.indexOf(a.cat) - part.cats.indexOf(b.cat));
        list = [...own, ...list]; // this kind's favourites first
      } else list = all.filter((f) => cat === "suits" || cat === "all" || f.cat === cat);
      out = cards(wanted(list));
      if (!query && (cat === "suits" || cat === "all"))
        out.unshift(card(null, current, favs), ...(part.id === "whole" || part.own ? [photoCard(!!ref && !isMaterialRef(ref))] : []));
    }
    grid.replaceChildren(...(out.length ? out : [el("p", "fin-note", T(cat === "fav" && !query ? "none_fav" : "none"))]));
    drawChosen(ref);
  }
  drawCats();
  draw();
  show(look);
  syncFoot();
  return () => { asked++; leave(); };
}
