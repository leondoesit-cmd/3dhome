"""Numbered crop grids of furniture candidates, for labelling by eye.

    python tools/ml_grids.py --data bench/datasets/label_v1 [--per 48] [--cols 8]

Reads <data>/candidates.jsonl (tools/ml_candidates.mjs), renders each page
with pdfium, crops every candidate with some context (the candidate itself
outlined in magenta), and lays them out 8 x 6 with their ids under them in
<data>/grids/grid_NNN.png. Labels go in <data>/labels.txt ("<id> <class>"
lines). Window candidates (tools/ml_window_cands.mjs) want more wall around
them: --pad 0.6 --min-pad 120.
"""
import argparse, json, os

import pypdfium2 as pdfium
from PIL import Image, ImageDraw

CELL, CAP = 150, 16


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench/datasets/label_v1")
    ap.add_argument("--files", default="bench/harvest/il/files")
    ap.add_argument("--per", type=int, default=48)
    ap.add_argument("--cols", type=int, default=8)
    ap.add_argument("--pad", type=float, default=0.25, help="context around a candidate, share of its long side")
    ap.add_argument("--min-pad", type=float, default=12, help="least context in plan cm")
    ap.add_argument("--scores", help="json { id: score } shown after each id (a model's guess, to check faster)")
    a = ap.parse_args()
    scores = json.load(open(a.scores)) if a.scores else {}
    pages = [json.loads(l) for l in open(os.path.join(a.data, "candidates.jsonl"), encoding="utf-8") if l.strip()]
    os.makedirs(os.path.join(a.data, "grids"), exist_ok=True)
    crops = []
    for p in pages:
        if not p["cands"]:
            continue
        # ~1 px per plan cm: enough to tell a bed from a sofa
        scale = min(8.0, max(1.0, 1.0 * p["cmPerUnit"]))
        img = pdfium.PdfDocument(os.path.join(a.files, p["sha"] + ".pdf"))[p["page"] - 1].render(scale=scale).to_pil().convert("RGB")
        for c in p["cands"]:
            x0, y0, x1, y1 = (c[k] * scale for k in ("x0", "y0", "x1", "y1"))
            pad = max(a.min_pad * scale / p["cmPerUnit"], a.pad * max(x1 - x0, y1 - y0))
            cr = img.crop((int(x0 - pad), int(y0 - pad), int(x1 + pad), int(y1 + pad)))
            d = ImageDraw.Draw(cr)
            d.rectangle([pad, pad, pad + x1 - x0, pad + y1 - y0], outline=(230, 0, 160), width=2)
            cr.thumbnail((CELL - 4, CELL - 4))
            crops.append((c["id"], cr))
    rows = (a.per + a.cols - 1) // a.cols
    for g in range(0, len(crops), a.per):
        sheet = Image.new("RGB", (a.cols * CELL, rows * (CELL + CAP)), "white")
        d = ImageDraw.Draw(sheet)
        for i, (cid, cr) in enumerate(crops[g : g + a.per]):
            x, y = (i % a.cols) * CELL, (i // a.cols) * (CELL + CAP)
            sheet.paste(cr, (x + (CELL - cr.width) // 2, y + (CELL - cr.height) // 2))
            d.rectangle([x, y, x + CELL - 1, y + CELL + CAP - 1], outline=(200, 200, 200))
            sc = scores.get(cid)
            d.text((x + 4, y + CELL + 1), cid + (f"  {sc:.2f}" if sc is not None else ""), fill=(0, 0, 0) if sc is None or sc < 0.5 else (0, 130, 0))
        sheet.save(os.path.join(a.data, "grids", f"grid_{g // a.per:03d}.png"))
    print(len(crops), "crops in", (len(crops) + a.per - 1) // a.per, "grids")


if __name__ == "__main__":
    main()
