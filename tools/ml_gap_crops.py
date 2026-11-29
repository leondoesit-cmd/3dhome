"""Crops of wall gaps for the window / not-window classifier.

    python tools/ml_gap_crops.py --cands bench/datasets/win_v1/candidates.jsonl
        --final bench/datasets/label_v3/pages.jsonl --out bench/datasets/gaps_v1

Each candidate of tools/ml_window_cands.mjs (a wall gap the vector
recognizer found, or a detector guess) is cut out with wall context on both
sides, turned so the wall runs left to right, and resized to a fixed square;
the class comes from the hand-checked labels: a window when it lands on a
final window box of tools/ml_labelled.py (after the whole-sheet check), not a
window when labelled "x" or struck as wrong; unsure ones and sheets left out
are skipped. Writes an Ultralytics classification folder (train|val /
window|other, split by sheet as tools/ml_render.py does). The same crop()
is what the browser has to reproduce (js/ml/gap_classifier.js).
"""
import argparse, hashlib, json, os

import pypdfium2 as pdfium
from PIL import Image

PX_PER_CM = 0.5   # render scale before cropping
ALONG_CM = 60     # wall context beyond each end of the gap
ACROSS_CM = 70    # context on each side of the wall centre line
SIZE = 128


def crop(img, box, k, scale):
    """box in sheet units, k = cm per unit, scale = render px per unit."""
    x0, y0, x1, y1 = (v * scale for v in (box["x0"], box["y0"], box["x1"], box["y1"]))
    cm = scale / k  # px per cm
    horiz = (x1 - x0) >= (y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if horiz:
        half_l, half_a = (x1 - x0) / 2 + ALONG_CM * cm, ACROSS_CM * cm
        c = img.crop((int(cx - half_l), int(cy - half_a), int(cx + half_l), int(cy + half_a)))
    else:
        half_l, half_a = (y1 - y0) / 2 + ALONG_CM * cm, ACROSS_CM * cm
        c = img.crop((int(cx - half_a), int(cy - half_l), int(cx + half_a), int(cy + half_l))).transpose(Image.Transpose.ROTATE_90)
    return c.convert("L").resize((SIZE, SIZE), Image.Resampling.BILINEAR)


def iou(a, b):
    ix = max(0, min(a["x1"], b["x1"]) - max(a["x0"], b["x0"])); iy = max(0, min(a["y1"], b["y1"]) - max(a["y0"], b["y0"]))
    u = (a["x1"] - a["x0"]) * (a["y1"] - a["y0"]) + (b["x1"] - b["x0"]) * (b["y1"] - b["y0"]) - ix * iy
    return ix * iy / u if u > 0 else 0


def inside(a, b, slack):
    return a["x0"] >= b["x0"] - slack and a["y0"] >= b["y0"] - slack and a["x1"] <= b["x1"] + slack and a["y1"] <= b["y1"] + slack


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cands", default="bench/datasets/win_v1/candidates.jsonl")
    ap.add_argument("--labels", default="bench/datasets/win_v1/labels.txt")
    ap.add_argument("--final", default="bench/datasets/label_v3/pages.jsonl")
    ap.add_argument("--files", default="bench/harvest/il/files")
    ap.add_argument("--out", default="bench/datasets/gaps_v1")
    a = ap.parse_args()
    lab = {}
    for line in open(a.labels, encoding="utf-8"):
        p = line.split()
        if len(p) == 2 and p[0].startswith("w"):
            lab[p[0]] = p[1]
    final = {}
    for line in open(a.final, encoding="utf-8"):
        if line.strip():
            p = json.loads(line); final[(p["sha"], p["page"])] = [b for b in p["boxes"] if b["cls"] == "window"]
    counts = {}
    rows = []
    for line in open(a.cands, encoding="utf-8"):
        if not line.strip():
            continue
        p = json.loads(line)
        key = (p["sha"], p["page"])
        if key not in final:
            continue  # sheet left out after the whole-sheet check
        split = "val" if int(hashlib.sha1(p["sha"].encode()).hexdigest(), 16) % 10 == 0 else "train"
        k = p["cmPerUnit"]
        scale = min(6.0, max(0.75, PX_PER_CM * k))
        img = pdfium.PdfDocument(os.path.join(a.files, p["sha"] + ".pdf"))[p["page"] - 1].render(scale=scale).to_pil()
        for c in p["cands"]:
            l = lab.get(c["id"], "?")
            if l == "?":
                continue
            # the final boxes are the truth: a window struck in the check is
            # not one, and merged boxes contain their pieces
            win = any(iou(c, w) > 0.4 or inside(c, w, 10 / k) for w in final[key])
            cls = "window" if win else ("other" if l == "x" or l == "window" else None)
            if cls is None:
                continue
            d = os.path.join(a.out, split, cls)
            os.makedirs(d, exist_ok=True)
            crop(img, c, k, scale).save(os.path.join(d, f"{c['id']}.png"))
            counts[(split, cls)] = counts.get((split, cls), 0) + 1
            rows.append({"id": c["id"], "sha": p["sha"], "page": p["page"], "split": split, "cls": cls, "src": c.get("src", "")})
    with open(os.path.join(a.out, "crops.jsonl"), "w", encoding="utf-8") as f:
        f.write("".join(json.dumps(r) + "\n" for r in rows))
    print(counts)


if __name__ == "__main__":
    main()
