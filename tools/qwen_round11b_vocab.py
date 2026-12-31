"""Export the European, Hebrew and Arabic vocabulary and verify generated IDs."""

from collections import Counter, defaultdict
from functools import lru_cache
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

import regex
from tokenizers import Tokenizer

from qwen_plan_data import ROOT, read, write
from qwen_room_data import NAMED_PROMPT
from qwen_room_vocab import dependency_closure, remap_config, slice_onnx, source_texts
from vocab_scripts import B


SCRIPT = regex.compile(r'(?:[\p{Latin}\p{Cyrillic}\p{Greek}\p{Hebrew}\p{Arabic}]|'
                       r'[\p{Common}\p{Inherited}&&[\p{M}\p{N}\p{P}\p{S}\p{Z}\p{Cf}]])', regex.V1)
LEGACY = ROOT / 'models/qwen-plan-q4f16-r9-9lang'
SAMPLES = (
    'Woonkamer – slaapkamer, berging.', 'Kök och badrum, förråd.', 'Køkken, værelse.', 'Kjøkken og stue.',
    'Keittiö, kylpyhuone.', 'Eldhús og baðherbergi.', 'Pokój dzienny, łazienka.', 'Obývací pokoj, kuchyň.',
    'Mutfak, çamaşır odası.', 'Bucătărie, dormitor.', 'Κουζίνα, υπνοδωμάτιο.', 'Кухня, вітальня.',
    'מטבח, חדר שינה וממ״ד.', 'المطبخ، غرفة النوم.', 'Dégagement, séjour, 12½ m²',
)


@lru_cache(maxsize=None)
def supported(char):
    return char.isascii() or 0xDC80 <= ord(char) <= 0xDCFF or SCRIPT.fullmatch(char) is not None


def script_piece(word):
    return all(map(supported, bytes(B[c] for c in word).decode('utf-8', 'surrogateescape')))


def inventory(source, legacy):
    data = read(source / 'tokenizer.json')
    model = data['model']
    vocab = model['vocab']
    declared = read(source / 'tokenizer_config.json').get('added_tokens_decoder', {})
    added = {item['id'] for item in data['added_tokens']}
    data['added_tokens'].extend(dict(entry, id=int(i)) for i, entry in declared.items() if int(i) not in added)
    by_word = {**vocab, **{t['content']: t['id'] for t in data['added_tokens']}}
    by_id = {i: word for word, i in by_word.items()}
    if len(by_word) != len(by_id):
        raise ValueError('Duplicate source tokenizer IDs')
    original = Tokenizer.from_str(json.dumps(data, ensure_ascii=False))
    merges = [(raw, tuple(raw.split(' ', 1) if isinstance(raw, str) else raw)) for raw in model['merges']]
    parents = defaultdict(set)
    for _, (left, right) in merges:
        parents[left + right].update((left, right))
    special = {t['content'] for t in data['added_tokens']}
    if legacy:
        reference = Tokenizer.from_file(str(LEGACY.parent / 'qwen-plan-q4f16-r9/tokenizer.json'))
        rows = read(LEGACY / 'retained-token-ids.json')
        if any(by_id.get(i) != reference.id_to_token(i) for i in rows):
            raise ValueError('Legacy nine-language row IDs differ from the model vocabulary')
        keep = {by_id[i] for i in rows}
    else:
        seeds = set(B) | special | {word for word in vocab if script_piece(word)}
        keep = dependency_closure(seeds, parents)
        if any(word not in special and not script_piece(word) for word in keep):
            raise ValueError('An exported BPE dependency contains an excluded script')
    rows = sorted(by_word[word] for word in keep)
    remap = {old: new for new, old in enumerate(rows)}
    model['vocab'] = {word: remap[i] for word, i in vocab.items() if i in remap}
    model['merges'] = [raw for raw, (a, b) in merges if a in keep and b in keep and a + b in keep]
    for item in data['added_tokens']:
        item['id'] = remap[item['id']]
    data['post_processor'] = remap_config(data.get('post_processor'), remap, len(rows))
    return data, original, rows, remap


def metadata(source, stage, data, remap):
    for path in source.iterdir():
        if not path.is_file() or path.name in {'export-report.json', 'tokenizer.json', 'vocab.json', 'merges.txt'}:
            continue
        if path.suffix == '.json':
            key = 'added_tokens_file' if path.name == 'added_tokens.json' else ''
            write(stage / path.name, remap_config(read(path), remap, len(remap), key))
        elif path.suffix == '.jinja':
            shutil.copy2(path, stage / path.name)
    (stage / 'tokenizer.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n',
                                          encoding='utf-8')


def validate_tokenization(source, train, original, compact, rows, legacy):
    counts = Counter()
    for sentence in [NAMED_PROMPT, *(() if legacy else SAMPLES), *source_texts(source, train, [])]:
        old = original.encode(sentence, add_special_tokens=False).ids
        new = compact.encode(sentence, add_special_tokens=False).ids
        if compact.decode(new, skip_special_tokens=False) != original.decode(old, skip_special_tokens=False):
            raise ValueError('Compact tokenizer failed to round-trip source text')
        counts['checked'] += 1
        counts['identicalRemappedTokens'] += old == [rows[i] for i in new]
        if not legacy and sentence in SAMPLES and old != [rows[i] for i in new]:
            raise ValueError(f'European or Semitic sample tokenization changed: {sentence}')
    return counts


def aligned_rows(original, retained, old_count):
    padding = (-len(retained)) % 256
    unused = range(max(original.get_vocab().values()) + 1, old_count)
    if padding > len(unused):
        raise ValueError('Too few unassigned source rows to align the quantized head')
    return retained + list(unused[:padding])


def export_vocab(source, train, legacy=False):
    suffix = '9lang' if legacy else 'eu-he-ar'
    output = source.with_name(f'{source.name}-{suffix}')
    if (output / 'vocab-report.json').exists():
        return output
    data, original, rows, remap = inventory(source, legacy)
    old_count = read(source / 'config.json')['text_config']['vocab_size']
    if old_count != 248320 or rows[-1] >= old_count:
        raise ValueError('Unexpected source vocab row count')
    packed = rows if legacy else aligned_rows(original, rows, old_count)
    with TemporaryDirectory(prefix='qwen-round11b-vocab-', dir=output.parent) as scratch:
        stage = Path(scratch) / 'model'
        stage.mkdir()
        metadata(source, stage, data, remap)
        cfg = read(stage / 'config.json')
        cfg['text_config']['vocab_size'] = len(packed)
        write(stage / 'config.json', cfg)
        compact = Tokenizer.from_file(str(stage / 'tokenizer.json'))
        counts = validate_tokenization(source, train, original, compact, rows, legacy)
        hashes = slice_onnx(source / 'onnx', stage / 'onnx', packed, old_count)
        write(stage / 'retained-token-ids.json', packed)
        write(stage / 'vocab-report.json', dict(profile=suffix, rowsBefore=old_count, keptRows=len(rows),
                                                packedRows=len(packed), reservedPadding=len(packed)-len(rows),
                                                droppedRows=old_count-len(packed), textAudit=counts,
                                                q4f16TensorSHA256=hashes))
        stage.rename(output)
    return output


def verify_parity(full, compact, folder, tag, aligned=False):
    originals = read(folder / f'results-{tag}-q4f16.json')
    reduced = read(folder / f'results-{tag}-eu-he-ar{"-aligned" if aligned else ""}.json')
    kept = read(compact / 'retained-token-ids.json')
    vocab = Tokenizer.from_file(str(full / 'tokenizer.json'))
    differences = []
    counts = Counter()
    for page, before, after in zip(read(folder / 'pages.json'), originals, reduced, strict=True):
        if page['id'] != before['id'] or page['id'] != after['id']:
            raise ValueError('Parity evaluation page IDs differ')
        old, new = before['tokenIds'], [kept[i] for i in after['tokenIds']]
        same = dict(tokens=old == new, answer=before['answer'] == after['answer'], rooms=before['rooms'] == after['rooms'])
        counts.update(k for k, v in same.items() if v)
        if not all(same.values()):
            index = next((i for i, (a, b) in enumerate(zip(old, new)) if a != b), min(len(old), len(new)))
            first = old[index] if index < len(old) else None
            differences.append(dict(id=page['id'], **same, firstDifference=index, fullId=first,
                                    fullPiece=vocab.id_to_token(first) if first is not None else None,
                                    firstFullIdRetained=first in kept))
    report = dict(pages=len(originals), identical={key: counts[key] for key in ('tokens', 'answer', 'rooms')},
                  differences=differences)
    write(folder / f'parity-{tag}{"-aligned" if aligned else ""}.json', report)
    return report
