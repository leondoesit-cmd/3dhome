// Tokenizer of the in-browser assistant model (mmBERT, Gemma-style BPE with a
// Hebrew + English word list). A piece's place in the list is also its merge
// priority, so the list alone is enough; no merge table is shipped.
const SPACE = "▁";

/** pieces: the word list in id order. */
export function createDecisionTokenizer(pieces, { bos = "<bos>", eos = "<eos>", unk = "<unk>" } = {}) {
  const ids = new Map(pieces.map((piece, id) => [piece, id]));
  const unknown = ids.get(unk), cache = new Map(), utf8 = new TextEncoder();
  function word(text) {
    const known = cache.get(text);
    if (known) return known;
    const parts = [...text];
    for (;;) {
      let best = Infinity, at = -1;
      for (let i = 0; i + 1 < parts.length; i++) {
        const id = ids.get(parts[i] + parts[i + 1]);
        if (id < best) { best = id; at = i; }
      }
      if (at < 0) break;
      const pair = parts[at] + parts[at + 1], left = parts[at], right = parts[at + 1], next = [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] === left && parts[i + 1] === right) { next.push(pair); i++; } else next.push(parts[i]);
      }
      parts.splice(0, parts.length, ...next);
    }
    const out = [];
    for (const part of parts) {
      if (ids.has(part)) { out.push([ids.get(part), part.length]); continue; }
      const bytes = [...utf8.encode(part)].map(b => ids.get("<0x" + b.toString(16).toUpperCase().padStart(2, "0") + ">"));
      if (bytes.every(id => id != null)) bytes.forEach((id, i) => out.push([id, i ? 0 : part.length]));
      else out.push([unknown, part.length]);
    }
    if (cache.size > 4000) cache.clear();
    cache.set(text, out);
    return out;
  }
  /** → { ids, ends }: ends[k] is the token that holds the character before marks[k]. */
  return function encode(text, marks = []) {
    const out = [ids.get(bos)], stops = [];
    let at = 0;
    text.split("\n").forEach((line, row) => {
      if (row) { out.push(ids.get("\n")); stops.push(++at); }
      if (!line) return;
      const lead = line.startsWith(" ") ? 0 : 1; // every line starts with a space mark, written or not
      at -= lead;
      for (const piece of ((lead ? SPACE : "") + line.replaceAll(" ", SPACE)).match(/▁?[^▁]+|▁/g)) {
        for (const [id, length] of word(piece)) { out.push(id); at += length; stops.push(at); }
      }
    });
    out.push(ids.get(eos));
    return { ids: out, ends: marks.map(mark => 1 + stops.findIndex(stop => stop >= mark)) };
  };
}
