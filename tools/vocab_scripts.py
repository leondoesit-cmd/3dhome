"""Classify Qwen3.5 byte-level BPE tokens by writing system and price the savings of dropping scripts.
python -I vocab_scripts.py <tokenizer.json>"""
import json, sys
from collections import Counter

def bytes_to_unicode():
    bs = list(range(ord("!"), ord("~") + 1)) + list(range(ord("¡"), ord("¬") + 1)) + list(range(ord("®"), ord("ÿ") + 1))
    cs, n = bs[:], 0
    for b in range(256):
        if b not in bs:
            bs.append(b); cs.append(256 + n); n += 1
    return {chr(c): b for b, c in zip(bs, cs)}
B = bytes_to_unicode()

RANGES = [  # (lo, hi, script)
    (0x0000, 0x007F, "ascii"), (0x0080, 0x024F, "latin"), (0x0250, 0x02FF, "latin-ipa"), (0x0300, 0x036F, "combining"),
    (0x0370, 0x03FF, "greek"), (0x1F00, 0x1FFF, "greek"), (0x0400, 0x052F, "cyrillic"), (0x1C80, 0x1C8F, "cyrillic"), (0x2DE0, 0x2DFF, "cyrillic"), (0xA640, 0xA69F, "cyrillic"),
    (0x0530, 0x058F, "armenian"), (0x0590, 0x05FF, "hebrew"), (0xFB1D, 0xFB4F, "hebrew"),
    (0x0600, 0x06FF, "arabic"), (0x0750, 0x077F, "arabic"), (0x08A0, 0x08FF, "arabic"), (0xFB50, 0xFDFF, "arabic"), (0xFE70, 0xFEFF, "arabic"),
    (0x0700, 0x074F, "syriac"), (0x0780, 0x07BF, "thaana"), (0x07C0, 0x07FF, "nko"),
    (0x0900, 0x097F, "devanagari"), (0x0980, 0x09FF, "bengali"), (0x0A00, 0x0A7F, "gurmukhi"), (0x0A80, 0x0AFF, "gujarati"), (0x0B00, 0x0B7F, "oriya"),
    (0x0B80, 0x0BFF, "tamil"), (0x0C00, 0x0C7F, "telugu"), (0x0C80, 0x0CFF, "kannada"), (0x0D00, 0x0D7F, "malayalam"), (0x0D80, 0x0DFF, "sinhala"),
    (0x0E00, 0x0E7F, "thai"), (0x0E80, 0x0EFF, "lao"), (0x0F00, 0x0FFF, "tibetan"), (0x1000, 0x109F, "myanmar"), (0x10A0, 0x10FF, "georgian"),
    (0x1100, 0x11FF, "hangul"), (0x3130, 0x318F, "hangul"), (0xAC00, 0xD7AF, "hangul"), (0x1200, 0x139F, "ethiopic"), (0x13A0, 0x13FF, "cherokee"),
    (0x1400, 0x167F, "canadian"), (0x1780, 0x17FF, "khmer"), (0x1800, 0x18AF, "mongolian"), (0x1E00, 0x1EFF, "latin-ext-additional"),
    (0x2000, 0x2BFF, "punct-symbols"), (0x2C60, 0x2C7F, "latin"), (0xA720, 0xA7FF, "latin"),
    (0x3000, 0x303F, "cjk-punct"), (0x3040, 0x30FF, "kana"), (0x31F0, 0x31FF, "kana"), (0x3100, 0x312F, "bopomofo"),
    (0x3400, 0x4DBF, "han"), (0x4E00, 0x9FFF, "han"), (0xF900, 0xFAFF, "han"), (0x20000, 0x3FFFF, "han"),
    (0xFF00, 0xFFEF, "fullwidth"), (0x1F000, 0x1FAFF, "emoji"), (0xE000, 0xF8FF, "private"),
]
def script(ch):
    o = ord(ch)
    for lo, hi, s in RANGES:
        if lo <= o <= hi: return s
    return "other"
LEAD = [(0xC2, 0xC9, "latin"), (0xCA, 0xCB, "latin-ipa"), (0xCC, 0xCD, "combining"), (0xCE, 0xCF, "greek"), (0xD0, 0xD4, "cyrillic"),
        (0xD5, 0xD5, "armenian"), (0xD6, 0xD7, "hebrew"), (0xD8, 0xDB, "arabic"), (0xDC, 0xDF, "other"), (0xE3, 0xE3, "kana"),
        (0xE4, 0xE9, "han"), (0xEA, 0xED, "hangul"), (0xF0, 0xF4, "emoji")]

def classify(piece):
    raw = bytes(B[c] for c in piece)
    text = raw.decode("utf-8", errors="ignore")
    scripts = {script(c) for c in text if not c.isspace()} - {"ascii", "combining"}
    if not text.strip():
        if raw and all(b < 0x80 for b in raw): return {"ascii"}
        lead = next((b for b in raw if b >= 0xC0), None)
        if lead is None: return {"fragment"}  # continuation bytes only
        return {next((s for lo, hi, s in LEAD if lo <= lead <= hi), "other")}
    return scripts or {"ascii"}

COMMON = {"ascii", "punct-symbols", "fragment", "fullwidth", "combining"}
SETS = {
    "10M+ speakers (all major scripts)": COMMON | {"latin", "latin-ipa", "latin-ext-additional", "cyrillic", "greek", "arabic", "hebrew", "han", "kana", "cjk-punct", "bopomofo", "hangul",
        "devanagari", "bengali", "gurmukhi", "gujarati", "oriya", "tamil", "telugu", "kannada", "malayalam", "sinhala", "thai", "khmer", "myanmar", "ethiopic"},
    "9 languages (en he de fr es pt it ru ar)": COMMON | {"latin", "cyrillic", "arabic", "hebrew"},
    "9 languages, no emoji/symbol-only tokens": {"ascii", "fragment", "combining", "latin", "cyrillic", "arabic", "hebrew", "punct-symbols"},
}

def main():
    sys.stdout.reconfigure(encoding="utf-8")
    with open(sys.argv[1], encoding="utf-8") as source:
        tok = json.load(source)
    vocab, added = tok["model"]["vocab"], tok.get("added_tokens", [])
    counts, per = Counter(), {}
    for piece, i in vocab.items():
        s = classify(piece)
        key = "+".join(sorted(s)) if len(s) > 1 else next(iter(s))
        per[i] = s
        counts[key] += 1
    total = 248320  # config vocab_size (embedding rows)
    print("BPE tokens", len(vocab), "added", len(added), "embedding rows", total)
    for k, v in counts.most_common(45): print(f"{v:8d}  {k}")

    # bytes per token in the q4f16 browser build: embed_tokens file + the tied lm_head inside the decoder
    EMB_FILE = 147005440
    per_row = EMB_FILE / total  # same q4 scheme for the head
    for name, keep in SETS.items():
        kept = sum(1 for i, s in per.items() if s <= keep) + len(added) + 256  # + specials + byte fallback (already in vocab, conservative)
        dropped = len(vocab) - (kept - len(added) - 256)
        pad = total - len(vocab) - len(added)
        saved_rows = dropped + pad
        mb = saved_rows * per_row * 2 / 1e6  # embedding + head
        print(f"\n{name}: keep {kept:,} tokens, drop {dropped:,} (+{pad} padding rows) = {100*saved_rows/total:.1f}% of rows; "
              f"browser q4f16 saving ≈ {mb:.0f} MB of 647 MB ({100*mb/647:.0f}%); params −{saved_rows*1024/1e6:.0f}M; head matmul −{100*saved_rows/total:.0f}%")


if __name__ == "__main__":
    main()
