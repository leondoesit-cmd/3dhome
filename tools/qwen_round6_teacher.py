"""One blinded image per Codex invocation. Stop immediately on a quota or startup error."""

import argparse
import json
import hashlib
import re
import subprocess
import time
from pathlib import Path

from qwen_plan_data import BASE_TYPES, ROOT, read, write

OUT = ROOT/'bench/out/round6'
EXE = Path.home() / Path(r'AppData\Local\OpenAI\Codex\bin\5449c1f0f26f1f98\codex.exe')
LIMIT = re.compile(r'usage limit|rate.limit(?:ed| exceeded| reached)|too many requests|quota exceeded|insufficient.quota|HTTP 429',re.I)


def attempt(model, page, dest):
    answer = dest/(page['id']+'.txt')
    prompt = (f'Read only the attached {page["width"]} by {page["height"]} pixel apartment plan. No tools. '
              'Return JSON {"rooms":[{"name":"printed label","type":"bedroom","dims":"","box":[x0,y0,x1,y1]}]}. '
              'Copy names as printed, including Hebrew. Empty name for unprinted rooms. '
              f'Type must be one of {",".join(BASE_TYPES)}. Dims contains printed dimensions. '
              'Boxes enclose full rooms or open-plan zones in original image pixels from the top left. '
              'Skip legends, tables, common stairs and voids.')
    args = [str(EXE),'exec','--ephemeral','--json','-m',model,'-c','model_reasoning_effort=medium',
            '-s','read-only','-i',str((ROOT/page['png']).resolve()),'-o',str(answer),'-']
    began = time.monotonic()
    reply = subprocess.run(args,input=prompt,encoding='utf-8',errors='replace',capture_output=True,
                           timeout=420,cwd=dest)
    elapsed = time.monotonic()-began
    log = reply.stderr+'\n'+reply.stdout
    (dest/(page['id']+'.log')).write_text(log,encoding='utf-8')
    if LIMIT.search(log):
        raise RuntimeError(f'Quota or rate limit after {elapsed:.2f} s. See {dest}.')
    if reply.returncode:
        raise RuntimeError(f'CLI exit {reply.returncode} after {elapsed:.2f} s. See {dest}.')
    error, rooms = None, None
    try:
        raw = answer.read_text(encoding='utf-8-sig').strip()
        payload = json.loads(raw.removeprefix('```json').removeprefix('```').removesuffix('```').strip())
        rooms = payload['rooms']
        if not isinstance(rooms,list) or any(r['type'] not in BASE_TYPES or
                not isinstance(r['name'],str) or not isinstance(r['dims'],str) or len(r['box'])!=4 or
                not all(type(v) is int and v>=0 for v in r['box']) for r in rooms):
            raise ValueError('Invalid room schema')
        for line in reply.stdout.splitlines():
            if line.startswith('{') and json.loads(line).get('item',{}).get('type') in (
                    'command_execution','mcp_tool_call','web_search'):
                raise ValueError('Tool use on a blinded page')
    except (OSError,KeyError,TypeError,ValueError) as exc:
        error,rooms = str(exc),None
    return dict(id=page['id'],secs=elapsed,rooms=rooms,error=error)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--model',choices=['gpt-6.1-terra','gpt-6.2-sol'],required=True)
    args=parser.parse_args()
    for name,folder in [('gold15',ROOT/'bench/out/vlm_cmp'),('holdout',OUT/'holdout')]:
        dest=OUT/'probe'/args.model/name
        dest.mkdir(parents=True,exist_ok=True)
        pages=read(folder/'pages.json')
        if name=='gold15' and len(pages)!=15:
            raise ValueError('Expected the original 15 pages')
        if name=='holdout' and len(pages)>30:
            groups={}
            for p in sorted(pages,key=lambda p:hashlib.sha256(('round6:'+p['id']).encode()).digest()):
                groups.setdefault(p['site'],[]).append(p)
            pages=[]
            while len(pages)<30:
                for group in groups.values():
                    if group and len(pages)<30:
                        pages.append(group.pop())
            folder=OUT/'probe'/'holdout-30'
            manifest=folder/'pages.json'
            if manifest.exists() and read(manifest)!=pages:
                raise ValueError('Holdout changed since probe was frozen')
            write(manifest,pages)
        result=folder/f'results-{args.model}.json'
        saved=read(result) if result.is_file() else []
        if [p['id'] for p in pages[:len(saved)]] != [r['id'] for r in saved]:
            raise ValueError('Changed benchmark manifest')
        for page in pages[len(saved):]:
            saved.append(attempt(args.model,page,dest))
            write(result,saved)
            print(name,page['id'],saved[-1]['secs'],saved[-1]['error'],flush=True)


if __name__=='__main__':
    main()
