// ModelForge run_program example. Count furniture by type across all pages.
const counts = new Map();
let offset = 0, version;
while (offset !== null) {
  const page = await tools.query_objects({ kind: "items", fields: ["type"], offset, limit: 500 });
  if (!page.ok) throw new Error(page.reason);
  if (offset === 0) version = page.documentVersion;
  if (version !== page.documentVersion) throw new Error("Plan changed during inventory. Read again.");
  for (const item of page.objects) {
    if (args.type && item.type !== args.type) continue;
    counts.set(item.type, (counts.get(item.type) || 0) + 1);
  }
  offset = page.nextOffset;
}
return { documentVersion: version, counts: Object.fromEntries(counts.entries()) };
