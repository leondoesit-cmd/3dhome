"""Merge label sources for one training round on our sheets.

    python tools/ml_merge.py --sym bench/datasets/plans_sym/pages.jsonl --pred bench/out/ml_predict/fpcad_v1_all/detections.jsonl
        --out bench/datasets/plans_v2 [--min-score 0.65] [--with bench/datasets/fpcad_v1]

Per page: the swing-arc doors and the hand-labelled symbols from
tools/ml_dataset.mjs (renamed to the model's classes), plus the previous
model's confident detections (pseudo-labels) where no labelled box already
covers them; its unsure ones are painted out of the image. Writes pages.jsonl + classes.json for tools/ml_render.py, and a
data.yaml that trains on these tiles together with the --with dataset's.
"""
import argparse, json, os

CLASSES = ["door", "window", "bed", "sofa", "chair", "table", "wardrobe", "sink", "hob", "bathtub", "shower", "elevator"]
# our earlier symbol labels → model classes (toilet, plant, washing machine
# have no class yet and stay background, as in FloorPlanCAD)
RENAME = {"door": "door", "window": "window", "wardrobe": "wardrobe", "washbasin": "sink", "kitchen_sink": "sink",
          "bathtub": "bathtub", "shower": "shower", "single_bed": "bed", "double_bed": "bed", "desk": "table",
          "dining_table": "table", "armchair": "sofa", "sofa": "sofa", "hob": "hob"}


def iou(a, b):
    ix = max(0, min(a["x1"], b["x1"]) - max(a["x0"], b["x0"])); iy = max(0, min(a["y1"], b["y1"]) - max(a["y0"], b["y0"]))
    u = (a["x1"] - a["x0"]) * (a["y1"] - a["y0"]) + (b["x1"] - b["x0"]) * (b["y1"] - b["y0"]) - ix * iy
    return ix * iy / u if u > 0 else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sym", default="bench/datasets/plans_sym/pages.jsonl")
    ap.add_argument("--pred", default="bench/out/ml_predict/fpcad_v1_all/detections.jsonl")
    ap.add_argument("--out", default="bench/datasets/plans_v2")
    ap.add_argument("--min-score", type=float, default=0.6)
    ap.add_argument("--min-erase", type=float, default=0.25, help="detections between this and --min-score are painted out")
    ap.add_argument("--with", dest="other", default="bench/datasets/fpcad_v1")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    pred = {}
    for l in open(a.pred, encoding="utf-8"):
        if l.strip():
            p = json.loads(l); pred[(p["sha"], p["page"])] = p["boxes"]
    counts, pseudo, erased, n = {}, 0, 0, 0
    with open(os.path.join(a.out, "pages.jsonl"), "w", encoding="utf-8") as out:
        for l in open(a.sym, encoding="utf-8"):
            if not l.strip():
                continue
            p = json.loads(l)
            boxes = [{**b, "cls": RENAME[b["cls"]]} for b in p["boxes"] if b["cls"] in RENAME]
            erase = list(p.get("erase") or [])
            for d in pred.get((p["sha"], p["page"]), []):
                # doors come from the arcs; elsewhere a labelled box wins
                if d["cls"] == "door" or d["cls"] not in CLASSES or d["score"] < a.min_erase:
                    continue
                if any(iou(b, d) > (0.3 if b["cls"] == d["cls"] else 0.5) for b in boxes):
                    continue
                box = {k: d[k] for k in ("x0", "y0", "x1", "y1")}
                if d["score"] >= a.min_score:
                    boxes.append({"cls": d["cls"], **box}); pseudo += 1
                else:
                    # unsure: painted out, so it teaches neither the class
                    # nor "background"
                    erase.append(box); erased += 1
            p["erase"] = [e for e in erase if not any(iou(b, e) > 0.1 for b in boxes)]
            for b in boxes:
                counts[b["cls"]] = counts.get(b["cls"], 0) + 1
            p["boxes"] = boxes
            out.write(json.dumps(p) + "\n"); n += 1
    json.dump(CLASSES, open(os.path.join(a.out, "classes.json"), "w"))
    root = lambda d: os.path.abspath(d).replace(os.sep, "/")
    with open(os.path.join(a.out, "data.yaml"), "w") as fh:
        fh.write(f"train:\n  - {root(a.out)}/images/train\n  - {root(a.other)}/images/train\n")
        fh.write(f"val:\n  - {root(a.out)}/images/val\n  - {root(a.other)}/images/val\nnames:\n")
        for k, c in enumerate(CLASSES):
            fh.write(f"  {k}: {c}\n")
    print(n, "pages", "pseudo-labels", pseudo, "erased", erased, counts)


if __name__ == "__main__":
    main()
