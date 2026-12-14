from pathlib import Path
import sys, json, zipfile, subprocess, tempfile

folder = Path(sys.argv[1])
version = int(sys.argv[2])
revision = json.loads((folder / "revisions.json").read_text())[version - 1]
base = json.loads((folder / "base.json").read_text())
seq = int(sys.argv[3])
board = json.loads((folder / f"approved-{version}-{seq}.json").read_text())
assert board.get("confirmed") and all(f.get("approved") for f in board["frames"])
direction = board.get("direction") or {}
spans = []
start = 0
while start < base["duration"] - 0.0001:
    end = min(start + 14.95, base["duration"])
    if base["duration"] > start + 15:
        candidates = [
            s["start"] for s in base["shots"] if start + 4 < s["start"] <= end
        ]
        if candidates:
            end = max(candidates)
        elif base["duration"] - end < 4:
            end = base["duration"] - 4
    else:
        end = base["duration"]
    spans.append((start, end))
    start = end
with tempfile.TemporaryDirectory(dir=folder) as td:
    dest = Path(td) / "flow.zip"
    with zipfile.ZipFile(dest, "w") as z:
        z.writestr(
            "Flow.txt",
            (direction.get("plan") or revision["text"])
            + "\n\n原片时间（秒）\n"
            + "\n".join(
                f"input-{i + 1:02}.mp4   {s:.3f} - {e:.3f} 秒，建议参考图 " +
                "、".join(f"{k+1:02}" for k in sorted(range(len(board["frames"])),
                    key=lambda k: (k != board.get("anchor"), not s <= board["frames"][k]["at"] < e,
                                   abs(board["frames"][k]["at"] - (s+e)/2)))[:3]) for i, (s, e) in enumerate(spans)
            )
            + "\n分段仅用于上传，需核验衔接、音画同步与原切点。原声保留在原片。",
        )
        z.write(folder / "base.json", "analysis.json")
        anchor = board.get("anchor", -1)
        if 0 <= anchor < len(board["frames"]):
            ref = board["frames"][anchor]
            portrait = folder / ref["images"][ref["selected"]]["file"]
            z.write(portrait, "approved/character" + portrait.suffix)
            files = [f["images"][f["selected"]]["file"] for f in board["frames"]]
            check = next((c for c in reversed(board.get("checks", []))
                          if c["files"] == files and c["anchor"] == anchor), None)
            z.writestr("approved/continuity.json", json.dumps(
                {"anchorFrame": anchor + 1, "files": files, "review": check}, ensure_ascii=False))
        for idx, frame in enumerate(board["frames"], 1):
            img = folder / frame["images"][frame.get("selected", -1)]["file"]
            z.write(img, f"approved/{idx:02}-{frame['at']:.3f}s{img.suffix}")
        z.writestr(
            "approved/frames.json",
            json.dumps(
                [
                    {
                        "at": f["at"],
                        "label": f["label"],
                        "note": f["images"][f.get("selected", -1)].get("note", ""),
                    }
                    for f in board["frames"]
                ],
                ensure_ascii=False,
            ),
        )
        for i, (s, e) in enumerate(spans):
            f = Path(td) / f"input-{i + 1:02}.mp4"
            subprocess.run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-ss",
                    str(s),
                    "-i",
                    str(folder / "original"),
                    "-t",
                    str(e - s),
                    "-an",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-vf",
                    "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                    "-crf",
                    "16",
                    "-preset",
                    "veryfast",
                    "-movflags",
                    "+faststart",
                    str(f),
                ],
                check=True,
            )
            z.write(f, f.name)
        for n, ref in enumerate(direction.get("refs", revision.get("refs", []))):
            z.write(folder / ref, f"role-{n + 1:02}" + Path(ref).suffix)
        if direction.get("hero"):
            portrait = Path(__file__).parent / "portraits" / (Path(direction["hero"]).name + ".png")
            z.write(portrait, "character-reference.png")
    dest.replace(folder / f"flow-{version}-{seq}.zip")
