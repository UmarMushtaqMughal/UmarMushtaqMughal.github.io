"""Takes the glasses off the photo (LaMa). They come back as real wire and glass."""

import cv2
import numpy as np
import onnxruntime as ort
from scipy import ndimage

from baking import encoded, linear
from common import MODELS, STEPS, photo, save
from surface import sample

image = photo().astype(np.float32) / 255
masks = np.load(STEPS / "masks.npz")
rims = [masks["left_rim"], masks["right_rim"]]
lama = ort.InferenceSession(str(MODELS / "lama_fp32.onnx"), providers=["CPUExecutionProvider"])


def inpaint(picture, hole, x0, y0, side):
    """Fill the hole inside a square region of the photo."""
    region = np.s_[y0 : y0 + side, x0 : x0 + side]
    crop = cv2.resize(picture[region], (512, 512), interpolation=cv2.INTER_CUBIC).clip(0, 1)
    mask = cv2.resize(hole[region].astype(np.float32), (512, 512), interpolation=cv2.INTER_LINEAR) > 0.08
    names = [i.name for i in lama.get_inputs()]
    out = lama.run(None, {names[0]: crop.transpose(2, 0, 1)[None], names[1]: mask.astype(np.float32)[None, None]})[0][0]
    out = out.transpose(1, 2, 0)
    if out.max() > 2:
        out = out / 255
    out = cv2.resize(out.astype(np.float32), (side, side), interpolation=cv2.INTER_AREA)
    soft = cv2.GaussianBlur(cv2.dilate(hole[region].astype(np.float32), np.ones((3, 3))), (0, 0), 0.8)[..., None]
    result = picture.copy()
    result[region] = result[region] * (1 - soft) + out * soft
    return result


# The lenses add a grey veil. Compare the skin just inside and just outside the lower rims to find out how much.
smooth = cv2.GaussianBlur(image, (0, 0), 1.0)
inside, outside = [], []
for rim in rims:
    middle = rim.mean(0)
    for p in rim[::3]:
        if p[1] >= 470:
            away = (p - middle) / np.linalg.norm(p - middle)
            inside.append(sample(smooth, (p - away * 7)[None] + 0.5)[0])
            outside.append(sample(smooth, (p + away * 7)[None] + 0.5)[0])
HAZE = np.array([0.022, 0.023, 0.025])
passing = (linear(np.array(inside)).mean(0) - HAZE) / linear(np.array(outside)).mean(0)
print("light that passes the lenses", passing.round(3))
cover = cv2.GaussianBlur((masks["lens"] > 127).astype(np.float32), (0, 0), 0.8)[..., None]
image = (image * (1 - cover) + encoded((linear(image) - HAZE).clip(0) / passing) * cover).astype(np.float32)

# Everything the wire covers, with its pale halo towards the temples.
line = np.zeros((1024, 1024), np.uint8)


def stroke(curve, width, closed=False):
    cv2.polylines(line, [np.round(curve * 16).astype(np.int32)], closed, 255, width, cv2.LINE_AA, 4)


for rim in rims:
    stroke(rim, 5, True)
    outward = rim - rim.mean(0)
    outward /= np.linalg.norm(outward, axis=1, keepdims=True)
    temple = ndimage.gaussian_filter1d(np.where(np.abs(rim[:, 0] - 512) > 88, 1.0, 0.0), 12, mode="wrap")
    stroke(rim + outward * (3.2 * temple)[:, None], 5, True)
    stroke(rim - outward * (1.6 * temple)[:, None], 5, True)
for part, width in (("bar", 7), ("bridge", 5), ("arm_left", 6), ("arm_right", 6)):
    stroke(masks[part], width)
# Nose pads, screws and hinges.
for x, y, r in [
    (491.5, 459, 5),
    (533, 459, 5),
    (530.5, 466, 4),
    (493, 466, 3),
    (493.5, 451, 4),
    (529.5, 451, 4),
    (459, 417, 5),
    (569, 412, 5),
    (402, 450.5, 6),
    (623, 447, 6),
]:
    cv2.circle(line, (round(x), round(y)), r, 255, -1)
# Reflections and shadows of the frame on the skin.
marks = np.zeros((1024, 1024), np.uint8)
for polygon in (
    [(464, 420), (478, 420), (489, 430), (494, 443), (489, 450), (482, 447), (474, 436), (464, 434)],
    [(538, 424), (548, 418), (572, 416), (572, 441), (560, 440), (548, 440), (539, 443), (533, 448), (531, 436)],
    [(572, 420), (593, 420), (593, 437), (584, 437), (573, 431)],
    [(594, 434), (611, 434), (611, 448), (594, 448)],
    [(417, 424), (440, 420), (440, 432), (420, 438)],
    [(484, 412), (542, 411), (534, 426), (528, 436), (521, 430), (505, 430), (497, 437), (491, 426)],
):
    cv2.fillPoly(marks, [np.array(polygon, np.int32)], 255)
hole = (line > 60) | (marks > 0)
clean = inpaint(image, hole, 350, 318, 324)
np.savez_compressed(STEPS / "retouched.npz", image=clean)

shown = image.copy()
shown[hole] = shown[hole] * 0.4 + np.array([0, 0.6, 0])
rows = [
    cv2.resize(
        (a[390:510, 370:655] * 255).clip(0, 255).astype(np.uint8), None, fx=5, fy=5, interpolation=cv2.INTER_CUBIC
    )
    for a in (image, shown, clean)
]
save("retouched.png", np.concatenate(rows, 0))
