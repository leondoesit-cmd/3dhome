"""Train the in-browser plan symbol detector and export it for ONNX Runtime Web.

    python tools/ml_train.py --data bench/datasets/plans_v1/data.yaml --name doors_v1 [--epochs 60] [--model yolo26n.pt]

Fine-tunes a small Ultralytics YOLO on the tiles tools/ml_render.py wrote,
on the local GPU, then exports ONNX (fp32 and fp16, fixed 640 input,
NMS-free end-to-end output [1, N, 6] = x0 y0 x1 y1 score class in input
pixels) to models/<name>/ with a config.json naming the classes. Runs in the
ML venv (C:/Users/liron/ml/venv): torch (CUDA), ultralytics.
"""
import argparse, json, os, shutil

from ultralytics import YOLO


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench/datasets/plans_v1/data.yaml")
    ap.add_argument("--name", default="doors_v1")
    ap.add_argument("--model", default="yolo26n.pt")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--runs", default="bench/out/ml_runs")
    a = ap.parse_args()
    model = YOLO(a.model)
    # plans are black-on-white line drawings: no colour jitter, no mosaic
    # of photos; flips and 90° turns are real (plans come in any orientation)
    model.train(data=a.data, epochs=a.epochs, batch=a.batch, imgsz=a.imgsz, device=0, project=os.path.abspath(a.runs), name=a.name,
                exist_ok=True, hsv_h=0, hsv_s=0, hsv_v=0.2, fliplr=0.5, flipud=0.5, degrees=0, mosaic=0.5, close_mosaic=10,
                workers=4, patience=20, plots=True, verbose=False)
    best = os.path.join(os.path.abspath(a.runs), a.name, "weights", "best.pt")
    metrics = YOLO(best).val(data=a.data, imgsz=a.imgsz, device=0, verbose=False)
    out = os.path.join("models", a.name)
    os.makedirs(out, exist_ok=True)
    for half, file in ((False, "model.onnx"), (True, "model_fp16.onnx")):
        path = YOLO(best).export(format="onnx", imgsz=a.imgsz, half=half, dynamic=False, simplify=True, opset=17, device=0 if half else "cpu")
        shutil.copy(path, os.path.join(out, file))
    names = YOLO(best).names
    json.dump({"format": "yolo-e2e", "input": a.imgsz, "id2label": {str(k): v for k, v in names.items()},
               "map50": round(float(metrics.box.map50), 4), "map50_95": round(float(metrics.box.map), 4)}, open(os.path.join(out, "config.json"), "w"), indent=1)
    print("map50", metrics.box.map50, "map50-95", metrics.box.map, "->", out)


if __name__ == "__main__":
    main()
