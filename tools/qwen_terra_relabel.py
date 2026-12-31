"""Relabel the round-3 training pages with GPT-6.1-Terra (one page per `codex exec -i` call), resumable.

Run from the user's own shell — Codex cannot start inside the Codex sandbox:
    .local/round5/q9env/Scripts/python.exe -B -u tools/qwen_terra_relabel.py [--model gpt-6.1-terra] [--hours 3]
Writes bench/out/round7/terra-train/results.json (one row per page: id, secs, rooms, error) and per-page .txt/.log.
Stops at the first quota/rate-limit or CLI startup error (the probe's attempt() raises) or after --hours.
"""
import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qwen_plan_data import ROOT, read, write  # noqa: E402
from qwen_round6_teacher import attempt  # noqa: E402


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', default='gpt-6.1-terra')
    parser.add_argument('--pages', default='models/qwen-plan-runs/round3/train.json')
    parser.add_argument('--out', default='bench/out/round7/terra-train', help='Per-page logs and resumable results directory')
    parser.add_argument('--hours', type=float, default=3.0)
    args = parser.parse_args()
    dest = ROOT/args.out
    dest.mkdir(parents=True, exist_ok=True)
    pages = read(ROOT/args.pages)
    out = dest/'results.json'
    saved = read(out) if out.is_file() else []
    if [p['id'] for p in pages[:len(saved)]] != [r['id'] for r in saved]:
        raise ValueError('Page order changed since the last run')
    deadline = time.monotonic()+args.hours*3600
    for page in pages[len(saved):]:
        if time.monotonic() > deadline:
            print(f'time-box reached at {len(saved)}/{len(pages)}', flush=True)
            break
        saved.append(attempt(args.model, page, dest))
        write(out, saved)
        row = saved[-1]
        print(len(saved), row['id'], f"{row['secs']:.1f}s", len(row['rooms'] or []) if row['rooms'] else row['error'], flush=True)
    ok = sum(1 for r in saved if r['rooms'])
    print(f'done {len(saved)}/{len(pages)} pages, {ok} valid', flush=True)


if __name__ == '__main__':
    main()
