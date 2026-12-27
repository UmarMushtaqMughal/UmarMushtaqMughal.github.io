"""Finds 729 landmarks on the photo and how certain each one is (GLR, the landmark model that belongs to GNM)."""

import json

import cv2
import numpy as np
from ai_edge_litert.interpreter import Interpreter

from common import MODELS, STEPS, photo, save

meta = json.loads((MODELS / "glr_small.json").read_text(encoding="utf-8"))
indices = np.array(meta["signatures"][0]["tasks"][0]["landmarks"]["landmark_indices"])
runner = Interpreter(model_path=str(MODELS / "glr_small.tflite"), num_threads=8).get_signature_runner("serving_default")
image = photo()


def predict(x, y, side):
    """Landmarks and their standard deviations in photo pixels, seen in a square around x, y."""
    scale = 448 / side
    warp = np.float32([[scale, 0, 224 - x * scale], [0, scale, 224 - y * scale]])
    crop = cv2.warpAffine(image, warp, (448, 448), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT)
    out = runner(image=crop[None])
    points = (out["landmarks_pixel"][0] - 224) / scale + [x, y]
    return points, np.sqrt(out["landmarks_variances"][0][:, 0]) / scale


# Start with a rough square and follow the landmarks.
square = (512.0, 470.0, 460.0)
for _ in range(5):
    points, sigma = predict(*square)
    low, high = points[sigma < 12].min(0), points[sigma < 12].max(0)
    square = (*(low + high) / 2, max(high - low) * 1.2)

# Average over slightly shifted squares: steadier than a single look.
SHIFTS = [
    (0, 0, 1),
    (6, 0, 1.03),
    (-6, 0, 0.97),
    (0, 6, 1.06),
    (0, -6, 1),
    (4, 4, 0.95),
    (-4, 5, 1.05),
    (5, -4, 1.02),
    (-5, -5, 0.98),
]
looks = [predict(square[0] + dx, square[1] + dy, square[2] * zoom) for dx, dy, zoom in SHIFTS]
points = np.median([p for p, _ in looks], 0)
sigma = np.median([s for _, s in looks], 0)
print("scatter between the looks (px)", np.std([p for p, _ in looks], 0).mean().round(2))
np.savez(STEPS / "landmarks.npz", points=points, sigma=sigma, indices=indices)

ZOOM = 3
x0, y0, x1, y1 = 335, 240, 690, 680
canvas = cv2.resize(image[y0:y1, x0:x1], None, fx=ZOOM, fy=ZOOM, interpolation=cv2.INTER_CUBIC)
for (x, y), s in zip(points, sigma):
    colour = (0, 255, 120) if s < 3 else (255, 180, 0) if s < 6 else (255, 0, 0)
    cv2.circle(canvas, (round((x - x0) * ZOOM), round((y - y0) * ZOOM)), 2, colour, -1, cv2.LINE_AA)
save("landmarks.png", canvas)
