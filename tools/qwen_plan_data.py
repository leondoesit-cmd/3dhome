"""Assemble supervised plan labels and convert Qwen predictions for score.mjs."""

import argparse
import json
import re
import struct
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROOM_OUTPUT_TOKENS = 3072
WORK = ROOT / "bench/out/qwen-plan"
GOLD = ROOT / "bench/out/vlm_cmp"
PREVIOUS = ROOT / "bench/out/inkling-rooms/final"
KINDS = {"b": "bedroom", "w": "bathroom", "k": "kitchen", "l": "living", "d": "dining",
         "a": "balcony", "e": "entrance", "u": "laundry", "s": "storage", "o": "office", "x": "other"}
CODE = {kind: code for code, kind in KINDS.items()}
PROMPT = ('Read the printed room labels in this apartment floor plan. Return only JSON like '
          '{"rooms":[["b",120,230,150,250]]}. Each entry is [kind,x0,y0,x1,y1] on a '
          '0–1000 grid from the top-left. Box the printed label. Kinds: b bedroom or safe room, '
          'w bathroom, k kitchen, l living, d dining, a balcony, e entrance, u laundry, '
          's storage, o office, x other. Skip common stairs, legends and voids.')
BASE_TYPES = ["bedroom", "bathroom", "kitchen", "living", "dining", "balcony", "entrance", "other"]
BASE_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["rooms"],
    "properties": {"rooms": {"type": "array", "maxItems": 24, "items": {
        "type": "object", "additionalProperties": False, "required": ["name", "type", "dims", "box"],
        "properties": {"name": {"type": "string", "maxLength": 40},
                       "type": {"type": "string", "enum": BASE_TYPES},
                       "dims": {"type": "string", "maxLength": 24},
                       "box": {"type": "array", "minItems": 4, "maxItems": 4,
                               "items": {"type": "integer", "minimum": 0, "maximum": 4000}}}}}},
}


def baseline_prompt(width, height):
    return (f'This is an apartment floor plan, {width} by {height} pixels. Return only JSON: '
            '{"rooms":[{"name":"<label as printed, Hebrew as written>","type":"bedroom|bathroom|kitchen|'
            'living|dining|balcony|entrance|other","dims":"<numbers printed in the room>","box":[x0,y0,x1,y1]}]} '
            'with box in image pixels. One entry per room or open-plan zone; skip stairs and voids.')


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    temp.replace(path)


def png_size(path):
    with path.open("rb") as stream:
        header = stream.read(24)
    if len(header) != 24 or header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR":
        raise ValueError(f"Invalid PNG header: {path}")
    return struct.unpack(">II", header[16:24])


def label_code(kind, text):
    if kind != "other":
        return CODE[kind]
    for code, pattern in [("u", r"כביסה|ש[י]?רות|laundry|utility"), ("s", r"מחסן|storage"),
                          ("o", r"עבודה|office|study")]:
        if re.search(pattern, text, flags=re.I):
            return code
    return "x"


def compact_target(page):
    dims = [page["width"], page["height"]] * 2
    labels = sorted(page["labels"], key=lambda label: (label["box"][1], label["box"][0], label["kind"]))
    rooms = []
    for label in labels:
        box = [max(0, min(1000, round(value * 1000 / dim))) for value, dim in zip(label["box"], dims)]
        if box[0] < box[2] and box[1] < box[3]:
            rooms.append([label["kind"], *box])
    return json.dumps({"rooms": rooms}, separators=(",", ":"))


def score_rooms(answer, page, input_size, baseline):
    parsed = json.loads(answer)
    rooms = parsed["rooms"]
    if not isinstance(rooms, list):
        raise ValueError("Expected a rooms array")
    out = []
    for room in rooms:
        if baseline:
            if not isinstance(room, dict) or set(room) != {"type", "name", "dims", "box"}:
                continue
            kind, name, box = room["type"], room["name"], room["box"]
            if kind not in BASE_TYPES or not isinstance(name, str) or not isinstance(room["dims"], str):
                continue
            if len(name) > 40 or len(room["dims"]) > 24:
                continue
            grid = input_size * 2
            limit = 4000
        else:
            named = page.get('readNames', False)
            if not isinstance(room, list) or len(room) != (6 if named else 5) or not isinstance(room[0], str) or room[0] not in KINDS:
                continue
            kind, box = KINDS[room[0]], room[1:5]
            # The benchmark recognizes laundry, storage and office through the name field.
            name = kind if kind in ("laundry", "storage", "office") else ""
            if named:
                if not isinstance(room[5], str):
                    continue
                name = room[5]
            grid = [1000] * 4
            limit = 1000
        if not isinstance(box, list) or len(box) != 4 or not all(type(p) is int and 0 <= p <= limit for p in box):
            continue
        dims = [page["width"], page["height"]] * 2
        scaled = [min(dim, round(value * dim / factor)) for value, dim, factor in zip(box, dims, grid)]
        if scaled[0] < scaled[2] and scaled[1] < scaled[3]:
            out.append({"type": kind, "name": name, "box": scaled})
    return out


def layout_points(page):
    return [(l["kind"],l["x"]/page["width"],l["y"]/page["height"]) for l in page["labels"]]


def similar_layout(first, second):
    threshold = max(6, (9*max(len(first),len(second))+9)//10)
    if min(len(first),len(second)) < threshold:
        return False
    remaining = list(second)
    matches = 0
    for kind,x,y in first:
        distances = [((x-u)**2+(y-v)**2,i) for i,(other,u,v) in enumerate(remaining) if kind==other]
        if distances:
            distance,index = min(distances)
            if distance <= .025**2:
                matches += 1
                remaining.pop(index)
    return matches >= threshold


def assemble():
    train, dev = (read(PREVIOUS / f"{split}.json") for split in ("train", "dev"))
    gold = {p["sha"] for p in read(ROOT / "bench/harvest/il/gold.json")}
    held_out = {p["sha"] for p in dev} | gold
    dev_sites = {p["site"] for p in dev} | {"oron-group.co.il"}
    teacher = WORK / "teacher.jsonl"
    taught = {}
    if teacher.exists():
        for line in teacher.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            if row["accepted"] and not row["retry"]:
                taught[row["id"]] = row
    added = read(WORK / "rendered.json")
    if len({p["id"] for p in train + dev + added}) != len(train) + len(dev) + len(added):
        raise ValueError("Duplicate source page id")
    if any(p["sha"] in held_out or p["site"] in dev_sites for p in train + added):
        raise ValueError("Training source overlaps the dev split or gold PDFs")
    if any(p["sha"] in gold for p in dev):
        raise ValueError("A dev source is a gold PDF")

    counts = Counter()
    for split, pages in (("train", train + added), ("dev", dev)):
        result = []
        layouts = {}
        for p in pages:
            path = ROOT / p["png"]
            width, height = png_size(path)
            if (width, height) != (p["width"], p["height"]) or max(width, height) != 1200:
                raise ValueError(f'Unexpected image dimensions for {p["id"]}')
            source = p.get("source", "inherited-vector")
            labels = [{"kind": label_code(l["type"], l["text"]), "box": l["box"],
                       "x": l["x"], "y": l["y"], "provenance": "pdf-text"} for l in p["labels"]]
            if source in ("outlined-pdf", "raster-pdf"):
                row = taught.get(p["id"])
                if not row:
                    continue
                if row["sha"] != p["sha"] or row["source"] != source:
                    raise ValueError(f'Teacher provenance changed for {p["id"]}')
                for room in row["rooms"]:
                    a, b, c, d = room["box"]
                    if any(label["provenance"] == "pdf-text" and a <= label["x"] <= c and b <= label["y"] <= d
                           for label in labels):
                        continue
                    labels.append({"kind": label_code(room["type"], room["label"]), "box": room["box"],
                                   "x": (a+c)/2, "y": (b+d)/2, "provenance": "inkling"})
            if not labels:
                continue
            page = {key: p[key] for key in ("id", "sha", "site", "width", "height", "png")}
            entry = dict(page, source=source, labels=labels)
            points = layout_points(entry)
            neighbors = layouts.setdefault(p["site"],[])
            if source == "additional-vector" and any(similar_layout(points,existing) for existing in neighbors):
                counts[split,source,"near-duplicates excluded"] += 1
                continue
            neighbors.append(points)
            result.append(entry)
            counts[split, source, "pages"] += 1
            for label in labels:
                counts[split, source, label["provenance"]] += 1
        write(WORK / f"{split}.json", result)
    for fields, count in sorted(counts.items()):
        print(" ".join(fields), count)


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    assemble()
