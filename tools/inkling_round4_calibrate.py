"""Resume train-only multimodal router calibration with the b12859 profiler."""

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess

from qwen_room_round4 import COORD, ROOT, check_coord, note, require_free_gpu

WORK = ROOT / 'bench/out/inkling-round4'
RUNTIME = ROOT / '.local/blueprint-vision'
ANALYSIS = WORK / 'router-mass.jsonl'
MANIFEST = WORK / 'train-calibration.jsonl'


def queued_rows(limit):
    queued = {row['id']: line for line in MANIFEST.read_text(encoding='utf-8').splitlines()
              if (row := json.loads(line))}
    completed = set()
    if ANALYSIS.exists():
        with ANALYSIS.open('rb+') as stream:
            while line := stream.readline():
                if not line.endswith(b'\n'):
                    stream.seek(-len(line), os.SEEK_CUR)
                    stream.truncate()
                    break
                page = json.loads(line)['id']
                if page not in queued or page in completed:
                    raise ValueError(f'Invalid routing checkpoint for {page}')
                completed.add(page)
    remaining = [line for page, line in queued.items() if page not in completed]
    return remaining[:limit], len(completed)


def calibrate(executable, limit, reap):
    remaining, completed = queued_rows(limit)
    if not remaining:
        print(f'No routing requests queued. {completed} pages already checkpointed.', flush=True)
        return
    require_free_gpu()
    pending = WORK / 'routing-pending.jsonl'
    stop = WORK / 'routing-stop.flag'
    stop.unlink(missing_ok=True)
    pending.write_text('\n'.join(remaining) + '\n', encoding='utf-8')
    env = dict(os.environ, INKLING_ROUTING_MANIFEST=str(pending), INKLING_ROUTING_OUTPUT=str(ANALYSIS),
               INKLING_ROUTING_STOP=str(stop), PATH=str(RUNTIME / 'runtime-cuda') + os.pathsep + os.environ['PATH'])
    if reap:
        env['INKLING_ROUTING_REAP'] = '1'
    log = WORK / 'routing-engine.log'
    args = [str(executable), '-m', RUNTIME / 'Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf',
            '--mmproj', RUNTIME / 'mmproj-Inkling-2-Mini-BF16.gguf',
            '--ctx-size', '16384', '--batch-size', '256', '--ubatch-size', '256', '--threads', '8',
            '--temp', '0', '--seed', '90210', '--jinja', '--fit', 'on', '--fit-target', '1024']
    pause = False
    with log.open('ab') as stream:
        stream.write(f'\n=== Calibration, {completed} complete and {len(remaining)} queued ===\n'.encode())
        stream.flush()
        check_coord()
        child = subprocess.Popen(args, cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                                 stdout=stream, stderr=stream, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            while True:
                try:
                    code = child.wait(timeout=15)
                    break
                except subprocess.TimeoutExpired:
                    if not pause:
                        try:
                            check_coord()
                        except RuntimeError:
                            pause = True
                            stop.touch()
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=15)
    _, measured = queued_rows(0)
    if pause:
        message = f'Inkling routing paused at {measured}/300; resume from router-mass.jsonl.'
        with COORD.open('a', encoding='utf-8') as stream:
            stream.write(f'\nPAUSED {datetime.now():%Y-%m-%d %H:%M} IST (3dhome Sol: {message})\n')
        note(message)
        raise SystemExit(130)
    if code or measured != completed + len(remaining):
        raise RuntimeError(f'Profiler exited {code} with {measured} pages checkpointed. See {log}.')
    note(f'C · Inkling routing checkpointed {measured}/300 training pages.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('executable', type=Path)
    parser.add_argument('--limit', type=int)
    parser.add_argument('--reap', action='store_true')
    args = parser.parse_args()
    calibrate(args.executable.resolve(), args.limit, args.reap)


if __name__ == '__main__':
    main()
