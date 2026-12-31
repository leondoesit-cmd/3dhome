"""Run resumable GPU workers serially and honor the shared coordination log."""

import os
import re
import subprocess
import time
import uuid

from qwen_plan_data import read, write
from qwen_round6_gpu import COORD, FLAG, PROGRESS, ROOT, stamp


OWNER = '3dhome Sol:'
ROUND = os.environ.get('QWEN_GPU_ROUND', 'round 11b')
STATUS = re.compile(r'^(IN USE|DONE|RESUME OK|(?:STATUS:\s*)?PAUSE REQUESTED)\b')
WORKERS = FLAG.parent / 'workers'


def progress(message):
    print(message, flush=True)
    with PROGRESS.open('a', encoding='utf-8') as file:
        file.write(f'\n- {stamp()} IST {message}\n')


def busy():
    for line in reversed(COORD.read_text(encoding='utf-8-sig').splitlines()):
        if OWNER not in line and (status := STATUS.match(line)):
            return status[1] == 'IN USE' or 'PAUSE REQUESTED' in status[1]
    return False


def note(state, job):
    message = f'{state} {stamp()} IST {OWNER} {ROUND} {job}'
    with COORD.open('a', encoding='utf-8') as file:
        file.write(f'\n{message}\n')
    progress(f'{state} {job}.')


def used_mib():
    try:
        sample = subprocess.run(['nvidia-smi', '--id=0', '--query-gpu=memory.used', '--format=csv,noheader,nounits'],
                                capture_output=True, text=True, timeout=3, creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, subprocess.TimeoutExpired):
        return 0
    return int(sample.stdout.strip()) if sample.returncode == 0 and sample.stdout.strip().isdigit() else 0


def gpu(job, command, env=None):
    WORKERS.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, **(env or {}), 'ROUND6_GPU_FLAG': str(FLAG)}
    failures = 0
    while True:
        if busy():
            note('PAUSED', f'{job}, waiting for DONE or RESUME OK')
            while busy():
                time.sleep(10)
        FLAG.unlink(missing_ok=True)
        logfile = WORKERS / f'{job}-{uuid.uuid4().hex[:8]}.log'
        journal = FLAG.parent / 'gpu-workers.json'
        timings = read(journal) if journal.exists() else []
        start = time.monotonic()
        baseline = peak = used_mib()
        missed_samples = int(not baseline)
        child = None
        note('IN USE', job)
        try:
            with logfile.open('wb') as log:
                child = subprocess.Popen(command, env=env, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
                while child.poll() is None:
                    if busy():
                        FLAG.touch()
                    sampled = used_mib()
                    missed_samples += not sampled
                    peak = max(peak, sampled)
                    try:
                        child.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        pass
        finally:
            if child is not None and child.poll() is None:
                FLAG.touch()
                child.wait()
            code = child.returncode if child is not None else None
            timings.append(dict(job=job, log=logfile.name, code=code, seconds=time.monotonic()-start,
                                baselineDeviceMiB=baseline, peakDeviceMiB=peak, missedVramSamples=missed_samples))
            write(journal, timings)
            if code == 75:
                note('PAUSED', f'{job} at a checkpoint, worker exited')
            note('DONE', f'{job}, released GPU, worker status {code}')
        if code == 0:
            return
        if code in (75, 76):
            failures = 0
            continue
        details = logfile.read_text(encoding='utf-8', errors='replace')
        internal = 'CUBLAS_STATUS_INTERNAL_ERROR' in details or code in (4294967295, -1)
        if internal and failures < 3:
            failures += 1
            progress(f'{job} restarting from its latest saved checkpoint after CUDA worker failure. Log {logfile.name}.')
            continue
        print('\n'.join(details.splitlines()[-25:]), flush=True)
        raise subprocess.CalledProcessError(code, command)
