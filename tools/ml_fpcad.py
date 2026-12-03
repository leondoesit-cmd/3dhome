"""FloorPlanCAD (Voxel51 FiftyOne copy, test split) → YOLO tiles matching our plans.

    python tools/ml_fpcad.py --raw bench/datasets/floorplancad_raw --out bench/datasets/fpcad_v1

FloorPlanCAD crops are colour CAD renders at ~1.2 px per cm; our tiles are
black-on-white at ~0.35 px per cm (tools/ml_render.py). Each image is turned
into dark-on-white greys (any coloured ink becomes dark), rescaled so its
doors come out the size ours do (no doors: a fixed 0.28 factor), pasted on a
white 640 tile, and its labels mapped onto our classes. Classes with no
counterpart (walls, railings, parking, urinals…) are dropped.
"""
import argparse, json, os, random, statistics

from PIL import Image

CLASSES = ["door", "window", "bed", "sofa", "chair", "table", "wardrobe", "sink", "hob", "bathtub", "shower", "elevator"]
# The Voxel51 copy's label names are shifted against its drawings: this map
# follows what each label's boxes actually show (checked on crop sheets,
# 2026-11-29). Labels whose boxes were mixed or unclear (toilet, gas_stove,
# refrigerator, bath_tub, washing_machine, wardrobe, the cabinets, single_door,
# stair, escalator, class_32/34/35…) are left out.
MAP = {
    "double door": "door", "sliding door": "door", "window": "window",
    "bed": "bed", "sofa": "sofa", "chair": "chair", "table": "table",
    "tv cabinet": "wardrobe", "bath": "sink", "sink": "hob", "squat toilet": "bathtub", "urinal": "shower",
    "class 31": "elevator",
}
DOOR_PX = 30  # an ~90 cm door leaf in our tiles


def norm(label):
    return str(label or "").strip().lower().replace("_", " ")


def detections(sample):
    for v in sample.values():
        if isinstance(v, dict) and isinstance(v.get("detections"), list):
            return v["detections"]
    return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="bench/datasets/floorplancad_raw")
    ap.add_argument("--out", default="bench/datasets/fpcad_v1")
    ap.add_argument("--tile", type=int, default=640)
    a = ap.parse_args()
    data = json.load(open(os.path.join(a.raw, "samples.json"), encoding="utf-8"))
    samples = data["samples"] if isinstance(data, dict) else data
    rnd = random.Random(1)
    for s in ("train", "val"):
        os.makedirs(os.path.join(a.out, "images", s), exist_ok=True)
        os.makedirs(os.path.join(a.out, "labels", s), exist_ok=True)
    seen, counts, unmapped = 0, {}, {}
    for i, smp in enumerate(samples):
        path = os.path.join(a.raw, smp.get("filepath", ""))
        if not os.path.exists(path):
            continue
        im = Image.open(path).convert("RGBA")
        W, H = im.size
        dets = detections(smp)
        boxes = []
        for d in dets:
            lab = norm(d.get("label"))
            cls = MAP.get(lab)
            if not cls:
                unmapped[lab] = unmapped.get(lab, 0) + 1
                continue
            x, y, w, h = d["bounding_box"]  # relative top-left x, y, w, h
            boxes.append((CLASSES.index(cls), x * W, y * H, (x + w) * W, (y + h) * H))
        doors = [max(x1 - x0, y1 - y0) for c, x0, y0, x1, y1 in boxes if c == 0]
        f = DOOR_PX / statistics.median(doors) if doors else 0.28
        f = min(0.6, max(0.12, f))
        # colour ink → dark grey on white (our renders are monochrome)
        white = Image.new("RGBA", im.size, (255, 255, 255, 255))
        g = Image.alpha_composite(white, im).convert("L").point(lambda v: 255 if v > 245 else min(v, 90))
        g = g.resize((max(1, round(W * f)), max(1, round(H * f))), Image.LANCZOS).convert("RGB")
        tile = Image.new("RGB", (a.tile, a.tile), (255, 255, 255))
        ox, oy = rnd.randint(0, max(0, a.tile - g.width)), rnd.randint(0, max(0, a.tile - g.height))
        tile.paste(g, (ox, oy))
        rows = []
        for c, x0, y0, x1, y1 in boxes:
            x0, y0, x1, y1 = x0 * f + ox, y0 * f + oy, x1 * f + ox, y1 * f + oy
            x0, y0, x1, y1 = max(0, x0), max(0, y0), min(a.tile, x1), min(a.tile, y1)
            if x1 - x0 < 3 or y1 - y0 < 3:
                continue
            rows.append(f"{c} {(x0 + x1) / 2 / a.tile:.5f} {(y0 + y1) / 2 / a.tile:.5f} {(x1 - x0) / a.tile:.5f} {(y1 - y0) / a.tile:.5f}")
            counts[CLASSES[c]] = counts.get(CLASSES[c], 0) + 1
        split = "val" if i % 10 == 0 else "train"
        name = f"fpcad-{os.path.splitext(os.path.basename(path))[0]}"
        tile.save(os.path.join(a.out, "images", split, name + ".jpg"), quality=90)
        open(os.path.join(a.out, "labels", split, name + ".txt"), "w").write("\n".join(rows))
        seen += 1
    with open(os.path.join(a.out, "data.yaml"), "w") as fh:
        fh.write(f"path: {os.path.abspath(a.out).replace(os.sep, '/')}\ntrain: images/train\nval: images/val\nnames:\n")
        for k, c in enumerate(CLASSES):
            fh.write(f"  {k}: {c}\n")
    json.dump(CLASSES, open(os.path.join(a.out, "classes.json"), "w"))
    print("images", seen, "boxes", counts)
    print("unmapped", sorted(unmapped.items(), key=lambda kv: -kv[1])[:30])


if __name__ == "__main__":
    main()
