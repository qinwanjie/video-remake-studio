import sys, os, json, math
from pathlib import Path
import cv2 as cv
import numpy as np
import mediapipe as mp
from scipy.optimize import linear_sum_assignment
from rtmlib import Wholebody

home = Path(__file__).resolve().parents[1] / ".data/studio"
models = home / "models"
os.chdir(sys.argv[1])


def save(name, data):
    p = Path(name + ".tmp")
    p.write_text(
        json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    )
    p.replace(name)


base = json.load(open("base.json"))
length = base["duration"]
rate = min(
    base["fps"], float(sys.argv[2]) if len(sys.argv) > 2 else (8 if length < 40 else 4)
)
v = mp.tasks.vision


def create(mode, name, **options):
    arg = mp.tasks.BaseOptions(
        model_asset_path=str(models / (name + "_landmarker.task"))
    )
    return getattr(v, mode + "Landmarker").create_from_options(
        getattr(v, mode + "LandmarkerOptions")(base_options=arg, **options)
    )


face = create(
    "Face",
    "face",
    num_faces=6,
    output_face_blendshapes=True,
    min_face_detection_confidence=0.4,
)
hand = create("Hand", "hand", num_hands=6)
pose = create("Pose", "pose", num_poses=6, min_pose_detection_confidence=0.4)
whole = Wholebody(
    det=str(models / "yolo/end2end.onnx"),
    pose=str(models / "rtmw/end2end.onnx"),
    det_input_size=(416, 416),
    pose_input_size=(192, 256),
)


def pts(land):
    return [
        [
            round(l.x, 4),
            round(l.y, 4),
            round(l.visibility if l.visibility != None else 1, 2),
        ]
        for l in land
    ]


rows = []
prev = None
tracks = {}
uid = 0
cap = cv.VideoCapture("preview.mp4")
nextTime = 0
last = -1
cut = 0
detail = open("landmarks.ndjson", "w")
while True:
    ok, img = cap.read()
    if not ok:
        break
    t = round(cap.get(cv.CAP_PROP_POS_MSEC) / 1000, 4)
    if rate < base["fps"] and t + 0.001 < nextTime:
        continue
    nextTime += 1 / rate
    if int(t) != last:
        last = int(t)
        save(
            "progress.json",
            dict(
                title="跟踪人物、手势与面部变化",
                percent=min(92, int(32 + 60 * t / length)),
            ),
        )
    if t >= base["shots"][cut]["end"] and cut + 1 < len(base["shots"]):
        while cut + 1 < len(base["shots"]) and t >= base["shots"][cut]["end"]:
            cut += 1
        tracks = {}
        prev = None
    h, w = img.shape[:2]
    gray = cv.resize(cv.cvtColor(img, cv.COLOR_BGR2GRAY), (320, 180))
    motion = None
    if prev is not None:
        a = cv.goodFeaturesToTrack(prev, 150, 0.02, 7)
        if a is not None and len(a) > 6:
            b, status, _ = cv.calcOpticalFlowPyrLK(prev, gray, a, None)
            keep = status.ravel() == 1
            if keep.sum() >= 6:
                mat, inliers = cv.estimateAffinePartial2D(a[keep], b[keep])
                if mat is not None and inliers.sum() >= 6:
                    motion = [
                        round(float(x), 3)
                        for x in [
                            mat[0, 2] / 320,
                            mat[1, 2] / 180,
                            np.linalg.norm(mat[0, :2]) - 1,
                            inliers.mean(),
                        ]
                    ]
    prev = gray
    inp = mp.Image(
        image_format=mp.ImageFormat.SRGB, data=cv.cvtColor(img, cv.COLOR_BGR2RGB)
    )
    faces = face.detect(inp)
    hands = hand.detect(inp)
    fs = []
    for landmarks, blend in zip(faces.face_landmarks, faces.face_blendshapes):
        fs.append(
            dict(
                x=round(landmarks[1].x, 3),
                y=round(landmarks[1].y, 3),
                b={c.category_name: round(c.score, 3) for c in blend},
            )
        )
    bodies = []
    raw = []
    boxes = whole.det_model(img)
    if len(boxes):
        keys, scores = whole.pose_model(img, bboxes=boxes[:8])
        for k, s in zip(keys, scores):
            if (s[:13] > 0.33).sum() < 4:
                continue
            arr = np.c_[k / [w, h], s].round(4).tolist()
            raw.append(arr)
            bodies.append(arr[:17])
    if not bodies:
        landmarks = pose.detect(inp).pose_landmarks
        for l in landmarks:
            arr = pts(l)
            indices = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
            # MediaPipe visibility is a logit on some builds
            converted = [arr[i][:2] + [min(1, max(0, arr[i][2]))] for i in indices]
            if sum(p[2] > 0.35 for p in converted) >= 4:
                bodies.append(converted)
                raw.append(arr)
    # Global face detection loses small faces in wide shots. Recheck body crops.
    extra = []
    for k in bodies[:6]:
        nose = k[0]
        if nose[2] < 0.33:
            continue
        x, y = int(nose[0] * w), int(nose[1] * h)
        side = int(max(48, min(0.27 * w, abs(k[5][0] - k[6][0]) * w * 0.82)))
        if any(
            abs(f["x"] * w - x) < side * 0.65 and abs(f["y"] * h - y) < side * 0.65
            for f in fs
        ):
            continue
        x0, y0 = max(0, x - side), max(0, y - side)
        crop = img[y0 : y + side, x0 : x + side]
        if min(crop.shape[:2]) < 45:
            continue
        result = face.detect(
            mp.Image(
                image_format=mp.ImageFormat.SRGB,
                data=cv.cvtColor(crop, cv.COLOR_BGR2RGB),
            )
        )
        for l, blend in zip(result.face_landmarks, result.face_blendshapes):
            ax, ay = (
                (l[1].x * crop.shape[1] + x0) / w,
                (l[1].y * crop.shape[0] + y0) / h,
            )
            if abs(ax * w - x) > side * 0.55 or abs(ay * h - y) > side * 0.55:
                continue
            extra.append(
                [
                    [
                        round((q.x * crop.shape[1] + x0) / w, 4),
                        round((q.y * crop.shape[0] + y0) / h, 4),
                        1,
                    ]
                    for q in l
                ]
            )
            fs.append(
                dict(
                    x=round(ax, 3),
                    y=round(ay, 3),
                    b={c.category_name: round(c.score, 3) for c in blend},
                )
            )
            break
    coords = [np.mean([p[:2] for p in k[:13] if p[2] > 0.33], axis=0) for k in bodies]
    tracks = {i: r for i, r in tracks.items() if t - r[1] < 0.65}
    ids = {}
    old = list(tracks)
    if old and coords:
        cost = np.array(
            [[np.linalg.norm(c - tracks[i][0]) for i in old] for c in coords]
        )
        for i, j in zip(*linear_sum_assignment(cost)):
            if cost[i, j] < 0.22:
                ids[i] = old[j]
    people = []
    for i, c in enumerate(coords):
        if i not in ids:
            uid += 1
            ids[i] = uid
        tracks[ids[i]] = (c, t)
        people.append(dict(id=ids[i], k=np.round(bodies[i], 3).tolist()))
    row = dict(t=t, p=people, f=fs, h=[pts(l) for l in hands.hand_landmarks], m=motion)
    rows.append(row)
    print(
        json.dumps(
            dict(**row, full=raw, face=[pts(f) for f in faces.face_landmarks] + extra),
            separators=(",", ":"),
        ),
        file=detail,
    )
detail.close()
save("motion.json", dict(rate=round(rate, 2), rows=rows))
save("progress.json", dict(percent=96, title="整理原片档案与方案"))
