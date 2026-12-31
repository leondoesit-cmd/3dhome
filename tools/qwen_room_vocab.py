"""Build and audit a compact Qwen floor-plan vocabulary from local artifacts."""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

import numpy as np
from tokenizers import Tokenizer

from qwen_room_data import PROMPT
from vocab_scripts import B, COMMON, classify

SCRIPTS = COMMON | {'latin', 'cyrillic', 'arabic', 'hebrew'}
SAMPLES = {
    'en': 'The kitchen is next to the dining room.',
    'he': 'המטבח צמוד לפינת האוכל, ליד הממ״ד.',
    'de': 'Die Küche liegt neben dem Esszimmer, gegenüber dem Bad.',
    'fr': 'La cuisine donne sur le séjour à côté de l’entrée.',
    'es': 'La cocina está junto al salón y al baño.',
    'pt': 'A cozinha está ao lado da sala de jantar e do terraço.',
    'it': 'La cucina è accanto alla sala da pranzo e al balcone.',
    'ru': 'Кухня находится рядом со столовой и ванной комнатой.',
    'ar': 'يقع المطبخ بجانب غرفة الطعام، قرب الشرفة.',
}
EXAMPLES = ['{"rooms":[["k",120,230,450,550],["a",600,70,850,200]]}', '{"rooms":[]}']


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def source_texts(folder, train, prompts):
    from qwen_room_train import compact_target

    for name in ('chat_template.jinja', 'chat_template.json'):
        if (folder / name).is_file():
            yield (folder / name).read_text(encoding='utf-8')
    config = read(folder / 'tokenizer_config.json')
    if isinstance(config.get('chat_template'), str):
        yield config['chat_template']
    yield PROMPT
    for path in prompts:
        yield path.read_text(encoding='utf-8')
    for page in read(train):
        for target in (page, *page.get('variants', [])):
            yield compact_target(target)


def dependency_closure(seed, by_result):
    kept, pending = set(seed), list(seed)
    while pending:
        word = pending.pop()
        for item in by_result.get(word, ()):
            if item not in kept:
                kept.add(item)
                pending.append(item)
    return kept


def remap_tokenizer(source, train, prompts):
    data = read(source / 'tokenizer.json')
    model = data['model']
    vocab = model['vocab']
    declared = read(source / 'tokenizer_config.json').get('added_tokens_decoder', {})
    added_ids = {entry['id'] for entry in data['added_tokens']}
    data['added_tokens'].extend(dict(entry, id=int(i)) for i, entry in declared.items() if int(i) not in added_ids)
    ids_by_word = vocab | {entry['content']: entry['id'] for entry in data['added_tokens']}
    word_by_id = {i: word for word, i in ids_by_word.items()}
    if len(word_by_id) != len(ids_by_word):
        raise ValueError('Tokenizer contains duplicate token IDs')
    original = Tokenizer.from_str(json.dumps(data, ensure_ascii=False))
    merges = [(raw, tuple(raw.split(' ', 1) if isinstance(raw, str) else raw)) for raw in model['merges']]
    parents = defaultdict(set)
    for _, (left, right) in merges:
        if left not in vocab or right not in vocab or left + right not in vocab:
            raise ValueError(f'Unresolved BPE merge {left!r} {right!r}')
        parents[left + right].update((left, right))

    protected = set(B) | {entry['content'] for entry in data['added_tokens']}
    corpus = Counter()
    for line in source_texts(source, train, prompts):
        corpus.update(original.encode(line, add_special_tokens=False).ids)
    protected.update(word_by_id[i] for i in corpus)
    ascii_words, script_words = set(), set()
    for word in vocab:
        classes = classify(word)
        if classes <= SCRIPTS:
            (ascii_words if classes == {'ascii'} else script_words).add(word)
    keep = dependency_closure(protected | ascii_words | script_words, parents)
    rows = sorted(ids_by_word[word] for word in keep)
    remap = {old: new for new, old in enumerate(rows)}
    model['vocab'] = {word: remap[i] for word, i in vocab.items() if i in remap}
    model['merges'] = [raw for raw, (a, b) in merges if a in keep and b in keep and a + b in keep]
    for entry in data['added_tokens']:
        entry['id'] = remap[entry['id']]
    data['post_processor'] = remap_config(data.get('post_processor'), remap, len(rows))
    estimates = {}
    for limit in (32000, 64000):
        ranked = sorted(ascii_words, key=lambda token: (-corpus[ids_by_word[token]], ids_by_word[token]))
        subset = dependency_closure(protected | script_words | set(ranked[:limit]), parents)
        estimates[str(limit)] = {'rows': len(keep) - len(subset), 'q4f16Bytes': 1184 * (len(keep) - len(subset))}
    report = dict(scriptSeeds=len(ascii_words | script_words), asciiSeeds=len(ascii_words), trainingAndPromptTokens=len(corpus),
                  dependenciesAdded=len(keep - (protected | ascii_words | script_words)), rowsKept=len(rows),
                  keptMerges=len(model['merges']), asciiRemovalScenarios=estimates)
    return data, original, rows, remap, report


def remap_config(value, remap, size, key=''):
    if key in {'added_tokens_decoder'}:
        return {str(remap[int(i)]): token for i, token in value.items()}
    if key == 'added_tokens_file':
        return {token: remap[i] for token, i in value.items()}
    if key in {'vocab_size', 'decoder_vocab_size'}:
        return size
    if isinstance(value, dict):
        return {k: remap_config(v, remap, size, k) for k, v in value.items()}
    if key in {'pad', 'sep', 'cls'} and isinstance(value, (list, tuple)) and len(value) == 2:
        return [value[0], remap[value[1]]]
    if key in {'ids', 'suppress_tokens', 'begin_suppress_tokens'} or key.endswith(('_token_id', '_token_ids')):
        if isinstance(value, list):
            return [remap[i] for i in value]
        if isinstance(value, int):
            return remap[value]
    return value


def verify_tokenizer(old, new, remap, train, source, prompts):
    checked = []
    for language, sentence in SAMPLES.items():
        answer = json.dumps({'label': sentence, 'rooms': [['k', 120, 230, 440, 550]]}, ensure_ascii=False)
        for sample in (sentence, answer):
            prior = old.encode(sample, add_special_tokens=False).ids
            after = new.encode(sample, add_special_tokens=False).ids
            assert new.decode(after, skip_special_tokens=False) == old.decode(prior, skip_special_tokens=False) == sample
            assert all(i in remap for i in prior) and after == [remap[i] for i in prior], language
        checked.append(language)
    texts = [*EXAMPLES, *source_texts(source, train, prompts)]
    for sample in texts:
        prior = old.encode(sample, add_special_tokens=False).ids
        after = new.encode(sample, add_special_tokens=False).ids
        assert after == [remap[i] for i in prior], sample[:100]
    return dict(languages=checked, trainingPromptAndAnswerTexts=len(texts))


def tokenizer_files(source, folder, train, prompts):
    data, original, rows, remap, report = remap_tokenizer(source, train, prompts)
    for path in source.iterdir():
        if not path.is_file() or path.name in {'export-report.json', 'tokenizer.json', 'vocab.json', 'merges.txt'}:
            continue
        if path.name == 'added_tokens.json':
            write(folder / path.name, remap_config(read(path), remap, len(rows), 'added_tokens_file'))
        elif path.suffix == '.json':
            write(folder / path.name, remap_config(read(path), remap, len(rows)))
        elif path.suffix == '.jinja':
            shutil.copy2(path, folder / path.name)
    write(folder / 'tokenizer.json', data)
    new = Tokenizer.from_file(str(folder / 'tokenizer.json'))
    report.update(verify_tokenizer(original, new, remap, train, source, prompts))
    return rows, report


def initializer_location(tensor, filename):
    data = {field.key: field.value for field in tensor.external_data}
    if data['location'] != filename:
        raise ValueError(f'Unexpected external weights file for {tensor.name}')
    return int(data['offset']), int(data['length'])


def write_row_slice(original, dest, tensor, indices, old_rows):
    offset, length = initializer_location(tensor, original.name)
    if length % old_rows or tensor.dims[0] != old_rows:
        raise ValueError(f'Tensor is not packed along vocabulary rows: {tensor.name}')
    stride = length // old_rows
    source_rows = np.memmap(original, mode='r', dtype=np.uint8, offset=offset, shape=(old_rows, stride))
    begin = dest.tell()
    expected = hashlib.sha256()
    for start in range(0, len(indices), 4096):
        chunk = source_rows[indices[start:start + 4096]]
        dest.write(chunk)
        expected.update(chunk)
    fields = {field.key: field for field in tensor.external_data}
    fields['offset'].value = str(begin)
    fields['length'].value = str(dest.tell() - begin)
    tensor.dims[0] = len(indices)
    return begin, dest.tell() - begin, expected.hexdigest()


def slice_onnx(source, folder, rows, old_rows):
    import onnx

    folder.mkdir()
    ties = {}
    for path in sorted(source.glob('*.onnx')):
        if path.name.startswith('vision_encoder_'):
            shutil.copy2(path, folder / path.name)
            shutil.copy2(source / (path.name + '_data'), folder / (path.name + '_data'))
            continue
        graph = onnx.load(path, load_external_data=False)
        is_head = path.name.startswith('decoder_model_')
        op, = [n for n in graph.graph.node if n.name == ('/lm_head/MatMul_Quant' if is_head else '/model/embed_tokens/Gather_Quant')]
        attrs = {a.name: a for a in op.attribute}
        assert attrs['bits'].i == 4 and attrs['block_size'].i == 32
        if is_head:
            assert attrs['N'].i == old_rows
            attrs['N'].i = len(rows)
            logits, = [item for item in graph.graph.output if item.name == 'logits']
            logits.type.tensor_type.shape.dim[-1].dim_value = len(rows)
            selected = [op.input[i] for i in (1, 2, 3)]
        else:
            assert attrs['gather_axis'].i == 0 and attrs['quantize_axis'].i == 1
            selected = [op.input[i] for i in (0, 2, 3)]
        tensors = {t.name: t for t in graph.graph.initializer if t.name in selected}
        assert len(tensors) == 3
        if is_head:
            assert attrs['K'].i == tensors[selected[0]].dims[1] * attrs['block_size'].i
        original, output = source / (path.name + '_data'), folder / (path.name + '_data')
        spans = [initializer_location(tensors[name], original.name) for name in selected]
        before = min(offset for offset, _ in spans)
        after = max(offset + length for offset, length in spans)
        assert sum(length for _, length in spans) == after - before and after == original.stat().st_size
        checks = []
        with original.open('rb') as inp, output.open('wb') as dest:
            while dest.tell() < before:
                data = inp.read(min(2**24, before - dest.tell()))
                if not data:
                    raise EOFError(original)
                dest.write(data)
            for name in selected:
                checks.append(write_row_slice(original, dest, tensors[name], rows, old_rows))
        with output.open('rb') as stream:
            for offset, size, expected in checks:
                stream.seek(offset)
                checksum = hashlib.sha256()
                for left in range(size, 0, -2**24):
                    checksum.update(stream.read(min(left, 2**24)))
                assert checksum.hexdigest() == expected
        graph_path = folder / path.name
        graph_path.write_bytes(graph.SerializeToString())
        # ONNX Runtime accepts the stock contrib ops, including SimplifiedLayerNormalization.
        # The generic ONNX checker rejects that operator in the original graph too.
        restored = onnx.load(graph_path, load_external_data=False)
        recorded = {t.name: t for t in restored.graph.initializer if t.name in selected}
        assert all(recorded[name].dims[0] == len(rows) for name in selected)
        ties[path.name] = [x[-1] for x in checks]
    assert len(ties) == 2 and len({tuple(x) for x in ties.values()}) == 1, 'Packed head and embedding differ'
    return ties


def save_fp(base, adapter, metadata, output, rows):
    import torch
    from qwen_plan_train import load_model
    from qwen_room_model import merge_adapter

    torch.set_num_threads(4)
    model = load_model(base, 'float16', device='cpu')
    merge_adapter(model, adapter)
    embedding, head = model.get_input_embeddings(), model.get_output_embeddings()
    assert embedding.weight.data_ptr() == head.weight.data_ptr()
    retained = embedding.weight.detach().index_select(0, torch.as_tensor(rows))
    with torch.no_grad():
        model.resize_token_embeddings(len(rows), mean_resizing=False).weight.copy_(retained)
    assert model.get_input_embeddings().weight.data_ptr() == model.get_output_embeddings().weight.data_ptr()
    model.save_pretrained(output, safe_serialization=True)
    for path in metadata.iterdir():
        if path.is_file() and path.name != 'config.json':
            shutil.copy2(path, output / path.name)
    config_path = output / 'config.json'
    remap = {old: new for new, old in enumerate(rows)}
    config = remap_config(read(config_path), remap, len(rows))
    browser_config = read(metadata / 'config.json')
    for key in ('image_token_id', 'video_token_id', 'vision_start_token_id', 'vision_end_token_id'):
        assert config[key] == browser_config[key], key
    write(output / 'config.json', config)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--train', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--prompts', type=Path, nargs='*', default=[])
    parser.add_argument('--base', type=Path)
    parser.add_argument('--adapter', type=Path)
    parser.add_argument('--fp-out', type=Path)
    parser.add_argument('--tokens-only', action='store_true')
    args = parser.parse_args()
    if args.fp_out and not (args.base and args.adapter):
        parser.error('--fp-out requires --base and --adapter')
    if args.out.exists() or (args.fp_out and args.fp_out.exists()):
        parser.error('Use new output directories')
    with TemporaryDirectory(prefix='qwen-vocab-', dir=args.out.parent) as tmp:
        stage = Path(tmp) / 'model'
        stage.mkdir()
        rows, report = tokenizer_files(args.source, stage, args.train, args.prompts)
        old = read(args.source / 'config.json')['text_config']['vocab_size']
        report.update(rowsBefore=old, rowsDropped=old - len(rows))
        if not args.tokens_only:
            report['q4f16TensorSHA256'] = slice_onnx(args.source / 'onnx', stage / 'onnx', rows, old)
            report['q4f16BytesBefore'] = sum(f.stat().st_size for f in (args.source / 'onnx').iterdir())
            report['q4f16BytesAfter'] = sum(f.stat().st_size for f in (stage / 'onnx').iterdir())
        write(stage / 'retained-token-ids.json', rows)
        write(stage / 'vocab-report.json', report)
        stage.rename(args.out)
    print(json.dumps(report, indent=2), flush=True)
    if args.fp_out:
        with TemporaryDirectory(prefix='qwen-vocab-fp-', dir=args.fp_out.parent) as tmp:
            staged = Path(tmp) / 'model'
            save_fp(args.base, args.adapter, args.out, staged, rows)
            staged.rename(args.fp_out)


if __name__ == '__main__':
    main()
