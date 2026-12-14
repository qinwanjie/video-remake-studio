import sys, json, subprocess as sp, re, math, os, hashlib
from pathlib import Path
import numpy as np
import cv2 as cv

home = Path(__file__).resolve().parents[1] / ".data/studio"
models = home / "models"
os.chdir(sys.argv[1])


def dump(path, data):
    tmp = Path(path + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False))
    tmp.replace(path)


def log(percent, title):
    dump("progress.json", dict(percent=percent, title=title))


def run(*args):
    return sp.check_output(args)


def ff(*args):
    return run("ffmpeg", "-nostdin", "-loglevel", "error", "-y", *args)


def frame(t):
    cap.set(cv.CAP_PROP_POS_MSEC, t * 1000)
    ok, img = cap.read()
    if not ok:
        cap.set(cv.CAP_PROP_POS_FRAMES, 0)
        img = cap.read()[1]
    return img


def tile(pic, w, h):
    s = min(w / pic.shape[1], h / pic.shape[0])
    small = cv.resize(pic, (round(pic.shape[1] * s), round(pic.shape[0] * s)))
    out = np.full((h, w, 3), 24, np.uint8)
    y, x = (h - len(small)) // 2, (w - small.shape[1]) // 2
    out[y : y + len(small), x : x + small.shape[1]] = small
    return out


log(6, "读取原片与时间戳")
info = json.loads(
    run(
        "ffprobe",
        "-v",
        "error",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        "original",
    )
)
video = next(s for s in info["streams"] if s["codec_type"] == "video")
duration = float(video.get("duration", info["format"]["duration"]))
if not 0 < duration <= 180:
    raise ValueError("请使用 3 分钟内的片段")
a, b = map(int, video["avg_frame_rate"].split("/"))
fps = a / b
sound = any(s["codec_type"] == "audio" for s in info["streams"])
log(10, "生成浏览器预览")
ff(
    "-i",
    "original",
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-vf",
    "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-g",
    "30",
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "preview.mp4",
)
p = sp.run(
    [
        "ffmpeg",
        "-nostdin",
        "-i",
        "original",
        "-vf",
        "scale=320:-2,select='gt(scene,0.28)',showinfo",
        "-an",
        "-f",
        "null",
        "-",
    ],
    capture_output=True,
    text=True,
    check=True,
)
cuts = [0]
for t in map(float, re.findall(r"pts_time:([\d.]+)", p.stderr)):
    if t > cuts[-1] + 0.10 and t < duration - 0.1:
        cuts.append(t)
cuts.append(duration)
cap = cv.VideoCapture("preview.mp4")
shots = []
for i, (s, e) in enumerate(zip(cuts, cuts[1:])):
    t = (s + e) / 2
    img = frame(t)
    cv.imwrite("shot%d.jpg" % i, tile(img, 320, 180))
    shots.append(dict(start=s, end=e, at=round(t, 3)))
log(17, "提取镜头与画面文字")
times = sorted(
    set(
        round(t, 2)
        for t in [
            *np.arange(0.1, duration, max(1, duration / 35)),
            *[s["at"] for s in shots[:45]],
        ]
        if t < duration
    )
) or [0]
sheets = []
for i, t in enumerate(times):
    img = frame(t)
    cv.imwrite(f"frame-{i}.jpg", img)
    thumb = tile(img, 320, 210)
    cv.putText(
        thumb, f"{t:.2f}s", (5, 20), cv.FONT_HERSHEY_SIMPLEX, 0.55, (0, 230, 255), 2
    )
    sheets.append(thumb)
for j in range(0, len(sheets), 12):
    tiles = sheets[j : j + 12]
    while len(tiles) % 3:
        tiles.append(np.zeros_like(thumb))
    cv.imwrite(
        f"sheet{j // 12}.jpg",
        np.vstack([np.hstack(tiles[i : i + 3]) for i in range(0, len(tiles), 3)]),
    )
warnings = []
try:
    ocr = [
        dict(at=times[v["index"]], text=v["text"])
        for v in json.loads(run(str(home / "ocr"), ".", str(len(times))))
    ]
except Exception:
    ocr = []
    warnings.append("画面文字识别失败")
wave = []
speech = []
if sound:
    log(23, "分析音轨与 Whisper 转写")
    samples = np.frombuffer(
        ff("-i", "preview.mp4", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"),
        np.float32,
    )
    levels = np.array([np.std(q) for q in np.array_split(samples, 240)])
    wave = (levels / max(float(levels.max()), 0.00001)).round(3).tolist()
    try:
        import mlx_whisper

        weights = next(
            (
                Path.home()
                / ".cache/huggingface/hub/models--mlx-community--whisper-large-v3-turbo/snapshots"
            ).glob("*/weights.safetensors")
        ).parent
        asr = mlx_whisper.transcribe(
            samples,
            path_or_hf_repo=str(weights),
            word_timestamps=True,
            condition_on_previous_text=False,
            temperature=0.0,
        )
        for s in asr["segments"]:
            speech.append(
                dict(
                    at=s["start"],
                    end=s["end"],
                    text=s["text"],
                    words=[
                        dict(at=w["start"], end=w["end"], text=w["word"])
                        for w in s.get("words", [])
                    ],
                )
            )
    except Exception as e:
        warnings.append("转写失败")
        print(repr(e))
with open("original", "rb") as f:
    digest = hashlib.file_digest(f, "sha256").hexdigest()
base = dict(
    duration=duration,
    fps=round(fps, 3),
    width=video["width"],
    height=video["height"],
    shots=shots,
    ocr=ocr,
    wave=wave,
    speech=speech,
    warnings=warnings,
    hash=digest,
)
dump("base.json", base)
