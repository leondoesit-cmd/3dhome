"""Render auto-labelled plan pages into a YOLO detection dataset.

    python tools/ml_render.py --data bench/datasets/plans_v1 [--px-per-cm 0.35] [--tile 640] [--preview 6]

Reads <data>/pages.jsonl (tools/ml_dataset.mjs) and the harvested PDFs, renders
each page with pdfium at a scale that puts ~0.35 px on a plan centimetre (an
80 cm door ~28 px), cuts overlapping 640 px tiles and writes images/{train,val}
and labels/{train,val} plus data.yaml. --preview writes a few full pages with
the boxes drawn, to check the labels by eye. Runs in the ML venv
(C:/Users/liron/ml/venv): pypdfium2, pillow.
"""
import argparse, json, os, random, hashlib

import pypdfium2 as pdfium
from PIL import ImageDraw


def tiles(w, h, size, overlap=0.2):
    step = int(size * (1 - overlap))
    xs = list(range(0, max(1, w - size) + 1, step)) or [0]
    ys = list(range(0, max(1, h - size) + 1, step)) or [0]
    if xs[-1] + size < w: xs.append(w - size)
    if ys[-1] + size < h: ys.append(h - size)
    return [(max(0, x), max(0, y)) for y in ys for x in xs]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench/datasets/plans_v1")
    ap.add_argument("--files", default="bench/harvest/il/files")
    ap.add_argument("--px-per-cm", type=float, default=0.35)
    ap.add_argument("--tile", type=int, default=640)
    ap.add_argument("--background", type=float, default=0.1, help="share of empty tiles kept")
    ap.add_argument("--preview", type=int, default=0)
    a = ap.parse_args()
    classes = json.load(open(os.path.join(a.data, "classes.json")))
    pages = [json.loads(l) for l in open(os.path.join(a.data, "pages.jsonl"), encoding="utf-8") if l.strip()]
    rnd = random.Random(1)
    for split in ("train", "val"):
        os.makedirs(os.path.join(a.data, "images", split), exist_ok=True)
        os.makedirs(os.path.join(a.data, "labels", split), exist_ok=True)
    os.makedirs(os.path.join(a.data, "preview"), exist_ok=True)
    n_tiles = {"train": 0, "val": 0}
    for pi, p in enumerate(pages):
        if not p["boxes"]:
            continue
        # one split per PDF, so tiles of a sheet never land on both sides
        split = "val" if int(hashlib.sha1(p["sha"].encode()).hexdigest(), 16) % 10 == 0 else "train"
        scale = min(6.0, max(0.75, a.px_per_cm * p["cmPerUnit"]))
        pdf = pdfium.PdfDocument(os.path.join(a.files, p["sha"] + ".pdf"))
        img = pdf[p["page"] - 1].render(scale=scale).to_pil().convert("RGB")
        pdf.close()
        W, H = img.size
        # unlabelled symbols are painted out, so they never count as background
        if p.get("erase"):
            paint = ImageDraw.Draw(img)
            for e in p["erase"]:
                paint.rectangle([e["x0"] * scale - 2, e["y0"] * scale - 2, e["x1"] * scale + 2, e["y1"] * scale + 2], fill=(255, 255, 255))
        boxes = [(classes.index(b["cls"]), b["x0"] * scale, b["y0"] * scale, b["x1"] * scale, b["y1"] * scale) for b in p["boxes"] if b["cls"] in classes]
        if pi < a.preview:
            prev = img.copy()
            d = ImageDraw.Draw(prev)
            for c, x0, y0, x1, y1 in boxes:
                d.rectangle([x0, y0, x1, y1], outline=(230, 0, 120) if c else (0, 90, 230), width=3)
                d.text((x0 + 2, y0 + 2), classes[c], fill=(230, 0, 120))
            prev.save(os.path.join(a.data, "preview", f"{p['sha'][:8]}-p{p['page']}.jpg"), quality=85)
        for tx, ty in tiles(W, H, a.tile):
            rows = []
            for c, x0, y0, x1, y1 in boxes:
                cx0, cy0, cx1, cy1 = max(x0, tx), max(y0, ty), min(x1, tx + a.tile), min(y1, ty + a.tile)
                if cx1 <= cx0 or cy1 <= cy0:
                    continue
                if (cx1 - cx0) * (cy1 - cy0) < 0.5 * (x1 - x0) * (y1 - y0):
                    continue
                rows.append(f"{c} {((cx0 + cx1) / 2 - tx) / a.tile:.5f} {((cy0 + cy1) / 2 - ty) / a.tile:.5f} {(cx1 - cx0) / a.tile:.5f} {(cy1 - cy0) / a.tile:.5f}")
            if not rows and rnd.random() > a.background:
                continue
            name = f"{p['sha'][:12]}-p{p['page']}-{tx}-{ty}"
            img.crop((tx, ty, tx + a.tile, ty + a.tile)).save(os.path.join(a.data, "images", split, name + ".jpg"), quality=90)
            open(os.path.join(a.data, "labels", split, name + ".txt"), "w").write("\n".join(rows))
            n_tiles[split] += 1
        if (pi + 1) % 50 == 0:
            print(f"{pi + 1}/{len(pages)} pages, tiles {n_tiles}")
    # a data.yaml already there (tools/ml_merge.py's combined one) is kept
    if os.path.exists(os.path.join(a.data, "data.yaml")):
        print("tiles", n_tiles)
        return
    with open(os.path.join(a.data, "data.yaml"), "w") as f:
        f.write(f"path: {os.path.abspath(a.data)}\ntrain: images/train\nval: images/val\nnames:\n")
        for i, c in enumerate(classes):
            f.write(f"  {i}: {c}\n")
    print("tiles", n_tiles)


if __name__ == "__main__":
    main()
