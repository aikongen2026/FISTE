"""Review-sheet evidence for owned lure photos; originals never modified."""
import base64, io, json, pathlib, hashlib
from PIL import Image, ImageOps, ImageDraw
root=pathlib.Path(__file__).resolve().parents[1]/"public"
lures=json.loads((root/"data/user-lures.json").read_text())["lures"]
out=pathlib.Path("qa-evidence"); out.mkdir(exist_ok=True)
seen={};bad=[]
for i in range(0,len(lures),20):
    page=lures[i:i+20]; sheet=Image.new("RGB",(1000,1040),"#efeee9"); draw=ImageDraw.Draw(sheet)
    for j,item in enumerate(page):
        p=root/item["image"].lstrip("/")
        try:
            data=p.read_bytes(); digest=hashlib.sha256(data).hexdigest()
            if digest in seen: bad.append((item["id"],"identical bytes to "+seen[digest]))
            seen[digest]=item["id"]
            with Image.open(io.BytesIO(data)) as src:
                img=ImageOps.exif_transpose(src).convert("RGB")
                # Crop central subject region conservatively, preserving shape and color.
                w,h=img.size
                if h>w*1.6: img=img.crop((0,round(h*.13),w,round(h*.87)))
                img.thumbnail((190,230))
            x=(j%5)*200; y=(j//5)*260
            sheet.paste(img,(x+(200-img.width)//2,y+18+(230-img.height)//2))
            draw.text((x+6,y+4),item["id"]+" "+item["lureType"][:20],fill="black")
        except Exception as e:
            bad.append((item["id"],str(e)))
    p=out/f"lures-{i//20+1}.jpg"; sheet.save(p,quality=75,optimize=True)
    print("FISTE_PHOTOS "+str(i//20+1)+" "+base64.b64encode(p.read_bytes()).decode())
print("FISTE_PHOTO_AUDIT "+json.dumps({"count":len(lures),"unique_bytes":len(seen),"issues":bad},ensure_ascii=False))
assert len(seen)==len(lures) and not bad
