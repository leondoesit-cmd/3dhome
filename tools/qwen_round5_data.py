"""Attach PDF and teacher room names to the frozen round-3 splits and pixel boxes."""

from collections import Counter, defaultdict
import json
import re

from qwen_room_data import (
    ROOT, SKIP, UNIT_ID, WORK, augment, kind, merge_labels, protected, read, teacher_rows, write,
)

RUNS = ROOT / "models/qwen-plan-runs"
PAGE_KEYS = ("id", "png", "width", "height", "site", "sha")
HEBREW = re.compile(r"[\u05d0-\u05ea]")


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def with_names(page, raw, teacher, split):
    page_id = page["id"]
    require(teacher["accepted"] and not teacher["retry"], page_id)
    require(raw["sha"] == teacher["sha"] == page["sha"], page_id)
    require(raw["split"] == teacher["split"] == page["split"] == split, page_id)
    rebuilt, anchors = merge_labels(raw, teacher["rooms"])
    require(rebuilt == page["labels"] and anchors == page["anchors"], f"round-3 merge {page_id}")
    names_at_anchor = defaultdict(set)
    for anchor in anchors:
        names_at_anchor[anchor["x"], anchor["y"], anchor["kind"]].add(anchor["text"])
    retained = [
        room for room in teacher["rooms"] if not SKIP.search(room["label"])
        and not UNIT_ID.fullmatch(room["label"].strip())
        and room["box"][2] > room["box"][0] and room["box"][3] > room["box"][1]
    ]
    for target, room in zip(rebuilt, retained, strict=True):
        require(target["box"] == room["box"] and target["teacherKind"] == kind(room, "label"), page_id)
        name, source = room["label"], "teacher"
        if target["provenance"] == "inkling+pdf-text":
            matches = names_at_anchor[target["x"], target["y"], target["kind"]]
            require(len(matches) == 1, f"ambiguous PDF text {page_id} {target}")
            printed = next(iter(matches))
            if printed.strip():
                name, source = printed, "pdf-text"
        target["name"] = name if name.strip() else ""
        target["nameSource"] = source if name.strip() else "missing"
    return dict(page, labels=rebuilt)


def flatten(rebuilt, saved):
    require(all(rebuilt[key] == saved[key] for key in PAGE_KEYS), saved["id"])
    require((ROOT / saved["png"]).is_file(), f"missing image {saved['png']}")
    labels = []
    for named, original in zip(rebuilt["labels"], saved["labels"], strict=True):
        require(all(named[key] == value for key, value in original.items()), f"changed target {saved['id']}")
        labels.append({key: named[key] for key in ("kind", "box", "name", "nameSource")})
    return dict({key: saved[key] for key in PAGE_KEYS}, labels=labels)


def summary(pages):
    labels = [room for page in pages for room in page["labels"]]
    return {
        "pages": len(pages), "rooms": len(labels), "sites": dict(Counter(page["site"] for page in pages)),
        "nameSources": dict(Counter(room["nameSource"] for room in labels)),
        "hebrewBySource": dict(Counter(room["nameSource"] for room in labels if HEBREW.search(room["name"]))),
        "uniqueDocuments": len({p["sha"] for p in pages}),
    }


def main():
    teacher = teacher_rows(WORK / "teacher.jsonl")
    raw = {row["id"]: row for row in read(WORK / "queue.json")}
    gold, held_shas, held_sites = protected()
    all_ids, shas, sites = set(), {}, {}
    audit = {}
    for split in ("train", "dev"):
        originals = read(RUNS / "round3" / f"{split}.json")
        rows, augmented = [], []
        for saved in originals:
            page = with_names(saved, raw[saved["id"]], teacher[saved["id"]], split)
            rows.append(flatten(page, saved))
            require(saved["sha"] not in gold, f"gold document {saved['id']}")
            held = saved["site"].removeprefix("www.") in held_sites
            require(held == (split == "dev") and (saved["sha"] in held_shas) == held, saved["id"])
            for copy, variant in enumerate(saved.get("variants", []), 1):
                require(split == "train" and variant["parent"] == saved["id"], saved["id"])
                expected = WORK / "augmented" / f"{saved['id']}-aug{copy}.jpg"
                require(expected.is_file(), f"missing round-3 variant {expected}")
                augmented.append(flatten(augment(page, copy), variant))
        require(len(rows) == (636 if split == "train" else 48), split)
        require(len(augmented) == (1272 if split == "train" else 0), split)
        all_rows = rows + augmented
        ids = {p["id"] for p in all_rows}
        require(len(ids) == len(all_rows) and not ids & all_ids, f"duplicate IDs in {split}")
        all_ids.update(ids)
        shas[split] = {p["sha"] for p in all_rows}
        sites[split] = {p["site"].removeprefix("www.") for p in all_rows}
        audit[split] = {"original": summary(rows), "augmented": summary(augmented), "total": summary(all_rows)}
        write(RUNS / "round5" / f"{split}.json", all_rows)
    audit["overlap"] = {
        "goldDocuments": len((shas["train"] | shas["dev"]) & gold),
        "trainDevDocuments": len(shas["train"] & shas["dev"]),
        "trainDevSites": len(sites["train"] & sites["dev"]),
    }
    require(not any(audit["overlap"].values()), audit["overlap"])
    write(RUNS / "round5" / "data-audit.json", audit)
    print(json.dumps(audit, indent=2))


if __name__ == "__main__":
    main()
