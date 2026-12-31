"""Compare original and chunked Qwen3.5 packages on local plans with CPU ORT."""

import argparse
import json
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from time import perf_counter

import numpy as np
import onnx
import onnxruntime as ort

from qwen_plan_data import score_rooms
from qwen_plan_ort import PlanORT, TYPES, cache_input, run, specialize_decoder
from qwen_plan_train import eos_ids, load_processor, result_row
from qwen_room_model import image_inputs


DECODER = "decoder_model_merged_q4f16.onnx"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, data):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    temp.replace(path)


def options(threads, profile=None):
    result = ort.SessionOptions()
    result.intra_op_num_threads = threads
    result.log_severity_level = 3
    if profile:
        result.enable_profiling = True
        result.profile_file_prefix = str(profile)
    return result


def session(path, threads, profile=None):
    return ort.InferenceSession(str(path), options(threads, profile), providers=["CPUExecutionProvider"])


def inspect_ports(model, scan_names):
    """Expose both FP32 outputs of each recurrence and the gated layer output."""
    graph = model.graph
    ports = []
    for layer, y, state, gated, cache in scan_names:
        shape = next(p.type.tensor_type.shape for p in graph.output if p.name == cache)
        _, heads, keys, values = [d.dim_value or d.dim_param for d in shape.dim]
        gated_type = next((p.type.tensor_type.elem_type for p in graph.value_info if p.name == gated),
                          onnx.TensorProto.FLOAT16)
        for name, dimensions, dtype in (
            (y, ["batch_size", heads, "sequence_length", values], onnx.TensorProto.FLOAT),
            (state, ["batch_size", heads, keys, values], onnx.TensorProto.FLOAT),
            (gated, ["batch_size", "sequence_length", heads * values], gated_type),
        ):
            graph.output.append(onnx.helper.make_tensor_value_info(name, dtype, dimensions))
        ports.append((layer, {"scanOutput": y, "fp32Recurrent": state,
                              "layerOutput": gated, "recurrentCache": cache,
                              "convCache": cache.replace("recurrent", "conv")}))
    return ports


def original_ports(path):
    model = onnx.load(path, load_external_data=False)
    result = []
    for node in model.graph.node:
        if node.op_type == "If" and node.name.endswith("/gdn/If"):
            branch = next(a.g for a in node.attribute if a.name == "else_branch")
            scan = next(n for n in branch.node if n.op_type == "Scan")
            layer = int(node.name.split("layers.", 1)[1].split("/", 1)[0])
            result.append((layer, scan.output[1], scan.output[0], node.output[0],
                           f"present_recurrent.{layer}"))
    return result


def specialize(source, destination, decode=False, inspect=None):
    # Scratch graphs keep the source's relative external-data paths. Hard
    # links make the sidecars available without copying large weight files.
    for weights in source.parent.glob(DECODER + "_data*"):
        linked = destination.parent / weights.name
        if not linked.exists():
            os.link(weights, linked)
    specialize_decoder(source, destination, decode)
    if inspect is None:
        return None
    model = onnx.load(destination, load_external_data=False)
    ports = inspect_ports(model, inspect)
    onnx.save(model, destination)
    return ports


def prompt_feed(model, processor, page):
    inputs, size = image_inputs(processor, dict(page, readNames=True))
    ids, embeds, positions, next_position = model.prepare(inputs)
    feeds = dict(inputs_embeds=embeds, position_ids=positions, attention_mask=inputs.attention_mask.numpy())
    for port in model.prefill.get_inputs():
        if port.name.startswith("past_"):
            shape = [d if isinstance(d, int) else int(i == 0) for i, d in enumerate(port.shape)]
            feeds[port.name] = np.zeros(shape, dtype=TYPES[port.type])
    return feeds, next_position, inputs, size


def generate(model, outputs, next_position, mask, eos, cap):
    tokens = [int(outputs["logits"][0, -1].argmax())]
    for step in range(cap - 1):
        if tokens[-1] in eos:
            break
        embeds, = run(model.embed, {"input_ids": [[tokens[-1]]]}).values()
        feeds = {cache_input(name): value for name, value in outputs.items() if cache_input(name)}
        mask = np.pad(mask, ((0, 0), (0, 1)), constant_values=1)
        feeds.update(inputs_embeds=embeds, attention_mask=mask,
                     position_ids=np.full((3, 1, 1), next_position + step, dtype=np.int64))
        outputs = run(model.decoder, feeds)
        tokens.append(int(outputs["logits"][0, -1].argmax()))
    return tokens


def timed_run(active, feeds):
    start = perf_counter()
    output = run(active, feeds)
    return output, perf_counter() - start


def errors(reference, candidate):
    a, b = reference.astype(np.float32), candidate.astype(np.float32)
    if not (np.isfinite(a).all() and np.isfinite(b).all()):
        raise ValueError("Nonfinite value in numerical comparison")
    difference = np.abs(a - b)
    absolute = float(difference.max())
    peak = float(np.abs(a).max())
    return dict(maxAbs=absolute, maxRel=float((difference / np.maximum(np.abs(a), 1e-6)).max()),
                relLinf=absolute / max(peak, 1e-6), rms=float(np.sqrt(np.mean(difference ** 2))),
                peak=peak, exactlyEqual=np.array_equal(reference, candidate))


def profile_summary(trace):
    events = json.loads(Path(trace).read_text(encoding="utf-8"))
    perf = {op: [e for e in events if e.get("args", {}).get("op_name") == op
                 and e["name"].endswith("_kernel_time")] for op in ("Scan", "Loop", "If")}
    model_run = next(e["dur"] for e in reversed(events) if e["name"] == "model_run")
    return dict(modelRunUs=model_run, ops={
        op: dict(count=len(kernels), us=sum(k["dur"] for k in kernels),
                 share=sum(k["dur"] for k in kernels) / model_run,
                 providers=sorted({k["args"]["provider"] for k in kernels}))
        for op, kernels in perf.items() if kernels
    })


def diagnostic(args, model, pair, manifests, scratch, prepare):
    baseline, chunked = (package / "onnx" / DECODER for package in pair)
    original = original_ports(baseline)
    for package, name in zip(pair, ("original", "chunk"), strict=True):
        target_dir = scratch / name
        target_dir.mkdir(exist_ok=True)
        ports = specialize(package / "onnx" / DECODER, target_dir / "instrumented.onnx", inspect=original)
    instrumented = [session(scratch / name / "instrumented.onnx", args.threads)
                    for name in ("original", "chunk")]
    merged = [session(path, args.threads) for path in (baseline, chunked)]
    model.prefill = merged[0]
    data = []
    for page in manifests:
        feeds, *_ = prepare(page)
        # Compare the normal entry point, then expose internal FP32 tensors through
        # a branch-specialized graph that also slices off unused prompt logits.
        wall = [timed_run(active, feeds)[1] for active in merged]
        left, left_seconds = timed_run(instrumented[0], feeds)
        right, right_seconds = timed_run(instrumented[1], feeds)
        row = dict(id=page["id"], tokens=feeds["inputs_embeds"].shape[1], mergedSeconds=wall,
                   instrumentedSeconds=[left_seconds, right_seconds],
                   logits=errors(left["logits"], right["logits"]),
                   layers={layer: {key: errors(left[name], right[name]) for key, name in outputs.items()}
                           for layer, outputs in ports})
        data.append(row)
        write(args.out / "layer-parity.json", data)
        print(f"{page['id']}: {row['tokens']} tokens, merged {wall}, "
              f"instrumented {row['instrumentedSeconds']}", flush=True)
    if args.profile:
        feeds, *_ = prepare(manifests[0])
        model.prefill = None
        del merged, instrumented, left, right
        for label, path in zip(("original", "chunk"), (baseline, chunked), strict=True):
            active = session(path, args.threads, args.out / f"{label}-ort")
            _, elapsed = timed_run(active, feeds)
            trace = active.end_profiling()
            result = dict(profile_summary(trace), ort=ort.__version__, threads=args.threads,
                          wallSeconds=elapsed, id=manifests[0]["id"], tokens=feeds["inputs_embeds"].shape[1])
            Path(trace).unlink()
            write(args.out / f"{label}-profile.json", result)
            print(label, result, flush=True)


def evaluation(args, model, prefill, split, pages, processor, eos, prepare):
    folder = args.out / split
    folder.mkdir(exist_ok=True)
    write(folder / "pages.json", pages)
    journal = folder / "token-parity.json"
    rows = read(journal) if journal.exists() else []
    if [row["id"] for row in rows] != [p["id"] for p in pages[:len(rows)]]:
        raise ValueError(f"Existing journal IDs differ from {split}")
    # Re-parse the raw answers when resuming so saved room rows always use
    # the same named schema as the prompt.
    for row, page in zip(rows, pages):
        for entry in row["entries"]:
            try:
                entry["rooms"] = score_rooms(entry["answer"], page, (page["width"], page["height"]), False)
                entry["error"] = None
            except (ValueError, KeyError, TypeError) as error:
                entry["rooms"], entry["error"] = None, str(error)
    if rows:
        write(journal, rows)
    decoding = dict(max_new_tokens=args.max_tokens, do_sample=False)
    for page in pages[len(rows):]:
        feeds, next_position, inputs, size = prepare(page)
        results = []
        elapsed = []
        for active in prefill:
            output, wall = timed_run(active, feeds)
            start = perf_counter()
            suffix = generate(model, output, next_position, feeds["attention_mask"], eos, args.max_tokens)
            decode = perf_counter() - start
            elapsed.append(wall)
            results.append(result_row(processor, page, inputs, size, suffix, wall + decode,
                                      decoding, False, model.config["image_token_id"]))
        a, b = (r["tokenIds"] for r in results)
        shared = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
        rows.append(dict(id=page["id"], identical=a == b, sharedPrefixTokens=shared,
                         prefillSeconds=elapsed, entries=results))
        write(journal, rows)
        print(f"{split} {len(rows)}/{len(pages)} {page['id']}: "
              f"{'identical' if a == b else f'differs after {shared} tokens'}, "
              f"prefill {elapsed[0]:.3f} / {elapsed[1]:.3f} s, "
              f"decode {results[0]['secs']-elapsed[0]:.3f} / {results[1]['secs']-elapsed[1]:.3f} s",
              flush=True)
    for i, label in enumerate(("original", "chunk")):
        write(folder / f"results-{label}.json", [row["entries"][i] for row in rows])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("chunk", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--pages", nargs="+", type=Path, required=True)
    parser.add_argument("--id", action="append", help="Filter manifest(s) to these page IDs")
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--max-tokens", type=int, default=3072)
    parser.add_argument("--layers", action="store_true")
    parser.add_argument("--profile", action="store_true", help="Profile the first page in --layers mode")
    args = parser.parse_args()
    if args.threads < 1 or args.max_tokens < 1 or (args.profile and not args.layers):
        parser.error("Use positive threads and token counts, and --profile only with --layers")
    args.out.mkdir(parents=True, exist_ok=True)
    manifests = {path.parent.name: [dict(p, readNames=True) for p in read(path) if not args.id or p["id"] in args.id]
                 for path in args.pages}
    if len(manifests) != len(args.pages) or not any(manifests.values()):
        parser.error("Use pages files from distinct split directories and select at least one page")
    processor = load_processor(args.original)
    eos = set(eos_ids(processor, read(args.original / "generation_config.json")))

    with TemporaryDirectory(prefix="gdn-check-", dir=args.out) as temp:
        scratch = Path(temp)
        # Share the vision, embeddings and byte-identical one-token branch so the
        # comparison isolates prefill and doesn't allocate a second set of weights.
        model = PlanORT.__new__(PlanORT)
        model.config = read(args.original / "config.json")
        model.embed = session(args.original / "onnx" / "embed_tokens_q4f16.onnx", args.threads)
        model.vision = session(args.original / "onnx" / "vision_encoder_q4f16.onnx", args.threads)
        def prepare(page):
            return prompt_feed(model, processor, page)

        if args.layers:
            diagnostic(args, model, (args.original, args.chunk),
                       [p for group in manifests.values() for p in group], scratch, prepare)
        else:
            prefill = []
            for package, name in zip((args.original, args.chunk), ("original", "chunk"), strict=True):
                directory = scratch / name
                directory.mkdir()
                target = directory / "prefill.onnx"
                specialize(package / "onnx" / DECODER, target)
                prefill.append(session(target, args.threads))
            model.prefill = prefill[0]
            decode_path = scratch / "original" / "decode.onnx"
            specialize(args.original / "onnx" / DECODER, decode_path, decode=True)
            decode_options = options(args.threads)
            decode_options.add_free_dimension_override_by_name("sequence_length", 1)
            model.decoder = ort.InferenceSession(str(decode_path), decode_options,
                                                 providers=["CPUExecutionProvider"])
            for split, group in manifests.items():
                evaluation(args, model, prefill, split, group, processor, eos, prepare)


if __name__ == "__main__":
    main()
