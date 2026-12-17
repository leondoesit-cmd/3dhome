"""Wait for the GPU lane and finish the checkpointed Inkling and candidate benchmarks."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import time

from qwen_room_round4 import ROOT, check_coord, note, read, require_free_gpu, score, write

WORK = ROOT / 'bench/out/inkling-round4'
RUNTIME = ROOT / '.local/blueprint-vision'


def gpu_stage(command):
    waiting = False
    while True:
        try:
            require_free_gpu()
        except RuntimeError as failure:
            if not str(failure).startswith('GPU hold at page checkpoint.'):
                raise
            if not waiting:
                note('Waiting for a new RESUME OK in the GPU coordination file.')
                waiting = True
            time.sleep(20)
            continue
        try:
            subprocess.run(command, cwd=ROOT, check=True)
            return
        except subprocess.CalledProcessError:
            try:
                check_coord()
            except RuntimeError:
                waiting = False
                continue
            raise


def tool(name, *args):
    return [sys.executable, '-u', ROOT / f'tools/{name}.py', *args]


def benchmark(name, thinking=False):
    command = ['node', ROOT / 'tools/inkling_round4_bench.mjs', name]
    if thinking:
        command.append('--thinking')
    gpu_stage(command)
    if name.startswith('ink-'):
        tags = [name]
    else:
        flag = 'on' if thinking else 'off'
        tags = [f'{name}-{prompt}-{flag}' for prompt in ('plain', 'worked')]
    output = score(*tags)
    note(' / '.join(line for line in output.splitlines() if not line.startswith(' ')))
    subprocess.run(tool('qwen_room_round4_report'), cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('executable', type=Path)
    parser.add_argument('--candidates-only', action='store_true')
    args = parser.parse_args()

    if not args.candidates_only:
        gpu_stage(tool('inkling_round4_calibrate', args.executable, '--reap'))
        llama_source = args.executable.resolve().parents[2]
        env = dict(os.environ, PYTHONPATH=str(llama_source / 'gguf-py') + os.pathsep + os.environ['PYTHONPATH'])
        subprocess.run(tool('inkling_round4_prune', RUNTIME / 'Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf',
                            '--profile', WORK / 'router-mass.jsonl', '--manifest', WORK / 'train-calibration.jsonl',
                            '--out', RUNTIME / 'round4'), cwd=ROOT, env=env, check=True)
        note('C · Wrote and byte-verified the three pruned GGUFs. Starting the serial runtime-cuda evaluations.')
        for variant in ('ink-e96', 'ink-e64', 'ink-e48'):
            benchmark(variant)

    for variant in ('q36', 'g4'):
        benchmark(variant)
    path = WORK / 'candidate-thinking-decisions.json'
    decisions = read(path) if path.is_file() else {}
    for variant in ('q36', 'g4'):
        runs = read(WORK / f'{variant}-off-run.json')['runs']
        decisions.setdefault(variant, all(run['secondsPerPage'] <= 12 and not run['failedPages'] for run in runs))
    write(path, decisions)
    for variant, quick in decisions.items():
        if quick:
            try:
                benchmark(variant, thinking=True)
            except subprocess.CalledProcessError as failure:
                if failure.returncode != 75:
                    raise
                decisions[variant] = False
                write(path, decisions)
                note(f'D · Stopped {variant} thinking-on after its probe took more than 30 seconds.')
        else:
            note(f'D · Skipped the remaining optional {variant} thinking-on requests.')
    subprocess.run(tool('qwen_room_round4_report'), cwd=ROOT, check=True)
    note('Required benchmark runs finished. All engines have exited.')


if __name__ == '__main__':
    main()
