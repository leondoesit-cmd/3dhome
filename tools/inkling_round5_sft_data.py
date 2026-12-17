"""Export local round-5 images, room extents and name targets for Inkling image SFT."""
import json
from pathlib import Path

from qwen_plan_data import KINDS, ROOT, read

data = ROOT/'models/qwen-plan-runs/round5'
out = ROOT/'bench/out/round5/inkling-sft'
out.mkdir(exist_ok=True)
for split in ('train','dev'):
    pages = [p for p in read(data/(split+'.json')) if '-aug' not in p['id']]
    assert len(pages)==(636 if split=='train' else 48)
    dest=out/(split+'.jsonl')
    with dest.with_suffix('.tmp').open('w', encoding='utf-8') as f:
        for p in pages:
            image=ROOT/p['png']
            assert image.is_file()
            prompt=(f"Read this apartment drawing ({p['width']} by {p['height']} pixels). "
                    'Return a JSON object with a rooms array. For each room or open-plan zone give name '
                    '(copy the printed text, empty if unreadable), type and box. Use full room extents '
                    '[left,top,right,bottom] in image pixels. Skip common stairs, legends and voids. '
                    'Types: bedroom, bathroom, kitchen, living, dining, balcony, entrance, laundry, storage, office, other.')
            kinds={**KINDS,'o':'office','s':'storage','u':'laundry'}
            rooms=[dict(name=l['name'] or '',type=kinds[l['kind']],box=l['box']) for l in p['labels']]
            messages=[dict(role='user',content=[dict(type='image',image=str(image)),dict(type='text',text=prompt)]),
                      dict(role='assistant',content=json.dumps(dict(rooms=rooms),ensure_ascii=False,separators=(',',':')))]
            f.write(json.dumps(dict(id=p['id'],sha=p['sha'],site=p['site'],messages=messages),ensure_ascii=False)+'\n')
    dest.with_suffix('.tmp').replace(dest)
    print(split,len(pages))
