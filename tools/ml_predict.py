"""Run a trained detector over plan pages: previews and pseudo-labels.

    python tools/ml_predict.py --weights bench/out/ml_runs/fpcad_v1/weights/best.pt --pages bench/datasets/plans_v1/pages.jsonl
        [--limit 20] [--conf 0.4] [--preview 8] [--out bench/out/ml_predict/fpcad_v1]

Pages come from a tools/ml_dataset.mjs pages.jsonl (sha, page, cmPerUnit) and
the harvested PDFs. Each page is rendered at the training resolution (0.35 px
per plan cm), cut into overlapping 640 tiles, predicted, and the boxes merged
(per-class NMS). Writes detections.jsonl (boxes in sheet units, with class and
score) and, for the first --preview pages, a drawn JPEG. Runs in the ML venv.
"""
import argparse, json, os

import pypdfium2 as pdfium
from PIL import ImageDraw
from ultralytics import YOLO

COLOURS = [(0, 90, 230), (230, 0, 120), (0, 150, 0), (200, 100, 0), (120, 0, 200), (0, 150, 160), (160, 120, 0), (90, 90, 90)]


def tiles(w, h, size, overlap=0.2):
    step = int(size * (1 - overlap))
    xs = list(range(0, max(1, w - size) + 1, step)) or [0]
    ys = list(range(0, max(1, h - size) + 1, step)) or [0]
    if xs[-1] + size < w: xs.append(w - size)
    if ys[-1] + size < h: ys.append(h - size)
    return [(max(0, x), max(0, y)) for y in ys for x in xs]


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy
    return ix * iy / u if u > 0 else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True)
    ap.add_argument("--pages", default="bench/datasets/plans_v1/pages.jsonl")
    ap.add_argument("--files", default="bench/harvest/il/files")
    ap.add_argument("--out", default="bench/out/ml_predict")
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--conf", type=float, default=0.4)
    ap.add_argument("--preview", type=int, default=8)
    ap.add_argument("--px-per-cm", type=float, default=0.35)
    ap.add_argument("--tile", type=int, default=640)
    a = ap.parse_args()
    model = YOLO(a.weights)
    names = model.names
    os.makedirs(a.out, exist_ok=True)
    pages = [json.loads(l) for l in open(a.pages, encoding="utf-8") if l.strip()][: a.limit]
    with open(os.path.join(a.out, "detections.jsonl"), "w", encoding="utf-8") as out:
        for i, p in enumerate(pages):
            scale = min(6.0, max(0.75, a.px_per_cm * p["cmPerUnit"]))
            pdf = pdfium.PdfDocument(os.path.join(a.files, p["sha"] + ".pdf"))
            img = pdf[p["page"] - 1].render(scale=scale).to_pil().convert("RGB")
            pdf.close()
            found = []
            for tx, ty in tiles(*img.size, a.tile):
                r = model.predict(img.crop((tx, ty, tx + a.tile, ty + a.tile)), imgsz=a.tile, conf=a.conf, device=0, verbose=False)[0]
                for (x0, y0, x1, y1), c, s in zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist(), r.boxes.conf.tolist()):
                    found.append((int(c), float(s), [x0 + tx, y0 + ty, x1 + tx, y1 + ty]))
            kept = []
            for f in sorted(found, key=lambda f: -f[1]):
                if not any(g[0] == f[0] and iou(g[2], f[2]) > 0.5 for g in kept):
                    kept.append(f)
            out.write(json.dumps({"sha": p["sha"], "page": p["page"], "cmPerUnit": p["cmPerUnit"], "boxes": [
                {"cls": names[c], "score": round(s, 3), "x0": round(b[0] / scale, 2), "y0": round(b[1] / scale, 2), "x1": round(b[2] / scale, 2), "y1": round(b[3] / scale, 2)}
                for c, s, b in kept]}) + "\n")
            if i < a.preview:
                d = ImageDraw.Draw(img)
                for c, s, b in kept:
                    col = COLOURS[c % len(COLOURS)]
                    d.rectangle(b, outline=col, width=2)
                    d.text((b[0] + 2, b[1] + 1), f"{names[c]} {s:.2f}", fill=col)
                img.save(os.path.join(a.out, f"{p['sha'][:8]}-p{p['page']}.jpg"), quality=85)
            print(p["sha"][:8], len(kept), "boxes")


if __name__ == "__main__":
    main()
