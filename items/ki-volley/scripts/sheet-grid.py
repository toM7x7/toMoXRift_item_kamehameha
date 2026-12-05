# Joins the pose-sheet shots into one grid per body: rows = states, columns = views (output/sheet-<id>.png).
import sys
from pathlib import Path
from PIL import Image, ImageDraw
out=Path(__file__).resolve().parent.parent/'output'
states=['hold','first','left','right','finish'];views=['front','side','back','close']
for id in sys.argv[1:]:
    s=300;g=Image.new('RGB',(s*4,s*len(states)),'black');d=ImageDraw.Draw(g)
    for r,st in enumerate(states):
        for c,v in enumerate(views):
            p=out/f'sheet-{id}-{st}-{v}.png'  # id may be 'A03-bare'
            if p.exists():g.paste(Image.open(p).convert('RGB').resize((s,s)),(c*s,r*s))
            d.text((c*s+6,r*s+4),f'{id} {st} {v}',fill='white')
    g.save(out/f'sheet-{id}.png');print(out/f'sheet-{id}.png')
