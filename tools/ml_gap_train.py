"""Train the wall-gap window classifier and export it for ONNX Runtime Web.

    python tools/ml_gap_train.py --data bench/datasets/gaps_v1 --name gaps_v1 [--epochs 60]

Fine-tunes Ultralytics YOLO26n-cls on the crops of tools/ml_gap_crops.py
(grey 128 px squares, wall left to right), exports ONNX fp32 to
models/<name>/model.onnx with config.json (classes, input size, crop
geometry). Runs in the ML venv (C:/Users/liron/ml/venv).
"""
import argparse, json, os, shutil, sys

from ultralytics import YOLO

sys.path.insert(0, os.path.dirname(__file__))
from ml_gap_crops import PX_PER_CM, ALONG_CM, ACROSS_CM, SIZE


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench/datasets/gaps_v1")
    ap.add_argument("--name", default="gaps_v1")
    ap.add_argument("--model", default="yolo26n-cls.pt")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--runs", default="bench/out/ml_runs")
    a = ap.parse_args()
    model = YOLO(a.model)
    # a gap reads the same mirrored either way; no colour, no crops that
    # could cut the gap off
    model.train(data=os.path.abspath(a.data), epochs=a.epochs, imgsz=SIZE, batch=64, device=0, project=os.path.abspath(a.runs),
                name=a.name, exist_ok=True, fliplr=0.5, flipud=0.5, hsv_h=0, hsv_s=0, hsv_v=0.2, degrees=0, scale=0.1,
                translate=0.05, erasing=0, auto_augment=None, workers=0, patience=20, plots=False, verbose=False)
    best = os.path.join(os.path.abspath(a.runs), a.name, "weights", "best.pt")
    out = os.path.join("models", a.name)
    os.makedirs(out, exist_ok=True)
    shutil.copy(YOLO(best).export(format="onnx", imgsz=SIZE, dynamic=False, simplify=True, opset=17, device="cpu"), os.path.join(out, "model.onnx"))
    names = YOLO(best).names
    json.dump({"format": "yolo-cls", "input": SIZE, "gray": True, "id2label": {str(k): v for k, v in names.items()},
               "crop": {"pxPerCm": PX_PER_CM, "alongCm": ALONG_CM, "acrossCm": ACROSS_CM}}, open(os.path.join(out, "config.json"), "w"), indent=1)
    print("->", out)


if __name__ == "__main__":
    main()
