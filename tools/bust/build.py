"""Rebuilds the 3D portrait from the photo, step by step.

    python -m venv .venv
    .venv/Scripts/pip install -r tools/bust/requirements.txt
    .venv/Scripts/python tools/bust/build.py path/to/photo.jpg

`--from hair` starts at that step and keeps the results of the ones before it. The models are downloaded once (about
900 MB). Everything lands in tools/bust/.work, which is not part of the repository: `views` holds a picture of every
step to look at, and the last step writes the three files bust.json, bust.webp and bust-relief.webp to src/assets.

The steps hold numbers that were read off this one photo: the outline of the glasses, the neckline, places to retouch.
A new photo needs new ones, in masks.py, retouch.py, cloth.py and bake_head.py.
"""

import argparse
import shutil
import subprocess
import sys
import time
import urllib.request

from common import HERE, MODELS, PHOTO, STEPS, VIEWS

GNM = "https://huggingface.co/google/gnm-v4/resolve/main/v4_0"
GLR = "https://huggingface.co/google/glr-v4/resolve/main/v4_0/tflite/glr_head_small"
HUB = "https://huggingface.co"
FILES = {
    "gnm_head.npz": f"{GNM}/gnm_head.npz",
    "gnm_openxr_head.npz": f"{GNM}/gnm_openxr_head.npz",
    "glr_small.json": f"{GLR}/metadata.json",
    "glr_small.tflite": f"{GLR}/model.tflite",
    "david_normal_b.onnx": (
        "https://facesyntheticspubwedata.z6.web.core.windows.net/iccv-2025/models/normal-model-vitb16_384.onnx"
    ),
    "modnet.onnx": f"{HUB}/Xenova/modnet/resolve/main/onnx/model.onnx",
    "lama_fp32.onnx": f"{HUB}/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
    "realesrgan_x4.onnx": f"{HUB}/AXERA-TECH/Real-ESRGAN/resolve/main/onnx/realesrgan-x4.onnx",
}
ORDER = [
    "landmarks",
    "fit",
    "normals",
    "cut_out",
    "masks",
    "refine_head",
    "outline",
    "hairline",
    "hair",
    "cloth",
    "torso",
    "lowpoly",
    "retouch",
    "upscale",
    "albedo",
    "hair_flow",
    "bake_head",
    "bake_hair",
    "bake_cloth",
    "occlusion",
    "export",
]


def download():
    for name, address in FILES.items():
        target = MODELS / name
        if target.exists():
            continue
        print(f"downloading {name}", flush=True)
        part = target.with_suffix(".part")
        urllib.request.urlretrieve(address, part)
        part.rename(target)


def main():
    command = argparse.ArgumentParser(description="Rebuilds the 3D portrait from the photo.")
    command.add_argument(
        "photo", nargs="?", help="1024 x 1024 pixels, head and shoulders from the front, plain light wall"
    )
    command.add_argument("--from", dest="first", choices=ORDER, default=ORDER[0], help="step to start with")
    options = command.parse_args()
    for folder in (MODELS, STEPS, VIEWS):
        folder.mkdir(parents=True, exist_ok=True)
    if options.photo:
        shutil.copyfile(options.photo, PHOTO)
    if not PHOTO.exists():
        command.error("the first run needs the photo")
    download()
    for name in ORDER[ORDER.index(options.first) :]:
        started = time.time()
        print(f"--- {name}", flush=True)
        subprocess.run([sys.executable, str(HERE / f"{name}.py")], check=True)
        print(f"    {time.time() - started:.0f} s", flush=True)


if __name__ == "__main__":
    main()
