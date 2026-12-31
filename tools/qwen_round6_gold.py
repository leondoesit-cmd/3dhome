"""Freeze reviewed, developer-disjoint local plan regions; preserve the printed names."""

import json
import re
from collections import Counter

from PIL import Image, ImageDraw
import pymupdf as pdf

from qwen_round6_inventory import OUT, ROOT, sources

# Fractions of the displayed PDF page. One plan per source page. Adjacent SEA-U
# storeys with repeated layouts and a German brochure with text only in its key are omitted.
REGIONS = {
    'seau-b3': {6:(.395,.44,.605,.85), 7:(.605,.245,.822,.554), 8:(.36,.13,.567,.436),
                11:(.602,.50,.80,.875), 13:(.362,.126,.775,.445), 14:(.395,.59,.666,.846)},
    'de-volkswohnung-3zi': {1:(.425,.22,.93,.71), 2:(.16,.405,.85,.845),
                            3:(.478,.19,.94,.78), 4:(.41,.214,.98,.75),
                            5:(.445,.25,.96,.735), 6:(.452,.208,.99,.77), 7:(.06,.43,.95,.748)},
    'nl-rosaspierhuis': {i:(.014,.14,.985,.966) for i in (7,8,9,12,13,14,15,16,17)},
    'fr-vinci-l2301': {1:(.04,.123,.733,.82)},
    'fr-bouygues-b303': {1:(.06,.16,.583,.85)},
    'nl-waterjuffers-58': {1:(.025,.45,.659,.943)},
    'uk-welhat-proposed': {1:(.045,.485,.477,.82)},
    'us-ncsu-habitat1101': {1:(.045,.143,.653,.503)},
}

# Foreign-language text is kept verbatim. The scorer's English kind vocabulary
# is supplied in a separate scoring manifest since score.mjs only knows EN/HE.
NAMES = {
    'bedroom': r'Zimmer\s*\d+|Schlafen|Schlafzimmer|slaapkamer(?:\s*\d+)?|chambre(?:\s*\d+)?|(?:master )?bedroom',
    'kitchen': r'Küche|Kueche|keuken|kitchen(?: area)?|מטבח',
    'living': r'Wohnen(?:\s*/\s*Essen)?|woonkamer(?:/keuken)?|s[ée]jour(?:/cuisine)?|living space|family|(?:ח\.\s*)?דיור',
    'bathroom': r'Bad|WC|badkamer|bad kamer(?:\s*\+toilet)?|toilet|Sd[BÉE]|shower|ensuite|(?:ח\.|חדר)\s*רחצה(?: הורים)?|שרותי אורחים',
    'dining': r'dining|פינת אוכל',
    'balcony': r'(?:Loggia|Terrasse|Balkon)(?:\s*\(\d+%\))?|balcon|terras(?:/balkon)?|balkon|terrace|מרפסת(?: שמש)?',
    'entrance': r'Diele|Flur|gang|entree|entrée|d[ée]?g(?:t|t\.)|כניסה',
    'storage': r'Abstellr(?:aum|\.)?|berging(?: en techniek)?|cellier|rangement|storage|stor\. [ab]',
    'laundry': r'מרפסת ש[יי]?רות',
    'study/storage': r'study/\s*storage',
}


def classify(name):
    if re.fullmatch(r'חדר שינה(?: הורים)?|ממ"ד/ח\.\s*שינה', name):
        return 'bedroom'
    for kind, rule in NAMES.items():
        if re.fullmatch(rule, name, re.I):
            return kind


def names(page, project):
    all_lines = []
    for block in page.get_text('dict', flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES)['blocks']:
        lines = [(' '.join(s['text'] for s in line['spans']).strip(), pdf.Rect(line['bbox']))
                 for line in block.get('lines', [])]
        if project == 'nl-rosaspierhuis' and len(lines) > 1:
            phrase = ' '.join(s for s, _ in lines)
            if classify(phrase):
                lines = [(phrase,pdf.Rect(block['bbox']))]
        if project == 'seau-b3':
            # The circled bedroom number is a different graphic. Some PDF
            # blocks also contain text from two rooms on the same baseline.
            joined = []
            i = 0
            while i < len(lines):
                name, rect = lines[i]
                if name in ('ח.', '.ח/ד" ממ', 'שרותי') and i+1 < len(lines):
                    tail, other = lines[i+1]
                    candidate = ('ממ"ד/ח.' if name == '.ח/ד" ממ' else name) + ' ' + tail
                    if classify(candidate):
                        name = candidate.replace('ח. ', 'ח.') if name != '.ח/ד" ממ' else 'ממ"ד/ח.שינה'
                        rect = rect | other
                        i += 1
                joined.append((name, rect))
                i += 1
            lines = joined
        all_lines.extend(lines)
    if project != 'seau-b3':
        all_lines = join_wrapped(all_lines)
    for text, rect in all_lines:
        if project == 'us-ncsu-habitat1101' and text == 'STOR. B':
            continue  # Detached optional-storage detail to the right of the actual plan.
        if kind := classify(text):
            yield text, kind, rect * page.rotation_matrix


def join_wrapped(lines):
    # These printed labels wrap across lines, sometimes across PDF text blocks.
    # Match only adjacent lines at the same text column.
    sequences = {'Wohnen/':('Essen',), 'STUDY/':('STORAGE',), 'KITCHEN':('AREA',),
                 'bad':('kamer','+toilet'), 'berging':('en','techniek')}
    consumed = set()
    result = []
    for i,(text,rect) in enumerate(lines):
        if i in consumed:
            continue
        r = rect
        found = []
        for token in sequences.get(text,()):
            def nearby(j):
                other = lines[j][1]
                return (-.15*r.height < other.y0-r.y0 < 2.6*r.height and
                        abs((other.x0+other.x1-r.x0-r.x1)/2)<max(1.2*r.height,.7*r.width))
            candidates = [j for j in range(i+1,len(lines)) if j not in consumed and lines[j][0]==token and nearby(j)]
            if not candidates:
                break
            j = min(candidates,key=lambda j:abs(lines[j][1].y0-r.y1))
            found.append(j)
            r = lines[j][1]
        if found and len(found)==len(sequences[text]):
            text = ' '.join([text,*[lines[j][0] for j in found]]).replace('/ ','/')
            for j in found:
                rect = rect | lines[j][1]
            consumed.update(found)
        result.append((text,rect))
    return result


def build():
    allowed = {p.resolve():(sha, site) for sha,site,p in sources()[0]}
    data = []
    target = OUT/'holdout'
    target.mkdir(parents=True, exist_ok=True)
    sheets = []
    for project, specs in REGIONS.items():
        path, = (ROOT/'bench/plans').glob(f'*/{project}/*.pdf')
        sha, site = allowed[path.resolve()]
        with pdf.open(path) as doc:
            for number, fraction in specs.items():
                page = doc[number-1]
                crop = pdf.Rect(*(value*extent for value,extent in zip(fraction, [page.rect.width,page.rect.height]*2)))
                scale = 1200/max(crop.width,crop.height)
                pix = page.get_pixmap(matrix=pdf.Matrix(scale,scale),clip=crop,alpha=False)
                image = Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
                w,h = round(crop.width*scale),round(crop.height*scale)
                image = image.resize((w,h),Image.Resampling.LANCZOS)
                labels = []
                for text,kind,rect in names(page, project):
                    center = (rect.tl+rect.br)/2
                    if not crop.contains(rect):
                        continue
                    x,y = round((center.x*scale-pix.x)*w/pix.width),round((center.y*scale-pix.y)*h/pix.height)
                    if any((x-a['x'])**2+(y-a['y'])**2<14**2 or
                           (text==a['text'] and abs(x-a['x'])<25 and abs(y-a['y'])<25) for a in labels):
                        continue
                    labels.append(dict(text=text, kind=kind, x=x, y=y))
                if len({a['kind'] for a in labels}) < 2:
                    continue
                ident = f'{project}-p{number}'
                png = target/(ident+'.png')
                image.save(png)
                data.append(dict(id=ident,png=png.relative_to(ROOT).as_posix(),width=w,height=h,labels=labels,
                                 path=path.relative_to(ROOT).as_posix(),site=site,sha=sha,page=number,region=list(crop)))
                image.thumbnail((304,265))
                draw = ImageDraw.Draw(image)
                for a in labels:
                    x,y=a['x']*image.width/w,a['y']*image.height/h
                    draw.ellipse((x-3,y-3,x+3,y+3),outline='red',width=2)
                sheets.append((ident,image))
    for start in range(0,len(sheets),9):
        sheet=Image.new('RGB',(924,858),'#eee')
        draw=ImageDraw.Draw(sheet)
        for i,(name,image) in enumerate(sheets[start:start+9]):
            x,y=308*(i%3),286*(i//3)
            sheet.paste(image,(x,y+19))
            draw.text((x+3,y+2),name,fill='black')
        sheet.save(target/f'overlay-{start:02}.jpg')
    (target/'pages.json').write_text(json.dumps(data,ensure_ascii=False,indent=1), encoding='utf-8')
    print(len(data),sum(len(p['labels']) for p in data),Counter(p['site'] for p in data))


if __name__ == '__main__':
    build()
