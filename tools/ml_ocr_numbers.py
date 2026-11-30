"""Text on a plan sheet read by OCR, as text items the vector recognizer takes
(prims.texts), for sheets whose lettering is drawn as outlines (no text layer).

    python tools/ml_ocr_numbers.py --pages bench/out/gold_pages.jsonl --only id,id --out bench/out/ocr_texts.jsonl

OCR: Rivok Labs' Hebrew PaddleOCR finetunes (Apache-2.0,
github.com/RivoksLab/paddleocr-hebrew): word-det (DBNet, 4.6 MB) and
mobile-word (PPLCNetV3 CTC, 7.4 MB, Hebrew + Latin + digits), copied to
models/hebocr/ as word_det.onnx, word_rec.onnx, charset.txt. The page is
rendered at --scale px per sheet unit (2.5 ≈ 180 dpi) and read in overlapping
tiles, once upright and once turned a quarter so numbers written bottom-to-top
read too. Writes { sha, page, id, texts: [{ str, x, y, size, width, angle,
score }] } in sheet units (y down, baseline origin, as pdf_primitives reads
text). The browser does the same in js/ml/plan_ocr.js.
"""
import argparse, json, math, os

import cv2
import numpy as np
import onnxruntime as ort
import pypdfium2 as pdfium


class HebrewOcr:
    def __init__(self, models="models/hebocr"):
        opt = ["CPUExecutionProvider"]
        self.det = ort.InferenceSession(os.path.join(models, "word_det.onnx"), providers=opt)
        self.rec = ort.InferenceSession(os.path.join(models, "word_rec.onnx"), providers=opt)
        self.vocab = ["blank"] + [l.rstrip("\n") for l in open(os.path.join(models, "charset.txt"), encoding="utf-8")] + [" "]

    def detect(self, img, thresh=0.4, unclip=1.3):
        """Word boxes (x0, y0, x1, y1) in img pixels; img BGR uint8, any size."""
        h, w = img.shape[:2]
        nh, nw = (h + 31) // 32 * 32, (w + 31) // 32 * 32
        pad = np.zeros((nh, nw, 3), np.uint8)
        pad[:h, :w] = img
        x = (cv2.cvtColor(pad, cv2.COLOR_BGR2RGB).astype(np.float32) / 255 - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
        prob = self.det.run(None, {self.det.get_inputs()[0].name: x.transpose(2, 0, 1)[None].astype(np.float32)})[0][0, 0, :h, :w]
        cs, _ = cv2.findContours((prob > thresh).astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        out = []
        for c in cs:
            a, p = cv2.contourArea(c), cv2.arcLength(c, True)
            if a < 3 or p == 0:
                continue
            d = a * unclip / p
            bx, by, bw, bh = cv2.boundingRect(c)
            x0, y0, x1, y1 = max(0, bx - d), max(0, by - d), min(w, bx + bw + d), min(h, by + bh + d)
            if x1 - x0 >= 6 and y1 - y0 >= 6:
                out.append((int(x0), int(y0), int(x1), int(y1)))
        return out

    def read(self, img, box):
        """(text, mean confidence) of one word box: height 48, width rounded to 16, white pad."""
        x0, y0, x1, y1 = box
        c = img[y0:y1, x0:x1]
        if c.size == 0:
            return "", 0.0
        want = int(round(48 * c.shape[1] / max(c.shape[0], 1)))
        nw = max(32, min(3200, (want + 15) // 16 * 16))
        r = cv2.resize(c, (max(1, min(nw, want)), 48))
        if r.shape[1] < nw:
            r = np.concatenate([r, np.full((48, nw - r.shape[1], 3), 255, np.uint8)], 1)
        o = self.rec.run(None, {self.rec.get_inputs()[0].name: ((r.astype(np.float32) / 255 - 0.5) / 0.5).transpose(2, 0, 1)[None]})[0][0]
        ids, conf = o.argmax(-1), o.max(-1)
        chars, cs, prev = [], [], -1
        for i, cf in zip(ids, conf):
            if i != prev and i != 0 and i < len(self.vocab):
                chars.append(self.vocab[i]); cs.append(cf)
            prev = i
        return "".join(chars), float(np.mean(cs)) if cs else 0.0


def read_image(ocr, img, tile=960, overlap=160, min_conf=0.6):
    """Words in img pixels: [(text, x0, y0, x1, y1, conf)], tiles merged."""
    H, W = img.shape[:2]
    step = tile - overlap
    found = []
    for ty in range(0, max(1, H - overlap), step):
        for tx in range(0, max(1, W - overlap), step):
            t = img[ty:ty + tile, tx:tx + tile]
            for b in ocr.detect(t):
                s, cf = ocr.read(t, b)
                s = s.strip()
                if s and cf >= min_conf:
                    found.append((s, tx + b[0], ty + b[1], tx + b[2], ty + b[3], cf))
    out = []
    for f in sorted(found, key=lambda f: -f[-1]):
        cx, cy = (f[1] + f[3]) / 2, (f[2] + f[4]) / 2
        if not any(abs(cx - (o[1] + o[3]) / 2) < 8 and abs(cy - (o[2] + o[4]) / 2) < 8 for o in out):
            out.append(f)
    return out


def page_texts(ocr, img, scale):
    """Text items in sheet units from an upright and a quarter-turned pass."""
    H, W = img.shape[:2]
    texts = []
    for s, x0, y0, x1, y1, cf in read_image(ocr, img):
        texts.append({"str": s, "x": x0 / scale, "y": y1 / scale, "size": (y1 - y0) / scale, "width": (x1 - x0) / scale, "angle": 0, "score": round(cf, 3)})
    # a quarter turn clockwise reads bottom-to-top text upright; a point
    # (u, v) of the turned image is (v, H - 1 - u) of the page
    rot = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    for s, u0, v0, u1, v1, cf in read_image(ocr, rot):
        ox0, ox1, oy0, oy1 = v0, v1, H - 1 - u1, H - 1 - u0
        cx, cy, size, width = (ox0 + ox1) / 2, (oy0 + oy1) / 2, ox1 - ox0, oy1 - oy0
        # read upwards (angle −90°): the baseline origin is below the middle
        texts.append({"str": s, "x": (cx + 0.35 * size) / scale, "y": (cy + width / 2) / scale, "size": size / scale, "width": width / scale, "angle": -math.pi / 2, "score": round(cf, 3)})
    return texts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pages", required=True)
    ap.add_argument("--only", default="")
    ap.add_argument("--files", default="bench/harvest/il/files")
    ap.add_argument("--out", default="bench/out/ocr_texts.jsonl")
    ap.add_argument("--scale", type=float, default=2.5, help="render px per sheet unit (pt)")
    a = ap.parse_args()
    only = [s for s in a.only.split(",") if s]
    ocr = HebrewOcr()
    with open(a.out, "w", encoding="utf-8") as out:
        for line in open(a.pages, encoding="utf-8"):
            p = json.loads(line)
            if only and not any(o in (p.get("id") or p["sha"]) for o in only):
                continue
            pil = pdfium.PdfDocument(os.path.join(a.files, p["sha"] + ".pdf"))[p["page"] - 1].render(scale=a.scale).to_pil().convert("RGB")
            img = cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR)
            texts = page_texts(ocr, img, a.scale)
            out.write(json.dumps({"sha": p["sha"], "page": p["page"], "id": p.get("id"), "texts": texts}, ensure_ascii=False) + "\n")
            nums = [t["str"] for t in texts if t["str"].strip("-").isdigit()]
            print(p.get("id") or p["sha"][:8], len(texts), "words,", len(nums), "numbers:", " ".join(nums[:30]), flush=True)


if __name__ == "__main__":
    main()
