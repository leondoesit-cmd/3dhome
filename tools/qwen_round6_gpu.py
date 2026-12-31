"""Coordinate round-six subprocesses with the shared GPU, including safe pauses."""

import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COORD = Path('C:/iron/lanes/coord-gpu.md')
PROGRESS = Path(os.environ.get('QWEN_PROGRESS_PATH', ROOT/'bench/out/codex_round6_progress.md'))
FLAG = Path(os.environ.get('QWEN_PAUSE_PATH', ROOT/'bench/out/round6/gpu-pause.flag'))


def stamp():
    return datetime.now().astimezone().strftime('%Y-%m-%d %H:%M')


def busy():
    for line in reversed(COORD.read_text(encoding='utf-8-sig').splitlines()):
        if '3dhome Astra:' in line and line.startswith(('IN USE ', 'DONE ', 'PAUSED ')):
            continue
        if re.match(r'^(?:IN USE |DONE |RESUME OK |(?:STATUS:\s*)?PAUSE REQUESTED)', line):
            return line.startswith(('IN USE', 'STATUS: PAUSE REQUESTED','PAUSE REQUESTED'))
    return False


def note(event, what):
    with COORD.open('a',encoding='utf-8') as file:
        file.write(f'\n{event} {stamp()} IST '+(f'(3dhome Astra: {what})' if event=='PAUSED' else f'3dhome Astra: {what}')+'\n')
    with PROGRESS.open('a',encoding='utf-8') as file:
        file.write(f'\n- {stamp()} IST {event} {what}.\n')


def run(label, command):
    while True:
        if busy():
            note('PAUSED',label+' waiting for the other project')
            while busy():
                time.sleep(20)
        FLAG.unlink(missing_ok=True)
        note('IN USE',label)
        child = None
        try:
            child = subprocess.Popen(command, env={**os.environ,'ROUND6_GPU_FLAG':str(FLAG)},cwd=ROOT)
            while child.poll() is None:
                if busy():
                    FLAG.touch()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    pass
            if child.returncode not in (0,75):
                raise subprocess.CalledProcessError(child.returncode, command)
        finally:
            if child and child.poll() is None:
                child.terminate()
                child.wait()
            note('DONE',label+' released GPU')
        if child.returncode == 0:
            return


if __name__ == '__main__':
    run(sys.argv[1], sys.argv[2:])
