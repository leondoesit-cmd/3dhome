"""Convert a Qwen3.5 ONNX package to 64-token WY/UT GDN prefill.

Requires numpy and onnx. The package's decode branches, external weights and
other models are copied byte for byte. See docs/plan-reading-models.md.
"""

import argparse
import json
from pathlib import Path
import shutil

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


CHUNK = 64
FLOAT = TensorProto.FLOAT
INT64 = TensorProto.INT64


def attrs(node):
    return {a.name: helper.get_attribute_value(a) for a in node.attribute}


def scan_contract(scan):
    """Select the exporter recurrence and reject unrelated Scan variants."""
    options = attrs(scan)
    body = options.get("body")
    if (scan.domain or len(scan.input) != 6 or len(scan.output) != 2 or
            options.get("num_scan_inputs") != 5 or
            options.get("scan_input_axes") != [2] * 5 or
            options.get("scan_output_axes") != [2] or
            any(any(options.get(key, [])) for key in ("scan_input_directions",
                                                      "scan_output_directions")) or
            body is None):
        raise ValueError(f"Unsupported GDN Scan layout: {scan.name}")

    # The exporter supplies scaled Q, normalized K and log decay to this body.
    expected = [
        ("Exp", "g"), ("Unsqueeze", 0, -1), ("Unsqueeze", 1, -1),
        ("Mul", "state", 2), ("Unsqueeze", "k", -1), ("Mul", 3, 4),
        ("ReduceSum", 5, -2), ("Sub", "v", 6), ("Unsqueeze", "beta", -1),
        ("Mul", 7, 8), ("Unsqueeze", 9, -2), ("Mul", 4, 10),
        ("Add", 3, 11), ("Unsqueeze", "q", -1), ("Mul", 12, 13),
        ("ReduceSum", 14, -2),
    ]
    roles = dict(zip((p.name for p in body.input), ("state", "q", "k", "v", "beta", "g"),
                     strict=True))
    for initializer in body.initializer:
        axis = numpy_helper.to_array(initializer)
        if axis.shape == (1,) and axis.dtype == np.int64:
            roles[initializer.name] = int(axis[0])
    actual = []
    for i, node in enumerate(body.node):
        actual.append((node.op_type, *(roles.get(name) for name in node.input)))
        if node.domain or attrs(node) != ({"keepdims": 0} if node.op_type == "ReduceSum" else {}):
            raise ValueError(f"Unsupported GDN Scan arithmetic: {node.name}")
        roles[node.output[0]] = i
    if (actual != expected or [roles.get(p.name) for p in body.output] != [12, 15] or
            any(p.type.tensor_type.elem_type != FLOAT for p in (*body.input, *body.output))):
        raise ValueError(f"Unsupported GDN Scan arithmetic or precision: {scan.name}")


class Builder:
    def __init__(self, prefix):
        self.prefix = prefix
        self.nodes = []
        self.constants = {}

    def node(self, op, *inputs, label=None, outputs=None, **attributes):
        name = f"{self.prefix}/{label or op}_{len(self.nodes)}"
        result = [name] if outputs is None else list(outputs)
        self.nodes.append(helper.make_node(op, inputs, result, name=name, **attributes))
        return result[0]

    def constant(self, value, dtype=np.int64):
        array = np.asarray(value, dtype=dtype)
        key = (array.dtype, array.shape, array.tobytes())
        if key not in self.constants:
            self.constants[key] = self.node("Constant", value=numpy_helper.from_array(array))
        return self.constants[key]

    def unsqueeze(self, value, axis):
        return self.node("Unsqueeze", value, self.constant([axis]))

    def transpose(self, value, perm):
        return self.node("Transpose", value, perm=perm)

    def gather(self, value, indices, axis):
        return self.node("Gather", value, self.constant(indices), axis=axis)


def chunk_inputs(graph, q, k, v, beta, gate):
    """Right-pad with identity updates and use [chunks, batch, heads, 64, D]."""
    seq = graph.node("Shape", gate, start=2, end=3)
    length = graph.node("Squeeze", seq, graph.constant([0]))
    # Only scalar/shape arithmetic needs integer kernels. No Range or dynamic
    # triangular mask is needed for the data on the GPU.
    count = graph.node("Div", graph.node("Add", seq, graph.constant([CHUNK - 1])),
                       graph.constant([CHUNK]))
    padding = graph.node("Sub", graph.node("Mul", count, graph.constant([CHUNK])), seq)
    pads = graph.node("Concat", graph.constant([0]), padding, axis=0)
    result = []
    for value in (q, k, v, graph.unsqueeze(beta, -1), graph.unsqueeze(gate, -1)):
        padded = graph.node("Pad", value, pads, graph.constant(0, np.float32),
                            graph.constant([2]))
        shape = graph.node("Concat", graph.constant([0, 0, -1, CHUNK]),
                           graph.node("Shape", padded, start=3, end=4), axis=0)
        grouped = graph.node("Reshape", padded, shape)
        result.append(graph.transpose(grouped, [2, 0, 1, 3, 4]))
    return result, count, length


def inverse_unit_lower(graph, neg_lower):
    """Compute (I - N)^-1 using six levels of unit-lower block inversion.

    For each pair of diagonal blocks A and D of I - N, the only new
    off-diagonal inverse block is D^-1 @ N21 @ A^-1. Gather the N21
    blocks directly, so the smallest levels don't multiply full 64x64 tiles.
    """
    rows = np.arange(CHUNK).reshape(-1, 2, 1)
    columns = np.arange(CHUNK).reshape(-1, 1, 2)
    flat = graph.node("Reshape", neg_lower, graph.constant([0, 0, 0, CHUNK * CHUNK]))
    inverse = graph.node("Add", graph.gather(flat, rows * CHUNK + columns, -1),
                         graph.constant(np.eye(2), np.float32))
    for width in (2, 4, 8, 16, 32):
        start = np.arange(0, CHUNK, 2 * width)
        offsets = np.arange(width)
        row = start[:, None, None] + width + offsets[None, :, None]
        col = start[:, None, None] + offsets[None, None, :]
        lower = graph.gather(flat, row * CHUNK + col, -1)
        a = graph.gather(inverse, np.arange(0, len(start) * 2, 2), -3)
        d = graph.gather(inverse, np.arange(1, len(start) * 2, 2), -3)
        lower = graph.node("MatMul", graph.node("MatMul", d, lower), a)
        top = graph.node("Concat", a, graph.node("Mul", a, graph.constant(0, np.float32)),
                         axis=-1)
        bottom = graph.node("Concat", lower, d, axis=-1)
        inverse = graph.node("Concat", top, bottom, axis=-2)
    return graph.node("Squeeze", inverse, graph.constant([-3]))


def chunk_terms(graph, q, k, v, beta, gate):
    """Prepare U = (I - N)^-1 (beta V) and W = (I - N)^-1 (beta K exp(G)).

    N holds the strictly causal, negated Gram scores after decay. G is the
    log-decay prefix within this chunk. The recurrent loop only needs U - W S
    and the already-decayed query and key terms to apply the incoming state S.
    """
    prefix = graph.node("CumSum", gate, graph.constant(3, np.int32))
    end = graph.gather(prefix, [CHUNK - 1], 3)
    decay = graph.node("Exp", prefix)
    delta = graph.node("Sub", prefix, graph.transpose(prefix, [0, 1, 2, 4, 3]))
    causal = graph.constant(np.tri(CHUNK, dtype=bool), np.bool_)
    decay_mask = graph.node("Exp", graph.node("Where", causal, delta,
                            graph.constant(-np.inf, np.float32)))
    strict = graph.constant(np.tri(CHUNK, k=-1, dtype=bool), np.bool_)
    k_transposed = graph.transpose(k, [0, 1, 2, 4, 3])
    weighted_k = graph.node("Mul", k, beta)
    weighted_v = graph.node("Mul", v, beta)
    gram = graph.node("MatMul", weighted_k, k_transposed)
    negative = graph.node("Neg", graph.node("Mul", gram, decay_mask))
    neg_lower = graph.node("Where", strict, negative, graph.constant(0, np.float32))
    inverse = inverse_unit_lower(graph, neg_lower)
    u = graph.node("MatMul", inverse, weighted_v, label="u")
    w = graph.node("MatMul", inverse, graph.node("Mul", weighted_k, decay), label="w")
    score = graph.node("Mul", graph.node("MatMul", q, k_transposed), decay_mask)
    q_start = graph.node("Mul", q, decay)
    k_end = graph.node("Mul", k, graph.node("Exp", graph.node("Sub", end, prefix)))
    return u, w, score, q_start, graph.transpose(k_end, [0, 1, 2, 4, 3]), graph.node("Exp", end)


def chunk_loop(prefix, terms, state_shape):
    graph = Builder(f"{prefix}/body")
    index, condition, state = (f"{graph.prefix}/{name}" for name in ("i", "cond", "state"))
    u, w, score, q_start, k_end, decay = [
        graph.node("Gather", term, index, axis=0) for term in terms
    ]
    innovation = graph.node("Sub", u, graph.node("MatMul", w, state))
    output = graph.node("Add", graph.node("MatMul", q_start, state),
                        graph.node("MatMul", score, innovation))
    final = graph.node("Add", graph.node("Mul", state, decay),
                       graph.node("MatMul", k_end, innovation))
    cond_out = graph.node("Identity", condition)
    value = helper.make_tensor_value_info
    output_shape = [state_shape[0], state_shape[1], CHUNK, state_shape[3]]
    return helper.make_graph(graph.nodes, graph.prefix,
                             [value(index, INT64, []), value(condition, TensorProto.BOOL, []),
                              value(state, FLOAT, state_shape)],
                             [value(cond_out, TensorProto.BOOL, []), value(final, FLOAT, state_shape),
                              value(output, FLOAT, output_shape)])


def replacement(scan, state_shape):
    graph = Builder(scan.name.rsplit("/", 1)[0] + "/chunk64")
    state, q, k, v, beta, gate = scan.input
    tiled, count, length = chunk_inputs(graph, q, k, v, beta, gate)
    terms = chunk_terms(graph, *tiled)
    iterations = graph.node("Squeeze", count, graph.constant([0]))
    chunk_output = f"{graph.prefix}/chunk_output"
    graph.node("Loop", iterations, graph.constant(True, np.bool_), state,
               outputs=[scan.output[0], chunk_output], body=chunk_loop(graph.prefix, terms, state_shape))
    ordered = graph.transpose(chunk_output, [1, 2, 0, 3, 4])
    shape = graph.node("Concat", graph.constant([0, 0, -1]),
                       graph.node("Shape", ordered, start=4, end=5), axis=0)
    flattened = graph.node("Reshape", ordered, shape)
    graph.node("Slice", flattened, graph.constant([0]), graph.unsqueeze(length, 0),
               graph.constant([2]), outputs=[scan.output[1]])
    return graph.nodes


def check_replacement(scan, state_shape, nodes, opset):
    """Check the new standard-ONNX subgraph in isolation from ORT contrib ops."""
    batch, heads, keys, values = state_shape
    query = [batch, heads, "sequence_length", keys]
    value = [batch, heads, "sequence_length", values]
    gates = [batch, heads, "sequence_length"]
    port = helper.make_tensor_value_info
    inputs = [port(name, FLOAT, shape) for name, shape in zip(
        scan.input, [state_shape, query, query, value, gates, gates], strict=True)]
    outputs = [port(scan.output[0], FLOAT, state_shape), port(scan.output[1], FLOAT, value)]
    graph = helper.make_graph(nodes, "gdn_chunk_check", inputs, outputs)
    onnx.checker.check_model(helper.make_model(graph, opset_imports=[helper.make_opsetid("", opset)]))


def rewrite(model):
    """Replace the Scan in each merged GDN prefill branch in-place."""
    ports = {p.name: p.type.tensor_type for p in model.graph.input}
    opset = next(op.version for op in model.opset_import if op.domain == "")
    names = []
    for node in model.graph.node:
        if node.op_type != "If" or not node.name.endswith("/gdn/If"):
            continue
        branch = next(a.g for a in node.attribute if a.name == "else_branch")
        scans = [n for n in branch.node if n.op_type == "Scan"]
        if len(scans) != 1:
            raise ValueError(f"Expected one prefill Scan in {node.name}, got {len(scans)}")
        scan = scans[0]
        scan_contract(scan)
        state = next(n for n in branch.node if scan.input[0] in n.output)
        if state.op_type != "Cast" or attrs(state).get("to") != FLOAT:
            raise ValueError(f"Expected FP32 state accumulation at {scan.name}")
        shape = [dim.dim_value or dim.dim_param or None
                 for dim in ports[state.input[0]].shape.dim]
        if len(shape) != 4:
            raise ValueError(f"Expected a rank-four state at {scan.name}")
        chunked = replacement(scan, shape)
        check_replacement(scan, shape, chunked, opset)
        nodes = []
        for old in branch.node:
            nodes.extend(chunked if old.op_type == "Scan" else [old])
        del branch.node[:]
        branch.node.extend(nodes)
        names.append(node.name)
    if not names:
        raise ValueError("No merged Qwen3.5 GDN branches found")
    return names


def convert(source, destination):
    source = source.resolve(strict=True)
    destination = destination.resolve()
    if source == destination or source in destination.parents:
        raise ValueError("The output must be outside the source package")
    decoders = sorted((source / "onnx").glob("decoder_model_merged*.onnx"))
    if not decoders:
        raise ValueError(f"No merged decoder under {source / 'onnx'}")
    rewritten = {}
    for decoder in decoders:
        model = onnx.load(decoder, load_external_data=False)
        rewritten[decoder.name] = rewrite(model), model

    # Reserve the directory exclusively. Write each decoder last, after all
    # external data and processor files are present.
    destination.mkdir()
    try:
        def ignore_decoders(directory, names):
            if Path(directory) == source / "onnx":
                return set(names) & rewritten.keys()
            return []

        shutil.copytree(source, destination, ignore=ignore_decoders, dirs_exist_ok=True)
        for name, (layers, model) in rewritten.items():
            target = destination / "onnx" / name
            temporary = target.with_suffix(".tmp")
            onnx.save_model(model, temporary)
            temporary.rename(target)
            print(f"{target}: replaced {len(layers)} token Scans with chunk Loops", flush=True)
        manifest = {name: layers for name, (layers, _) in rewritten.items()}
        return {"sourcePackage": source.name, "chunkSize": CHUNK, "decoders": manifest}
    except BaseException:
        shutil.rmtree(destination)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    parser.add_argument("--out", type=Path, help="New package directory. Default: PACKAGE-chunk.")
    args = parser.parse_args()
    package = args.package.resolve(strict=True)
    destination = args.out or package.with_name(package.name + "-chunk")
    print(json.dumps(convert(package, destination), indent=2))


if __name__ == "__main__":
    main()
