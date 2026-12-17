"""NVIDIA Nemotron 3.5 Parse from the community 4-bit ONNX build
(tpendragon/Nemotron-3.5-Parse-ONNX, the onnxruntime-web graphs), run in
Python: a reference runner before a browser port, and an OCR quality check.

    python tools/ml_nemotron_q4.py image.png [--max-tokens 1500]

Preprocessing follows NVIDIA's processor (models/hf/nvidia/Nemotron-3.5-Parse
hf_nemotron_parse_processor.py / hf_prefix_geometry.py): fit inside 2048 x
1664 (bilinear), pad white to rows of 16 and columns of 64 px, CLIP mean/std,
16 x 16 patches flattened channel/row/column; the position grid (128 x 128)
resampled separably — antialiased bilinear to the content's patch grid, then
bilinear sampling at each patch's content-normalised centre — given to the
encoder as pos_wy [rows, 128] and pos_wx [cols, 128]. The decoder is causal
over [image tokens, prompt, generated]; greedy with repetition penalty 1.1,
stops at </s> (2).
"""
import argparse, json, math, re, sys, time

import numpy as np
import onnxruntime as ort
from PIL import Image

ONNX = "models/hf/tpendragon/Nemotron-3.5-Parse-ONNX/onnx/"
TOK = "models/hf/tpendragon/Nemotron-3.5-Parse-ONNX/"
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], np.float32)
PROMPT = "</s><s><predict_bbox><predict_classes><output_markdown><predict_text_in_pic>"


def _linear_weights(out_n, in_n, antialias):
    """Rows of torch's bilinear (align_corners=False) resize as a matrix [out, in]."""
    import torch
    # one-hot sources as a batch, two columns wide: torch's antialiased resize
    # takes another path for a single column and gives other weights
    eye = torch.eye(in_n).reshape(in_n, 1, in_n, 1).repeat(1, 1, 1, 2)
    if out_n == 1 or min(out_n, in_n) == 1:
        w = torch.nn.functional.adaptive_avg_pool2d(eye, (out_n, 2))
    else:
        w = torch.nn.functional.interpolate(eye, size=(out_n, 2), mode="bilinear", align_corners=False, antialias=antialias)
    return w[:, 0, :, 0].T.numpy()  # [out, in]


def _sample_weights(n, content_px, content_cells):
    """grid_sample (bilinear, border, align_corners=False) at each patch's
    content-normalised centre, over a content_cells grid, as a matrix [n, cells]."""
    starts = np.arange(n, dtype=np.float32) * 16
    extents = np.clip(content_px - starts, 0, 16)
    norm = np.minimum(starts + 0.5 * extents, content_px) / content_px
    pos = norm * content_cells - 0.5  # align_corners=False pixel coordinate
    pos = np.clip(pos, 0, content_cells - 1)  # border padding
    w = np.zeros((n, content_cells), np.float32)
    lo = np.floor(pos).astype(int)
    hi = np.minimum(lo + 1, content_cells - 1)
    f = pos - lo
    for i in range(n):
        w[i, lo[i]] += 1 - f[i]
        w[i, hi[i]] += f[i]
    return w


def preprocess(img):
    """(patches [N, 768], pos_wy [R, 128], pos_wx [C, 128], content (h, w), resize scale)."""
    img = img.convert("RGB")
    w, h = img.size
    nh, nw, ar = h, w, w / h
    if h > 2048:
        nh, nw = 2048, int(2048 * ar)
    if nw > 1664:
        nw, nh = 1664, int(1664 / ar)
    if (nh, nw) != (h, w):
        img = img.resize((nw, nh), Image.BILINEAR)
    a = np.asarray(img)
    H, W = (nh + 15) // 16 * 16, (nw + 63) // 64 * 64
    pad = np.full((H, W, 3), 255, np.uint8)
    pad[:nh, :nw] = a
    x = (pad.astype(np.float32) / 255 - MEAN) / STD  # H, W, 3
    rows, cols = H // 16, W // 16
    patches = x.reshape(rows, 16, cols, 16, 3).transpose(0, 2, 4, 1, 3).reshape(rows * cols, 768)
    crow, ccol = (nh + 15) // 16, (nw + 15) // 16
    wy = _sample_weights(rows, nh, crow) @ _linear_weights(crow, 128, True)
    wx = _sample_weights(cols, nw, ccol) @ _linear_weights(ccol, 128, True)
    return patches.astype(np.float32), wy.astype(np.float32), wx.astype(np.float32), (nh, nw), nw / w


class NemotronQ4:
    def __init__(self, providers=("CPUExecutionProvider",)):
        from tokenizers import Tokenizer
        so = ort.SessionOptions()
        self.vis = ort.InferenceSession(ONNX + "vision_encoder_q4.onnx", so, providers=list(providers))
        self.emb = ort.InferenceSession(ONNX + "embed_tokens_q4.onnx", so, providers=list(providers))
        self.dec = ort.InferenceSession(ONNX + "decoder_model_merged_q4.onnx", so, providers=list(providers))
        self.tok = Tokenizer.from_file(TOK + "tokenizer.json")
        self.kv_names = [i.name for i in self.dec.get_inputs() if i.name.startswith("past_key_values")]
        self.layers = len(self.kv_names) // 2

    def run(self, img, max_tokens=1500, penalty=1.1):
        patches, wy, wx, content, scale = preprocess(img)
        t0 = time.time()
        image = self.vis.run(None, {"patches": patches, "pos_wy": wy, "pos_wx": wx})[0]
        t_vis = time.time() - t0
        ids = self.tok.encode(PROMPT, add_special_tokens=False).ids
        prompt = self.emb.run(None, {"input_ids": np.array([ids], np.int64)})[0]
        x = np.concatenate([image, prompt], 1)
        past = {n: np.zeros((1, 8, 0, 64), np.float32) for n in self.kv_names}
        seen, out, P = list(ids), [], 0
        for step in range(max_tokens):
            T = x.shape[1]
            S = P + T
            # query i (absolute P + i) sees keys 0..P + i
            bias = np.where(np.arange(S)[None, :] > (P + np.arange(T))[:, None], np.float32(-1e9), np.float32(0))
            res = self.dec.run(None, {"inputs_embeds": x, "attention_bias": bias, **past})
            logits = res[0][0, -1].astype(np.float64)
            for t in set(seen):  # HF repetition penalty
                logits[t] = logits[t] / penalty if logits[t] > 0 else logits[t] * penalty
            nxt = int(logits.argmax())
            if nxt == 2:
                break
            out.append(nxt); seen.append(nxt)
            names = [o.name for o in self.dec.get_outputs()]
            for name, val in zip(names[1:], res[1:]):
                past[name.replace("present", "past_key_values")] = val
            P = S
            x = self.emb.run(None, {"input_ids": np.array([[nxt]], np.int64)})[0]
        text = self.tok.decode(out, skip_special_tokens=False)
        return {"raw": text, "tokens": len(out), "vision_s": round(t_vis, 1), "total_s": round(time.time() - t0, 1), "content": content, "scale": scale}


BLOCK = re.compile(r"<x_([\d.]+)><y_([\d.]+)>(.*?)<x_([\d.]+)><y_([\d.]+)><class_([A-Za-z\-_]+)>", re.S)


def blocks(raw, content, scale):
    """[(text, class, x0, y0, x1, y1)] in the original image's pixels."""
    nh, nw = content
    out = []
    for m in BLOCK.finditer(raw):
        x0, y0, txt, x1, y1, cls = float(m[1]), float(m[2]), m[3].strip(), float(m[4]), float(m[5]), m[6]
        out.append((txt, cls, x0 * nw / scale, y0 * nh / scale, x1 * nw / scale, y1 * nh / scale))
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--max-tokens", type=int, default=1500)
    ap.add_argument("--cuda", action="store_true")
    a = ap.parse_args()
    m = NemotronQ4(("CUDAExecutionProvider", "CPUExecutionProvider") if a.cuda else ("CPUExecutionProvider",))
    r = m.run(Image.open(a.image), a.max_tokens)
    print(json.dumps({k: v for k, v in r.items() if k != "raw"}))
    for b in blocks(r["raw"], r["content"], r["scale"]):
        print(b[1], "|", b[0][:80])
