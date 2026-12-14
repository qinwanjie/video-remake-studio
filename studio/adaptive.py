"""Select time-stamped visual evidence after local landmark tracking."""
import json
import math
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

LABELS = ["切镜", "视线变化", "表情变化", "肢体动作", "手势变化", "画面运动"]
MAX_IMAGES = 240


def change(a, b, points, radius):
    best = 0
    for x in a:
        for y in b:
            if points == "pose":
                if x["id"] != y["id"]:
                    continue
                pairs = [(u, v) for u, v in zip(x["k"], y["k"])
                         if min(u[2], v[2]) >= .5]
                if len(pairs) < 4:
                    continue
                # Subtract common translation so a pan isn't a dance move.
                delta = np.array([[u[0]-v[0], u[1]-v[1]] for u, v in pairs])
                best = max(best, float(np.percentile(np.linalg.norm(
                    delta - np.median(delta, axis=0), axis=1), 85)))
            elif points == "hand":
                if math.dist(x[0][:2], y[0][:2]) < radius:
                    nearest = min(b, key=lambda z: math.dist(x[0][:2], z[0][:2]))
                    best = max(best, math.dist(x[0][:2], nearest[0][:2]))
                    break
    return best


def signals(rows, shots):
    values = np.zeros((len(rows), len(LABELS)))
    start = 0
    cut = 0
    for i, r in enumerate(rows):
        while cut+1 < len(shots) and r["t"] >= shots[cut+1]["start"]:
            values[i, 0] = 10
            cut += 1
            start = i
        while start+1 < i and rows[start+1]["t"] <= r["t"]-.095:
            start += 1
        old = rows[start]
        if r["t"]-old["t"] < .045:
            continue
        for f in r["f"]:
            def distance(q):
                return math.hypot(q["x"]-f["x"], q["y"]-f["y"])
            g = min(old["f"], key=distance, default=None)
            if not g or distance(g) > .13:
                continue
            for k, v in f["b"].items():
                if k not in g["b"]:
                    continue
                if k.startswith("eyeLook"):
                    col, threshold = 1, .17
                elif k.startswith(("eyeBlink","jawOpen","mouth","brow","eyeWide")):
                    col, threshold = 2, .24
                else:
                    continue
                values[i,col] = max(values[i,col], abs(v-g["b"][k])/threshold)
        values[i,3] = change(r["p"],old["p"],"pose",0)/.037
        values[i,4] = change(r["h"],old["h"],"hand",.16)/.067
        if r["m"] and r["m"][3]>.4:
            values[i,5] = max(abs(x) for x in r["m"][:3]) / .016
    return values


def select(rows, shots, rate):
    ts = np.array([r["t"] for r in rows])
    scores = signals(rows, shots)
    chosen = {0,len(rows)-1}
    def sample(lo, hi, hz):
        freq=min(rate,hz)
        for t in np.arange(math.ceil(lo*freq),math.ceil(hi*freq))/freq:
            j = min(len(ts)-1, int(ts.searchsorted(t)))
            chosen.add(j-1 if j and t-ts[j-1] < ts[j]-t else j)
    sample(0, ts[-1], 5)
    events = []
    for col, label in enumerate(LABELS):
        prev = -1.
        for i in np.flatnonzero(scores[:,col]>=1):
            t = ts[i]
            if t-prev > .12:
                sample(max(0,t-.2),min(ts[-1],t+.21),15)
                prev = t
            if col==0:
                chosen.update([max(0,i-1),i])
        # Keep distinct peaks for prompts and review, including short events.
        peaks=[]
        for i in np.argsort(-scores[:,col]):
            if scores[i,col]<1 or len(peaks)>=20:
                break
            if all(abs(ts[i]-t)>.36 for t in peaks):
                peaks.append(ts[i])
                chosen.add(int(i))
                events.append((float(scores[i,col]),int(i),label))
    # Limit model input without dropping local tracks. Preserve full timeline.
    ranked = sorted(events,reverse=True)
    if len(chosen)>MAX_IMAGES:
        keep = {0,len(rows)-1}
        keep.update(i for _,i,_ in ranked[:80])
        rest=sorted(chosen-keep)
        keep.update(rest[k] for k in np.linspace(0,len(rest)-1,MAX_IMAGES-len(keep),dtype=int))
    else:
        keep = chosen
    key=[]
    for _,i,label in ranked:
        if i in keep and all(abs(ts[i]-x["at"])>.22 for x in key):
            key.append(dict(at=rows[i]["t"],label=label))
        if len(key)>=16:
            break
    return sorted(chosen), sorted(keep), sorted(key,key=lambda e:e["at"])


def build(folder):
    base=json.loads((folder/"base.json").read_text())
    motion=json.loads((folder/"motion.json").read_text())
    rows=motion["rows"]
    if not rows:
        raise ValueError("未取得动作时间戳")
    dense, indices, peaks=select(rows,base["shots"],motion["rate"])
    cap=cv.VideoCapture(str(folder/"preview.mp4"))
    w,h=(216,384) if base["height"]>base["width"] else (384,216)
    cols=4
    batch=[]
    pos=0
    files=[]
    # Decode in display order, using the same timestamp clock as motion.py.
    while pos<len(indices) and cap.grab():
        t=rows[indices[pos]]["t"]
        if cap.get(cv.CAP_PROP_POS_MSEC)/1000 + .001 < t:
            continue
        ok,img=cap.retrieve()
        if not ok:
            raise ValueError("帧读取失败")
        s=min(w/img.shape[1],h/img.shape[0])
        thumb=cv.resize(img,None,fx=s,fy=s,interpolation=cv.INTER_AREA)
        tile=np.full((h+24,w,3),20,np.uint8)
        y,x=(h-len(thumb))//2,(w-thumb.shape[1])//2
        tile[y:y+len(thumb),x:x+thumb.shape[1]]=thumb
        cv.putText(tile,f"{t:.3f}s",(6,h+17),cv.FONT_HERSHEY_SIMPLEX,.52,(255,255,255),1,cv.LINE_AA)
        batch.append(tile)
        pos+=1
        if len(batch)==16 or pos==len(indices):
            while len(batch)%cols:
                batch.append(np.zeros_like(tile))
            name=f"adaptive-{len(files):02}.jpg"
            if not cv.imwrite(str(folder/name), np.vstack([np.hstack(batch[j:j+cols]) for j in range(0,len(batch),cols)])):
                raise OSError("分镜拼图写入失败")
            files.append(name)
            batch=[]
    cap.release()
    if pos!=len(indices):
        raise ValueError("抽帧时间戳与预览不符")
    data=dict(rate=motion["rate"],tracked=len(rows),candidates=len(dense),
              times=[rows[i]["t"] for i in indices],peaks=peaks,files=files)
    tmp=folder/"adaptive.tmp"
    tmp.write_text(json.dumps(data,ensure_ascii=False))
    tmp.replace(folder/"adaptive.json")


if __name__=="__main__":
    build(Path(sys.argv[1]))
