"""Turn hand labels of crop-grid candidates into a training set.

    python tools/ml_labelled.py --data bench/datasets/label_v1

Reads <data>/candidates.jsonl (tools/ml_candidates.mjs) and <data>/labels.txt
("cNNNNN class" lines from labelling tools/ml_grids.py's grids by eye; "x" =
not a symbol, "?" = unsure). Labelled candidates become boxes, unsure ones are
painted out of the image (tools/ml_render.py), and "x" ones stay as
background. Candidates miss symbols that touch a wall, so the swing-arc doors
and sure windows of tools/ml_dataset.mjs --windows (--doors) are added and the previous model's
detections (--pred, tools/ml_predict.py) that no label explains are painted
out too. Writes <data>/pages.jsonl and classes.json for tools/ml_render.py.

    python tools/ml_labelled.py --data bench/datasets/label_v1 --doors bench/datasets/label_v1_doors/pages.jsonl
        --pred bench/out/ml_predict/v3_label_v1/detections.jsonl
"""
import argparse, collections, json, os

# the 12 classes of the FloorPlanCAD-based models first, so their weights
# carry over, then the ones only our labels have
CLASSES = ["door", "window", "bed", "sofa", "chair", "table", "wardrobe", "sink", "hob", "bathtub", "shower", "elevator",
           "toilet", "washer", "plant"]


def iou(a, b):
    ix = max(0, min(a["x1"], b["x1"]) - max(a["x0"], b["x0"])); iy = max(0, min(a["y1"], b["y1"]) - max(a["y0"], b["y0"]))
    u = (a["x1"] - a["x0"]) * (a["y1"] - a["y0"]) + (b["x1"] - b["x0"]) * (b["y1"] - b["y0"]) - ix * iy
    return ix * iy / u if u > 0 else 0


def by_page(path, key):
    out = {}
    if path:
        for line in open(path, encoding="utf-8"):
            if line.strip():
                p = json.loads(line); out[(p["sha"], p["page"])] = p[key]
    return out


def merge_windows(boxes, tol):
    """One window, one box: window boxes on the same wall line (centres
    within tol across it) that overlap along it are merged. The candidate
    sources (recognizer gap, detector guess) often both cover one window."""
    def axis(b):
        return (0, b["x0"], b["x1"], (b["y0"] + b["y1"]) / 2) if b["x1"] - b["x0"] >= b["y1"] - b["y0"] else (1, b["y0"], b["y1"], (b["x0"] + b["x1"]) / 2)
    wins, rest = [], []
    for b in boxes:
        (wins if b["cls"] == "window" else rest).append(dict(b))
    out = []
    for b in sorted(wins, key=lambda b: -max(b["x1"] - b["x0"], b["y1"] - b["y0"])):
        for q in out:
            A, B = axis(q), axis(b)
            if A[0] == B[0] and abs(A[3] - B[3]) <= tol and min(A[2], B[2]) - max(A[1], B[1]) > 0:
                for k, f in (("x0", min), ("y0", min), ("x1", max), ("y1", max)):
                    q[k] = f(q[k], b[k])
                break
        else:
            out.append(b)
    return rest + out


def apply_overview(path, win_boxes, win_erase):
    """Whole-sheet check of the window labels (preview pixels of
    bench/out/ml_win_over[N] for set win_vN, whose transforms.json maps them back): a 'wrong'
    box (by index into that preview's window list, or by a point inside it)
    becomes background, a 'miss' box is painted out (its bounds are rough), a
    'drop' sheet is left out of training. Returns the dropped sheet ids."""
    # the previews of this set: bench/out/ml_win_over for win_v1, ml_win_over2 for win_v2, …
    suffix = os.path.basename(os.path.dirname(os.path.abspath(path))).replace("win_v", "")
    tf = json.load(open(os.path.join(os.path.dirname(path), "..", "..", "out", "ml_win_over" + ("" if suffix == "1" else suffix), "transforms.json")))
    drop = set()
    for line in open(path, encoding="utf-8"):
        parts = line.split("#")[0].split()
        if len(parts) < 2 or parts[0] not in tf:
            continue
        sid, op, nums = parts[0], parts[1], [float(v) for v in parts[2:]]
        t = tf[sid]
        key = (t["sha"], t["page"])
        to_sheet = lambda x, y: ((x / t["f"] + t["cx0"]) / t["scale"], (y / t["f"] + t["cy0"]) / t["scale"])
        if op == "drop":
            drop.add(sid)
        elif op in ("wrong", "wrongat"):
            # a 'wrong' index refers to the preview's list; find that box
            if op == "wrong":
                ref = t["windows"][int(nums[0])]
                hit = lambda b: all(abs(b[k] - ref[k]) < 0.5 for k in ("x0", "y0", "x1", "y1"))
            else:
                x, y = to_sheet(nums[0], nums[1])
                pad = 3 / t["f"] / t["scale"]
                hit = lambda b: b["x0"] - pad <= x <= b["x1"] + pad and b["y0"] - pad <= y <= b["y1"] + pad
            win_boxes[key] = [b for b in win_boxes.get(key, []) if not hit(b)]
        elif op == "miss":
            x0, y0 = to_sheet(nums[0], nums[1]); x1, y1 = to_sheet(nums[2], nums[3])
            win_erase.setdefault(key, []).append({"x0": x0, "y0": y0, "x1": x1, "y1": y1})
    return drop


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench/datasets/label_v1")
    ap.add_argument("--doors", help="tools/ml_dataset.mjs pages.jsonl of the same pages (swing-arc doors; with --windows also sure windows, the unsure ones painted out)")
    ap.add_argument("--pred", help="tools/ml_predict.py detections.jsonl of the same pages")
    ap.add_argument("--min-pred", type=float, default=0.2)
    ap.add_argument("--windows", help="dir with window candidates (tools/ml_window_cands.mjs) and their labels.txt; "
                    "these hand-checked windows replace the recognizer's; its overview.txt (whole-sheet check) "
                    "drops boxes ('wrong'/'wrongat'), paints out missed windows ('miss') and leaves sheets out ('drop')")
    a = ap.parse_args()
    doors, pred = by_page(a.doors, "boxes"), by_page(a.pred, "boxes")
    doors_erase = by_page(a.doors, "erase") if a.doors else {}
    win_boxes, win_erase = {}, {}
    if a.windows:
        wl = {}
        for line in open(os.path.join(a.windows, "labels.txt"), encoding="utf-8"):
            parts = line.split()
            if len(parts) == 2 and parts[0].startswith("w"):
                wl[parts[0]] = parts[1]
        for line in open(os.path.join(a.windows, "candidates.jsonl"), encoding="utf-8"):
            if not line.strip():
                continue
            p = json.loads(line); key = (p["sha"], p["page"])
            for c in p["cands"]:
                box = {k: c[k] for k in ("x0", "y0", "x1", "y1")}
                lab = wl.get(c["id"], "?")
                if lab == "window":
                    win_boxes.setdefault(key, []).append({"cls": "window", **box})
                elif lab != "x":
                    win_erase.setdefault(key, []).append(box)
    drop_sheets = set()
    over = os.path.join(a.windows, "overview.txt") if a.windows else ""
    if over and os.path.exists(over):
        drop_sheets = apply_overview(over, win_boxes, win_erase)
    labels = {}
    for line in open(os.path.join(a.data, "labels.txt"), encoding="utf-8"):
        parts = line.split()
        if len(parts) == 2 and parts[0].startswith("c"):
            labels[parts[0]] = parts[1]  # a later line corrects an earlier one
    counts, missing, pages = collections.Counter(), 0, 0
    with open(os.path.join(a.data, "pages.jsonl"), "w", encoding="utf-8") as out:
        for line in open(os.path.join(a.data, "candidates.jsonl"), encoding="utf-8"):
            if not line.strip():
                continue
            p = json.loads(line)
            boxes, erase, background = [], [], []
            for c in p["cands"]:
                lab = labels.get(c["id"])
                box = {k: c[k] for k in ("x0", "y0", "x1", "y1")}
                if lab is None:
                    missing += 1
                    erase.append(box)
                elif lab == "?" or (lab != "x" and lab not in CLASSES):
                    erase.append(box)
                elif lab != "x":
                    boxes.append({"cls": lab, **box})
                else:
                    background.append(box)
            key = (p["sha"], p["page"])
            if p["sha"][:8] in drop_sheets:
                continue
            # hand-checked windows win over the recognizer's (the rule's
            # sure and unsure ones are all among the checked candidates)
            if a.windows:
                for w in win_boxes.get(key, []):
                    if not any(b["cls"] == "window" and iou(b, w) > 0.2 for b in boxes):
                        boxes.append(w)
                erase += win_erase.get(key, [])
            for d in doors.get(key, []):
                if a.windows and d["cls"] == "window":
                    continue
                if d["cls"] in ("door", "window") and not any(b["cls"] == d["cls"] and iou(b, d) > 0.2 for b in boxes):
                    boxes.append(d)
            if not a.windows:
                # recognizer windows it was unsure of (tools/ml_windows.mjs)
                erase += doors_erase.get(key, [])
            for d in pred.get(key, []):
                box = {k: d[k] for k in ("x0", "y0", "x1", "y1")}
                # a detection on a candidate labelled "x" is the old model's
                # mistake and stays a lesson; anything else no label explains
                # is painted out
                if d["score"] < a.min_pred or any(iou(b, box) > 0.3 for b in boxes) or any(iou(b, box) > 0.5 for b in background):
                    continue
                erase.append(box)
            erase = [e for e in erase if not any(iou(b, e) > 0.1 for b in boxes)]
            boxes = merge_windows(boxes, 25 / p["cmPerUnit"])
            for b in boxes:
                counts[b["cls"]] += 1
            out.write(json.dumps({"sha": p["sha"], "page": p["page"], "cmPerUnit": p["cmPerUnit"], "boxes": boxes, "erase": erase}) + "\n")
            pages += 1
    json.dump(CLASSES, open(os.path.join(a.data, "classes.json"), "w"))
    print(pages, "pages", sum(counts.values()), "boxes", dict(counts), "unlabelled", missing)


if __name__ == "__main__":
    main()
