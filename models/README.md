# Optional plan recognition models

Install these assets separately to enable enhanced recognition from a local ModelForge installation. The standard checkout runs without them.

| Feature | Files expected by the browser |
| --- | --- |
| Hebrew text in scanned plans | `hebocr/charset.txt`, `hebocr/word_det.onnx`, `hebocr/word_rec.onnx`. The optional `hebocr/server_rec.onnx` is preferred when available. |
| Mirage dimension numbers in scanned plans | `mirage/cactus.js`, `mirage/cactus.wasm`, `mirage/mirage.cact` |
| Assistant commands without a server or key | `assistant/model.json`, `assistant/words.json`, and the model file that `model.json` names |
| Window detection in vector PDF plans | `label_v4/config.json`, `label_v4/model_fp16.onnx`, `gaps_v2/config.json`, `gaps_v2/model.onnx` |

Scan import uses the bundled Tesseract OCR when the Hebrew models are unavailable and continues without Mirage when its assets are missing. Vector PDF import keeps the windows inferred from drawing geometry and displays a warning when the window models are unavailable.

The relay serves this directory at `/models/`. Keep private files outside the served directory. Git tracks this directory layout only.

To use the models in another checkout, run there:

    node tools/link_models.mjs <main checkout>/models

A folder link (junction) does not work: the server refuses files that really lie outside the checkout.
