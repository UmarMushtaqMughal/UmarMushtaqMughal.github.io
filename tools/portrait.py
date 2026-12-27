"""Turn a front-facing photo into the site's two flat pictures. The 3D bust is a separate model.

    python -m venv .venv
    .venv/Scripts/pip install onnxruntime pillow numpy scipy opencv-python-headless
    .venv/Scripts/python tools/portrait.py path/to/photo.jpg

Steps: cut the person out (MODNet), remove the wall light mixed into the edge pixels,
then write two files to src/assets:

    portrait.webp        colour + transparency, for the text version
    portrait-etch.json   1-bit version engraved on the finished chip

The model is Apache-2.0 and is downloaded once into tools/.models (about 25 MB).
The photo should have a plain, light background and show head and shoulders.
"""
from __future__ import annotations

import base64
import json
import sys
import urllib.request
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent
MODELS = ROOT / ".models"
ASSETS = ROOT.parent / "src" / "assets"
MODEL_URL = "https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx"

TEXTURE_MAX = 860         # longest texture side in pixels
ETCH_WIDTH = 120          # 1-bit engraving width in pixels


def matting_model() -> ort.InferenceSession:
    path = MODELS / "modnet.onnx"
    if not path.exists():
        MODELS.mkdir(parents=True, exist_ok=True)
        print("downloading MODNet")
        urllib.request.urlretrieve(MODEL_URL, path)
    return ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])


def smoothstep(low: float, high: float, value: np.ndarray) -> np.ndarray:
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def square_resize(array: np.ndarray, size: int) -> np.ndarray:
    method = cv2.INTER_AREA if size < array.shape[0] else cv2.INTER_CUBIC
    return cv2.resize(array, (size, size), interpolation=method)


def matte(image: np.ndarray) -> np.ndarray:
    net = matting_model()
    tensor = (square_resize(image, 1024) * 2 - 1).transpose(2, 0, 1)[None].astype(np.float32)
    prediction = net.run(None, {net.get_inputs()[0].name: tensor})[0][0, 0]
    return cv2.resize(prediction, image.shape[1::-1], interpolation=cv2.INTER_CUBIC).clip(0, 1)


def cut_out(image: np.ndarray, soft: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Solve C = a*F + (1-a)*B at the edge so no wall light remains in hair and shoulders."""
    is_wall = (cv2.dilate(soft, np.ones((25, 25))) < 0.02).astype(np.float32)
    weight = cv2.GaussianBlur(is_wall, (0, 0), 40) + 1e-5
    wall = cv2.GaussianBlur(image * is_wall[..., None], (0, 0), 40) / weight[..., None]

    certain = ndimage.binary_erosion(soft > 0.97, iterations=7)
    _, nearest = ndimage.distance_transform_edt(~certain, return_indices=True)
    smooth = cv2.bilateralFilter(image, 7, 0.12, 4)
    carried = cv2.GaussianBlur(smooth[nearest[0], nearest[1]], (0, 0), 2.0)
    carried = np.where(certain[..., None], image, carried)

    delta = carried - wall
    contrast = np.sqrt((delta**2).sum(-1))
    unmixed = ((image - wall) * delta).sum(-1) / np.maximum(contrast**2, 1e-4)
    unmixed = smoothstep(0.06, 0.94, np.clip(unmixed, 0, 1))
    near = ndimage.distance_transform_edt(~(soft > 0.5)) < 26
    trust = smoothstep(0.30, 0.50, contrast) * near
    alpha = np.where(certain, 1.0, trust * unmixed + (1 - trust) * smoothstep(0.42, 0.82, soft))
    alpha[~near] = 0

    labels, count = ndimage.label(alpha > 0.15)
    if count > 1:
        sizes = ndimage.sum(np.ones_like(alpha), labels, range(1, count + 1))
        person = labels == 1 + int(np.argmax(sizes))
        alpha = alpha * ndimage.binary_dilation(person, iterations=3)

    recovered = (image - (1 - alpha[..., None]) * wall) / np.maximum(alpha[..., None], 0.08)
    keep = smoothstep(0.45, 0.98, alpha)[..., None]
    colour = np.where(certain[..., None], image, recovered.clip(0, 1) * keep + carried * (1 - keep))
    return colour, alpha


def grade(colour: np.ndarray) -> np.ndarray:
    """A light touch only: a little contrast and a slightly cooler white balance."""
    balanced = colour * np.array([0.985, 1.0, 1.02], np.float32)
    curved = balanced + 0.10 * (balanced - 0.5) * (1 - np.abs(2 * balanced - 1))
    return curved.clip(0, 1)


def etch(colour: np.ndarray, alpha: np.ndarray, box: tuple[int, int, int, int]) -> dict:
    """Atkinson dither to 1 bit, the way a laser engraves a photo."""
    x0, y0, x1, y1 = box
    grey = (colour[y0:y1, x0:x1] @ np.array([0.30, 0.59, 0.11], np.float32)).astype(np.float32)
    cover = alpha[y0:y1, x0:x1]
    size = (ETCH_WIDTH, round(ETCH_WIDTH * (y1 - y0) / (x1 - x0)))
    grey = cv2.resize(grey, size, interpolation=cv2.INTER_AREA)
    cover = cv2.resize(cover, size, interpolation=cv2.INTER_AREA)
    local = cv2.GaussianBlur(grey, (0, 0), 9)
    grey = (grey + 0.75 * (grey - local)).clip(0, 1)
    low, high = np.percentile(grey[cover > 0.9], (3, 97))
    grey = ((grey - low) / (high - low)).clip(0, 1) ** 1.05
    grey[cover < 0.5] = 0

    work = np.pad(grey, 2)
    bits = np.zeros_like(work, np.uint8)
    for row in range(2, work.shape[0] - 2):
        for col in range(2, work.shape[1] - 2):
            bits[row, col] = work[row, col] > 0.5
            error = (work[row, col] - bits[row, col]) / 8
            for dr, dc in ((0, 1), (0, 2), (1, -1), (1, 0), (1, 1), (2, 0)):
                work[row + dr, col + dc] += error
    bits = bits[2:-2, 2:-2]
    bits[cover < 0.5] = 0
    return {
        "width": size[0],
        "height": size[1],
        "bits": base64.b64encode(np.packbits(bits.ravel()).tobytes()).decode(),
    }


def main() -> None:
    photo = Image.open(sys.argv[1]).convert("RGB")
    image = np.asarray(photo).astype(np.float32) / 255.0
    soft = matte(image)
    colour, alpha = cut_out(image, soft)
    colour = grade(colour)

    rows, cols = np.where(alpha > 0.05)
    x0, x1 = max(cols.min() - 6, 0), min(cols.max() + 7, image.shape[1])
    y0, y1 = max(rows.min() - 6, 0), image.shape[0]
    crop = np.s_[y0:y1, x0:x1]
    crop_width, crop_height = x1 - x0, y1 - y0

    ASSETS.mkdir(parents=True, exist_ok=True)
    scale = min(1.0, TEXTURE_MAX / max(crop_width, crop_height))
    rgba = (np.dstack([colour, alpha])[crop] * 255).round().astype(np.uint8)
    texture = Image.fromarray(rgba, "RGBA")
    if scale < 1:
        texture = texture.resize((round(crop_width * scale), round(crop_height * scale)), Image.LANCZOS)
    texture.save(ASSETS / "portrait.webp", quality=84, alpha_quality=92, method=6, exact=True)

    head = int(alpha[y0 : y0 + 330].sum(1).max())
    centre = int(np.average(np.arange(alpha.shape[1]), weights=alpha[y0 : y0 + 330].sum(0)))
    half = round(head * 0.95)
    bottom = min(y0 + round(half * 2 * 1.18), image.shape[0])
    engraving = etch(colour, alpha, (centre - half, y0 - 6, centre + half, bottom))
    (ASSETS / "portrait-etch.json").write_text(json.dumps(engraving))

    for name in ("portrait.webp", "portrait-etch.json"):
        print(f"{name:<22} {(ASSETS / name).stat().st_size / 1024:7.1f} KB")
    print("texture", texture.size, "etch", engraving["width"], engraving["height"])


if __name__ == "__main__":
    main()
