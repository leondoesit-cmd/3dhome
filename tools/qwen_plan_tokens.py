"""Measure target size with the installed Qwen3.5-9B vocabulary, without inference."""

import ast
import json
import statistics
import subprocess

from qwen_plan_data import PREVIOUS, ROOT, WORK, compact_target, label_code, read, write

runtime = ROOT / ".local/blueprint-vision"
command = [runtime/"runtime/llama-tokenize.exe", "-m", runtime/"Qwen3.5-9B-Q4_K_M.gguf", "--no-bos", "--ids", "--stdin"]
separator = "<|im_end|>"


def tokenize(text):
    result = subprocess.run(command,input=text.encode("utf-8"),capture_output=True,check=True)
    return ast.literal_eval(result.stdout.decode("utf-8"))


pages = read(PREVIOUS/"train.json")
variants = []
for page in pages:
    labels = page["labels"]
    full = {"rooms":[dict(name=l["text"],type=l["type"],dims="",box=l["box"]) for l in labels]}
    with_codes = [dict(l,kind=label_code(l["type"],l["text"])) for l in labels]
    pixels = {"rooms":[[l["kind"],*l["box"]] for l in with_codes]}
    variants += [json.dumps(full,ensure_ascii=False,separators=(",",":")),json.dumps(pixels,separators=(",",":")),
                 compact_target(dict(page,labels=with_codes))]
end_token, = tokenize(separator)
counts = [0]
for token in tokenize(separator.join(variants)):
    if token==end_token:
        counts.append(0)
    else:
        counts[-1] += 1
if len(counts)!=len(variants):
    raise ValueError("Vocabulary alignment failed")
metrics = {"reference":"Existing local Qwen3.5-9B GGUF tokenizer, no inference","pages":len(pages)}
for i,name in enumerate(("full_json_pixels","compact_pixels","compact_grid")):
    count = counts[i::3]
    metrics[name] = dict(mean=statistics.mean(count),median=statistics.median(count),minimum=min(count),maximum=max(count))
write(WORK/"target-token-counts.json",metrics)
print(json.dumps(metrics,indent=2))
