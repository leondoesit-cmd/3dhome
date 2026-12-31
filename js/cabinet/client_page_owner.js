/* A client page (`cab.clientPage`) holds a client's name and private notes, and
   whether prices may be shown. It belongs to ONE cabinet: the record names its
   owner, so a copy of the cabinet — pasted, propagated, from a preset or from a
   definition — does not show it. Taking anything over is an explicit act. */
export function clientPageOf(item) {
  const page = item?.cab?.clientPage;
  return page && (page.owner == null || String(page.owner) === String(item.id)) ? page : null;
}
/* What "copy from another cabinet" may take: the name and the layout. Never the
   note, and never the permission to show a price. */
export function shareableClientPage(page) {
  return page ? { title: page.title, client: page.client, scope: page.scope, sizes: page.sizes } : null;
}
/* A spec that leaves its cabinet (a preset, a shared definition). */
export function withoutClientPage(spec) {
  if (!spec?.clientPage) return spec;
  const { clientPage, ...rest } = spec;
  return rest;
}
/* A cabinet takes a spec from elsewhere and keeps its own page. */
export function keepClientPage(item, spec) {
  const own = clientPageOf(item), next = withoutClientPage(spec);
  return own ? { ...next, clientPage: { ...own } } : next;
}
