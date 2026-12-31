"""Run the shared scorer and resample whole pages with a fixed seed."""
import argparse
import json
import os
import random
import subprocess
from pathlib import Path

from qwen_plan_data import ROOT, read, write


def stats(rows):
    rng = random.Random(606)
    fields = ('hits','labels','literal','hebrew','prefix')
    totals = {k: sum(r[k] for r in rows) for k in fields}
    intervals = [[], []]
    for _ in range(10000):
        sample = rng.choices(rows, k=len(rows))
        for series, num, den in zip(intervals, ('hits','literal'), ('labels','hebrew')):
            n = sum(r[den] for r in sample)
            if n:
                series.append(100*sum(r[num] for r in sample)/n)
    for key, series in zip(('kindCI','literalCI'),intervals):
        series.sort()
        totals[key] = [round(series[round(p*(len(series)-1))],2) for p in (.025,.975)] if series else None
    totals.update(secondsPerPage=sum(r['secs'] for r in rows)/len(rows),failed=sum(r['failed'] for r in rows))
    return totals


def score(folder, tags, out, extra_pairs=(), scorer=None):
    out.mkdir(parents=True, exist_ok=True)
    pages = read(folder/'pages.json')
    for tag in tags:
        rows = read(folder/f'results-{tag}.json')
        if [r['id'] for r in rows] != [p['id'] for p in pages]:
            raise ValueError(f'Incomplete or reordered predictions: {tag}')
    scorer = scorer or ROOT/'bench/out/vlm_cmp/score.mjs'
    call = subprocess.run(['node',str(scorer),*tags],check=True,capture_output=True,
                          encoding='utf-8',env={**os.environ,'ROOM_SCORE_DIR':str(folder),'ROOM_SCORE_OUT':str(out)})
    (out/'official.txt').write_text(call.stdout,encoding='utf-8')
    results = {tag:stats(read(out/f'pages-{tag}.json')) for tag in tags}
    write(out/'summary.json',results)
    pairs = [('ink-b2500','r3-fp'),('r3-fp','r3-q4f16'),('r6-fp','r6-q4f16'),('r6-q4f16','r3-q4f16'),
             ('r6-before-qat-fp','r6-before-qat-q4f16'),('r6-q4f16','r6-before-qat-q4f16')]
    differences = {}
    for first,second in [*pairs, *extra_pairs]:
        if first not in tags or second not in tags:
            continue
        left,right = (read(out/f'pages-{tag}.json') for tag in (first,second))
        paired = []
        for a,b in zip(left,right,strict=True):
            if (a['id'],a['labels'],a['hebrew'])!=(b['id'],b['labels'],b['hebrew']):
                raise ValueError('Incompatible paired scores')
            paired.append(dict(a,hits=a['hits']-b['hits'],literal=a['literal']-b['literal']))
        delta = stats(paired)
        differences[f'{first} minus {second}'] = dict(kindPoints=100*delta['hits']/delta['labels'],
                kindCI=delta['kindCI'],literalPoints=100*delta['literal']/delta['hebrew'] if delta['hebrew'] else None,
                literalCI=delta['literalCI'])
    write(out/'paired.json',differences)
    print(json.dumps(results,indent=1))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('out',type=Path)
    parser.add_argument('tags',nargs='+')
    args=parser.parse_args()
    score(args.folder,args.tags,args.out)
