"""Fit the round 6 recipe with round 7 manifests; select before scoring test pages."""
import argparse
import os
import shutil
import subprocess
from pathlib import Path

from qwen_plan_data import ROOT, read, write

RUN = ROOT / 'models/qwen-plan-runs/round7'
OUT = ROOT / 'bench/out/round7'
os.environ.setdefault('QWEN_PROGRESS_PATH', str(OUT.parent / 'codex_round7_progress.md'))
os.environ.setdefault('QWEN_PAUSE_PATH', str(OUT / 'gpu-pause.flag'))
import qwen_round6_run as recipe

SPLITS = {'gold15': recipe.GOLD, 'holdout': recipe.HELD}
BASELINES = ['r3-fp', 'r3-q4f16', 'r6-fp', 'r6-q4f16', 'ink-b2500', 'gpt-6.1-terra']


def fit():
    recipe.RUN = RUN
    fp = recipe.fit('fp', recipe.R3, 3)
    qat = recipe.fit('qat', Path(fp['adapter']), 3)
    selected = max((fp, qat), key=recipe.selection_key)
    write(RUN / 'selection.json', dict(fp=fp, qat=qat, selected=selected, provider=recipe.PROVIDER))
    recipe.note(f"Selected {selected['phase']} epoch {selected['epoch']} on q4f16 dev.")


def prepare_scores():
    for name, source in SPLITS.items():
        folder = OUT / name
        folder.mkdir(exist_ok=True)
        for filename in ['pages.json', *(f'results-{tag}.json' for tag in BASELINES)]:
            shutil.copyfile(source / filename, folder / filename)
        recipe.score(folder, BASELINES, folder / 'baseline-scores')


def evaluate(model, pages, folder, tag, grammar=False, summary=None):
    results = folder / f'results-{tag}.json'
    if not grammar:
        recipe.evaluate(pages, results, model, True, summary)
        return
    refs = read(pages)
    if results.exists() and len(read(results)) == len(refs) and (not summary or summary.exists()):
        return
    args = ['--pages', pages, '--out', results, '--read-names', '--room-grammar']
    args += ['--adapter', model] if model.suffix == '.safetensors' else [
        '--onnx', model, '--specialize', '--provider', recipe.PROVIDER]
    if summary:
        args += ['--summary', summary]
    recipe.gpu(f'round 7 {folder.name} {tag} grammar evaluation, ~{max(2,len(refs)//4)} min',
               recipe.command('eval', *args))
    if any(row['rooms'] is None for row in read(results)):
        raise ValueError(f'Malformed constrained answer in {results}')


def release():
    from qwen_room_run import publish
    from qwen_room_data import NAMED_PROMPT
    from qwen_round6_verify import verify
    selected = read(RUN / 'selection.json')['selected']
    full = ROOT / 'models/qwen-plan-q4f16-r7'
    small = full.with_name(full.name + '-9lang')
    publish(selected, full)
    config = read(full / 'config.json')
    config['room_reader'] = dict(prompt=NAMED_PROMPT, names=True)
    write(full / 'config.json', config)
    prompt = RUN / 'prompt.txt'
    prompt.write_text(NAMED_PROMPT, encoding='utf-8')
    if not small.is_dir():
        subprocess.run(recipe.command('vocab','--source',full,'--train',RUN/'train.json',
                                      '--out',small,'--prompts',prompt), check=True)
    dev = OUT / 'dev'
    dev.mkdir(exist_ok=True)
    evaluate(full, RUN/'dev.json', dev, 'r7-q4f16-grammar', True, dev/'grammar-summary.json')
    pairs = []
    tags = []
    for precision in ('fp','q4f16'):
        greedy = f'r7-{precision}'
        grammar = greedy + '-grammar'
        tags.extend([greedy,grammar])
        for tag in [greedy,grammar]:
            pairs.extend((tag, f'{prior}-{precision}') for prior in ['r3','r6'])
        pairs.append((grammar, greedy))
    for name in SPLITS:
        folder = OUT / name
        pages = folder / 'pages.json'
        for tag in tags:
            model = Path(selected['adapter']) if tag.startswith('r7-fp') else full
            evaluate(model, pages, folder, tag, tag.endswith('-grammar'))
        evaluate(small, pages, folder, 'r7-9lang')
        evaluate(small, pages, folder, 'r7-9lang-grammar', True)
        recipe.score(folder, [*BASELINES,*tags,'r7-9lang'], folder/'scores', pairs)
    parity = verify(RUN, full, 'r7', [(name, OUT/name) for name in SPLITS])
    remap = read(small / 'retained-token-ids.json')
    for name in SPLITS:
        folder = OUT / name
        originals = read(folder / 'results-r7-q4f16-grammar.json')
        compact = read(folder / 'results-r7-9lang-grammar.json')
        equal = sum(a['id'] == b['id'] and a['tokenIds'] == [remap[t] for t in b['tokenIds']]
                    for a,b in zip(originals, compact, strict=True))
        parity[name]['identical']['grammarRemappedTokens'] = equal
    write(RUN / 'browser-verification.json', parity)
    for name in SPLITS:
        if min(parity[name]['identical'].values()) != parity[name]['pages']:
            raise ValueError(f'Nine-language parity failed on {name}')
    recipe.note('Completed all test evaluations and verified nine-language token parity.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('stage', choices=['fit','baselines','release','report'], nargs='?', default='fit')
    stage = parser.parse_args().stage
    if stage == 'report':
        from qwen_round7_report import main as report
        report()
    else:
        {'fit': fit, 'baselines': prepare_scores, 'release': release}[stage]()
