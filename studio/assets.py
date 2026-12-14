"""Install external models locally. No project data is used in these requests."""
import argparse
import hashlib
import os
import platform
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / ".data/studio"
MP = "https://storage.googleapis.com/mediapipe-models/"
MM = "https://download.openmmlab.com/mmpose/v1/projects/"
ASSETS = [
    ("models/face_landmarker.task", MP+"face_landmarker/face_landmarker/float16/1/face_landmarker.task"),
    ("models/hand_landmarker.task", MP+"hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"),
    ("models/pose_landmarker.task", MP+"pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"),
    ("models/yolo/end2end.onnx", MM+"rtmposev1/onnx_sdk/yolox_tiny_8xb8-300e_humanart-6f3252f9.zip"),
    ("models/rtmw/end2end.onnx", MM+"rtmw/onnx_sdk/rtmw-dw-l-m_simcc-cocktail14_270e-256x192_20231122.zip"),
]
CLI = ("omni/omniget-cli", "https://github.com/OpenSelena/libreget/releases/download/v0.16.6/omniget-cli-0.16.6-aarch64-apple-darwin.tar.gz")
SAM = ("models/sam2.1_hiera_tiny.pt", "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt")
HASHES = {
    "models/hand_landmarker.task": "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
    "models/face_landmarker.task": "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
    "models/pose_landmarker.task": "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
    "models/rtmw/end2end.onnx": "68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76",
    "models/yolo/end2end.onnx": "ceb11c07298f95c50d7c5abeb906d03340c85f23aa79e3e66966e7fb6c307250",
    "models/sam2.1_hiera_tiny.pt": "7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69",
    "omni/cli.tar.gz": "5ce2d0d80d03b9dc4d2c43072c713c0fbf4312c7fde6ee3d2e276328f69787f3",
    "omni/omniget-cli": "ad997c9d5a3b800283326154c84ac4d8bb37c8b0024ae37da87c806cb4cd25de"
}


def digest(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def install(name, url):
    target = ROOT / name
    expected = HASHES[name]
    if target.is_file() and digest(target) == expected:
        return
    print("Downloading", name, flush=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        archive = Path(tmp) / "download"
        output = Path(tmp) / "asset"
        subprocess.run(["curl", "--proto", "=https", "-fsSL", "--retry", "2",
                        "--connect-timeout", "20", "--max-time", "600", "-o", str(archive), url], check=True)
        if url.endswith(".zip"):
            with zipfile.ZipFile(archive) as z:
                member, = [p for p in z.namelist() if Path(p).name == "end2end.onnx"]
                with z.open(member) as src, output.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
        elif url.endswith(".tar.gz"):
            if digest(archive) != HASHES["omni/cli.tar.gz"]:
                raise ValueError("OmniGet archive checksum mismatch")
            with tarfile.open(archive) as t, t.extractfile("omniget-cli") as src, output.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            output.chmod(0o755)
        else:
            output = archive
        if digest(output) != expected:
            raise ValueError(f"Unexpected SHA256 for {name}. Check the upstream asset before installing.")
        os.replace(output, target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--omni", action="store_true")
    parser.add_argument("--sam", action="store_true")
    args = parser.parse_args()
    for item in ASSETS:
        install(*item)
    if args.omni:
        if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
            raise SystemExit("Set OMNIGET_BIN to your platform's OmniGet executable instead.")
        install(*CLI)
    if args.sam:
        install(*SAM)
