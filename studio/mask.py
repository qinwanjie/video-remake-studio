import cv2 as cv, numpy as np, sys, torch
from pathlib import Path
from sam2.build_sam import build_sam2
from sam2.sam2_image_predictor import SAM2ImagePredictor

base = Path(__file__).resolve().parents[1] / ".data/studio/models"
folder = Path(sys.argv[1])
t, x, y = map(float, sys.argv[2:5])
cap = cv.VideoCapture(str(folder / "preview.mp4"))
cap.set(cv.CAP_PROP_POS_MSEC, t * 1000)
ok, img = cap.read()
torch.set_num_threads(4)
model = build_sam2(
    "configs/sam2.1/sam2.1_hiera_t.yaml",
    str(base / "sam2.1_hiera_tiny.pt"),
    device="cpu",
)
pred = SAM2ImagePredictor(model)
with torch.inference_mode():
    pred.set_image(cv.cvtColor(img, cv.COLOR_BGR2RGB))
    masks, scores, _ = pred.predict(
        point_coords=np.array([[img.shape[1] * x, img.shape[0] * y]]),
        point_labels=np.array([1]),
    )
    m = masks[scores.argmax()].astype(bool)
    img[~m] = (img[~m] * 0.23).astype(np.uint8)
    cv.drawContours(
        img,
        cv.findContours(m.astype(np.uint8), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)[
            0
        ],
        -1,
        (130, 255, 150),
        2,
    )
    cv.imwrite(str(folder / sys.argv[5]), img)
