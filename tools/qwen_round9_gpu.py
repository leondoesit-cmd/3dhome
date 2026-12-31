"""Run one GPU job at a time and checkpoint when the other user requests it."""
import os
import re
import subprocess
import time

from qwen_round6_gpu import COORD, FLAG, PROGRESS, ROOT, stamp

OWNER = '3dhome Sol:'
STATUS = re.compile(r'^(IN USE|DONE|RESUME OK|(?:STATUS:\s*)?PAUSE REQUESTED)\b')


def busy():
    for line in reversed(COORD.read_text(encoding='utf-8-sig').splitlines()):
        if OWNER in line:
            continue
        if match := STATUS.match(line):
            return match[1].startswith('IN USE') or 'PAUSE REQUESTED' in match[1]
    return False


def note(event, job):
    now = stamp()
    owner_job = f'{OWNER} {job}'
    with COORD.open('a', encoding='utf-8') as coordination:
        coordination.write(f'\n{event} {now} IST ' +
                           (f'({owner_job})' if event == 'PAUSED' else owner_job) + '\n')
    with PROGRESS.open('a', encoding='utf-8') as progress:
        progress.write(f'\n- {now} IST {event} {job}.\n')


def run(label, command):
    # Round 6's fit loop supplies legacy estimates. Keep its training arguments unchanged.
    if label.startswith('named '):
        phase = label.split()[1]
        estimate = '35–45 min' if phase == 'fp' else '45–65 min'
        label = label.split(',')[0] + f', 1,045 pages, ~{estimate}'
    label = 'round 9 ' + label
    while True:
        if busy():
            note('PAUSED', f'{label} waiting for DONE or RESUME OK')
            while busy():
                time.sleep(20)
        FLAG.unlink(missing_ok=True)
        note('IN USE', label)
        child = None
        try:
            child = subprocess.Popen(command, env={**os.environ, 'ROUND6_GPU_FLAG': str(FLAG)}, cwd=ROOT)
            while child.poll() is None:
                if busy():
                    FLAG.touch()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    continue
            if child.returncode not in (0, 75, 76):
                raise subprocess.CalledProcessError(child.returncode, command)
        finally:
            if child and child.poll() is None:
                FLAG.touch()
                child.wait()
            reason = ' after checkpointing for a worker restart' if child and child.returncode == 76 else ''
            note('DONE', f'{label} released GPU{reason}')
        if child.returncode == 0:
            return
