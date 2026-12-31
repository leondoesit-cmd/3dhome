"""Replay round 7 training and evaluate round 9 on the unchanged reference splits."""
import argparse
import os
import shutil
import subprocess
from pathlib import Path

from qwen_plan_data import ROOT, read, write
from qwen_round9_targets import OUT, R7, RUN, SPLITS, build, verify_current

BASELINES = ['r7-fp', 'r7-fp-grammar', 'r7-q4f16', 'r7-q4f16-grammar',
             'r6-fp', 'r6-q4f16', 'ink-b2500', 'gpt-6.1-terra']
STUDENTS = ['r9-fp', 'r9-fp-grammar', 'r9-q4f16', 'r9-q4f16-grammar']
COMPACT = ['r9-9lang', 'r9-9lang-grammar']
FULL = ROOT / 'models/qwen-plan-q4f16-r9'
SMALL = FULL.with_name(FULL.name + '-9lang')


def fit(recipe):
    verify_current()
    shutil.copyfile(SPLITS['dev'], RUN / 'dev.json')
    command = recipe.command

    def checkpointed_command(tool, *args):
        if tool == 'train':
            args += ('--checkpoint-every-updates', '10', '--cuda-cache-limit-mib', '6144',
                     '--recycle-after-pages', '320', '--no-qat-cpu-arena')
        return command(tool, *args)

    recipe.command = checkpointed_command
    fp = recipe.fit('fp', recipe.R3, 3)
    qat = recipe.fit('qat', Path(fp['adapter']), 3)
    chosen = max((fp, qat), key=recipe.selection_key)
    write(RUN / 'selection.json', dict(fp=fp, qat=qat, selected=chosen, provider=recipe.PROVIDER))
    recipe.note(f'Selected {chosen["phase"].upper()} epoch {chosen["epoch"]} by q4f16 dev whole names.')


def evaluate(recipe, pages, folder, tag, model, summary=None):
    result = folder / f'results-{tag}.json'
    if result.exists() and len(read(result)) == len(read(pages)) and (not summary or summary.exists()):
        return
    args = ['--pages', pages, '--out', result, '--read-names']
    args += ['--adapter', model] if model.suffix == '.safetensors' else [
        '--onnx', model, '--specialize', '--provider', recipe.PROVIDER]
    if tag.endswith('-grammar'):
        args += ['--room-grammar']
    if summary:
        args += ['--summary', summary]
    recipe.gpu(f'{folder.name} {tag} evaluation, ~{max(2, len(read(pages))//4)} min',
               recipe.command('eval', *args))


def publish(recipe, selected):
    from qwen_room_data import NAMED_PROMPT
    from qwen_room_run import publish as publish_full

    publish_full(selected, FULL)
    config = read(FULL / 'config.json')
    config['room_reader'] = dict(prompt=NAMED_PROMPT, names=True)
    write(FULL / 'config.json', config)
    prompt = RUN / 'prompt.txt'
    prompt.write_text(NAMED_PROMPT, encoding='utf-8')
    if not SMALL.is_dir():
        subprocess.run(recipe.command('vocab', '--source', FULL, '--train', RUN / 'train.json',
                                      '--out', SMALL, '--prompts', prompt), check=True)


def comparison_pairs():
    pairs = []
    for precision in ('fp', 'q4f16'):
        greedy, grammar = f'r9-{precision}', f'r9-{precision}-grammar'
        pairs += [(greedy, f'r7-{precision}'), (grammar, f'r7-{precision}-grammar'),
                  (greedy, f'r6-{precision}'), (grammar, f'r6-{precision}'), (grammar, greedy)]
    return pairs


def release(recipe):
    verify_current()
    selected = read(RUN / 'selection.json')['selected']
    publish(recipe, selected)
    dev = OUT / 'dev'
    dev.mkdir(exist_ok=True)
    evaluate(recipe, SPLITS['dev'], dev, 'r9-q4f16-grammar', FULL, dev / 'grammar-summary.json')
    for name in ('gold15', 'holdout'):
        folder = OUT / name
        folder.mkdir(exist_ok=True)
        shutil.copyfile(SPLITS[name], folder / 'pages.json')
        for tag in BASELINES:
            filename = f'results-{tag}.json'
            shutil.copyfile(R7 / name / filename, folder / filename)
        for tag in STUDENTS + COMPACT:
            model = Path(selected['adapter']) if '-fp' in tag else SMALL if '-9lang' in tag else FULL
            evaluate(recipe, folder / 'pages.json', folder, tag, model)
        recipe.score(folder, [*STUDENTS, *BASELINES, *COMPACT], folder / 'scores', comparison_pairs())
    from qwen_round9_report import verify_packages
    verify_packages()
    verify_current()
    recipe.note('Completed test evaluation, package comparison, and protected split hash recheck.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=['build', 'fit', 'release', 'report', 'all'])
    stage = parser.parse_args().stage
    if stage == 'build':
        build()
        return
    os.environ.setdefault('QWEN_PROGRESS_PATH', str(OUT.parent / 'codex_round9_progress.md'))
    os.environ.setdefault('QWEN_PAUSE_PATH', str(OUT / 'gpu-pause.flag'))
    import qwen_round6_run as recipe
    from qwen_round9_gpu import run

    recipe.RUN, recipe.gpu = RUN, run
    if stage in ('fit', 'all'):
        fit(recipe)
    if stage in ('release', 'all'):
        release(recipe)
    if stage in ('report', 'all'):
        from qwen_round9_report import report
        report()


if __name__ == '__main__':
    main()
