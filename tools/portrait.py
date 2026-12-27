"""Turn a front-facing photo into the site's 3D portrait.

    python -m venv .venv
    .venv/Scripts/pip install onnxruntime pillow numpy scipy opencv-python-headless
    .venv/Scripts/python tools/portrait.py path/to/photo.jpg

Steps: cut the person out (MODNet), remove the wall light mixed into the edge pixels,
estimate depth (Depth Anything V2 small), then write three files to src/assets:

    portrait.webp        colour + transparency
    portrait-relief.json depth grid that src/stage/portrait.js turns into a mesh
    portrait-etch.json   1-bit version engraved on the finished chip

Both models are Apache-2.0 and are downloaded once into tools/.models (about 120 MB).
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
MODEL_URLS = {
    "modnet.onnx": "https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx",
    "depth_anything_v2_small.onnx": (
        "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx"
    ),
}

GRID_WIDTH = 132          # vertices across the relief
TEXTURE_MAX = 860         # longest texture side in pixels
ETCH_WIDTH = 120          # 1-bit engraving width in pixels


def model(name: str) -> ort.InferenceSession:
    path = MODELS / name
    if not path.exists():
        MODELS.mkdir(parents=True, exist_ok=True)
        print(f"downloading {name}")
        urllib.request.urlretrieve(MODEL_URLS[name], path)
    return ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])


def smoothstep(low: float, high: float, value: np.ndarray) -> np.ndarray:
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def square_resize(array: np.ndarray, size: int) -> np.ndarray:
    method = cv2.INTER_AREA if size < array.shape[0] else cv2.INTER_CUBIC
    return cv2.resize(array, (size, size), interpolation=method)


def matte(image: np.ndarray) -> np.ndarray:
    net = model("modnet.onnx")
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


def depth(image: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    net = model("depth_anything_v2_small.onnx")
    mean = np.array([0.485, 0.456, 0.406], np.float32)
    std = np.array([0.229, 0.224, 0.225], np.float32)
    layers = []
    for size in (518, 1022):
        tensor = ((square_resize(image, size) - mean) / std).transpose(2, 0, 1)[None]
        raw = np.squeeze(net.run(None, {net.get_inputs()[0].name: tensor.astype(np.float32)})[0])
        big = cv2.resize(raw, image.shape[1::-1], interpolation=cv2.INTER_CUBIC)
        inside = big[alpha > 0.9]
        layers.append((big - np.median(inside)) / (np.percentile(inside, 95) - np.percentile(inside, 5)))
    merged = layers[0] * 0.35 + layers[1] * 0.65

    # The net drops to wall depth at the outline. Carry the interior outward instead.
    solid = ndimage.binary_erosion(alpha > 0.9, iterations=5)
    _, nearest = ndimage.distance_transform_edt(~solid, return_indices=True)
    return cv2.GaussianBlur(merged[nearest[0], nearest[1]].astype(np.float32), (0, 0), 2.2)


def flatten_chest(z: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """A close camera makes the chest swell toward the lens. Level it with the chin."""
    rows = np.arange(z.shape[0], dtype=np.float32)
    height = np.array([np.average(z[r], weights=alpha[r] + 1e-6) for r in range(z.shape[0])])
    widths = alpha.sum(1)
    top = int(np.argmax(widths > 20))
    head_width = widths[top : top + 260].max()
    shoulders = int(np.argmax(widths > head_width * 1.35))
    reference = float(np.median(height[top + 60 : shoulders]))
    excess = np.where(rows > shoulders - 30, np.maximum(height - reference, 0), 0)
    excess = ndimage.gaussian_filter1d(excess, 30) * 0.9
    return z - excess[:, None].astype(np.float32)


def encode_grid(values: np.ndarray, mask: np.ndarray) -> str:
    """Quantise to 10 bits, predict each cell from its neighbours, store residuals as int16."""
    quantised = np.round(values * 1023).astype(np.int32)
    residual = quantised.copy()
    residual[:, 1:] -= quantised[:, :-1]
    residual[1:, :] -= quantised[:-1, :]
    residual[1:, 1:] += quantised[:-1, :-1]
    packed_mask = np.packbits(mask.astype(np.uint8).ravel())
    return base64.b64encode(residual.astype("<i2").tobytes() + packed_mask.tobytes()).decode()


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
    relief = flatten_chest(depth(image, alpha), alpha)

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

    grid = (GRID_WIDTH, round(GRID_WIDTH * crop_height / crop_width))
    z = cv2.resize(relief[crop], grid, interpolation=cv2.INTER_AREA)
    cover = cv2.resize(alpha[crop].astype(np.float32), grid, interpolation=cv2.INTER_AREA)
    inside = cover > 0.02
    low, high = z[inside].min(), z[inside].max()
    normalised = ((z - low) / (high - low)).clip(0, 1)
    keep = ndimage.binary_dilation(inside, iterations=1)
    (ASSETS / "portrait-relief.json").write_text(json.dumps({
        "columns": grid[0],
        "rows": grid[1],
        "aspect": round(crop_width / crop_height, 5),
        "data": encode_grid(normalised, keep),
    }))

    head = int(alpha[y0 : y0 + 330].sum(1).max())
    centre = int(np.average(np.arange(alpha.shape[1]), weights=alpha[y0 : y0 + 330].sum(0)))
    half = round(head * 0.95)
    bottom = min(y0 + round(half * 2 * 1.18), image.shape[0])
    engraving = etch(colour, alpha, (centre - half, y0 - 6, centre + half, bottom))
    (ASSETS / "portrait-etch.json").write_text(json.dumps(engraving))

    for name in ("portrait.webp", "portrait-relief.json", "portrait-etch.json"):
        print(f"{name:<22} {(ASSETS / name).stat().st_size / 1024:7.1f} KB")
    print("texture", texture.size, "grid", grid, "etch", engraving["width"], engraving["height"])


if __name__ == "__main__":
    main()
