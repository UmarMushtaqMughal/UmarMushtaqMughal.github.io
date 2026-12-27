"""Outlines of hair, beard and glasses in the photo."""

import cv2
import numpy as np
from scipy import ndimage
from skimage import morphology

from common import STEPS, photo, save
from surface import sample

image = photo().astype(np.float32) / 255
soft = np.load(STEPS / "cutout.npz")["soft"]
lum = image @ np.array([0.299, 0.587, 0.114], np.float32)
warm = image[..., 0] - image[..., 2]
yy, xx = np.mgrid[0:1024, 0:1024]


def spline(points, closed=True, step=0.4):
    """Smooth curve through hand-traced points (centripetal Catmull-Rom)."""
    p = np.asarray(points, float)
    if closed:
        p = np.vstack([p[-1], p, p[0], p[1]])
    else:
        p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for a, b, c, d in zip(p[:-3], p[1:-2], p[2:-1], p[3:]):
        n = max(2, int(np.linalg.norm(c - b) / step))
        t = np.linspace(0, 1, n, endpoint=False)[:, None]
        out.append(
            0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (-a + 3 * b - 3 * c + d) * t**3)
        )
    out = np.concatenate(out)
    return out if closed else np.vstack([out, p[-2]])


# Glasses, traced from the enlarged photo.
left = [
    (451.4, 418.5),
    (466.2, 418.7),
    (481, 422.4),
    (490.2, 428.3),
    (496.3, 436.6),
    (496.1, 448.6),
    (492.4, 461.6),
    (485, 473.6),
    (475.4, 485.6),
    (462.5, 494),
    (447.7, 496.7),
    (432.9, 494.9),
    (418.1, 488.4),
    (409.8, 478.2),
    (407, 465.3),
    (407, 450.5),
    (409.2, 437.5),
    (416.2, 427.9),
    (427.3, 421.4),
    (438.4, 419),
]
right = [
    (554.9, 416.8),
    (569.7, 414),
    (584.5, 415.7),
    (597.5, 419.4),
    (608.6, 427.4),
    (615, 438.5),
    (617.5, 450.5),
    (616.9, 465.3),
    (613.8, 476.4),
    (605.8, 487.5),
    (591.9, 493),
    (577.1, 494.9),
    (562.3, 492.5),
    (550.3, 485.6),
    (539.2, 472.7),
    (530.9, 459.7),
    (527.6, 446.8),
    (527.2, 435.7),
    (532.8, 425.5),
    (542, 419),
]


def snap(points, reach=3.5):
    """Pull traced points onto the bright ridge of the metal."""
    curve = spline(points)
    ridge = ndimage.gaussian_filter(lum, 0.8) - ndimage.gaussian_filter(lum, 5)
    tangent = np.roll(curve, -1, 0) - np.roll(curve, 1, 0)
    normal = np.stack([tangent[:, 1], -tangent[:, 0]], 1) / np.linalg.norm(tangent, axis=1, keepdims=True)
    offsets = np.linspace(-reach, reach, 29)
    values = np.stack([sample(ridge, curve + normal * o + 0.5) for o in offsets], 1) - 0.004 * offsets**2
    best = offsets[values.argmax(1)]
    best = ndimage.median_filter(best, 25, mode="wrap")
    best = ndimage.gaussian_filter1d(best, 6, mode="wrap")
    return curve + normal * best[:, None]


left_rim, right_rim = snap(left), snap(right)
bar = spline(
    [
        (457.5, 418.4),
        (470, 415.6),
        (485, 414.2),
        (500, 413.6),
        (514.3, 413.3),
        (530, 413),
        (545, 413),
        (558, 413.2),
        (569.5, 414),
    ],
    False,
)
bridge = spline(
    [(496.6, 438.2), (497.8, 434.5), (503.2, 430.1), (512.4, 428.1), (520.7, 429.8), (525.4, 434), (526.6, 438.4)],
    False,
)
arm_left = spline([(407, 450.5), (397.7, 450.3), (388, 450), (378.3, 451)], False)
arm_right = spline([(617.6, 447), (627, 446.6), (637, 444.8), (646.5, 442.6)], False)

frame = np.zeros((1024, 1024), np.uint8)


def stroke(curve, width, closed=False):
    pts = np.round((curve) * 16).astype(np.int32)
    cv2.polylines(frame, [pts], closed, 255, width, cv2.LINE_AA, 4)


stroke(left_rim, 6, True)
stroke(right_rim, 6, True)
stroke(bar, 8)
stroke(bridge, 6)
stroke(arm_left, 7)
stroke(arm_right, 7)
for x, y in [(491.5, 458.5), (533.5, 458.5), (493.5, 451), (529.5, 451), (459, 417), (569, 412)]:
    cv2.circle(frame, (round(x), round(y)), 5, 255, -1)
lens = np.zeros((1024, 1024), np.uint8)
for rim in (left_rim, right_rim):
    cv2.fillPoly(lens, [np.round(rim * 16).astype(np.int32)], 255, cv2.LINE_AA, 4)

# Hair: dark and colourless, above the ears, one piece.
inside = soft > 0.5
dark = inside & (lum < 0.36) & (warm < 0.16) & (yy < 478)
dark &= ~((yy > 392) & (xx > 395) & (xx < 636))  # eyebrows and eyes
hair = morphology.opening(dark, morphology.disk(2))
labels, count = ndimage.label(hair)
sizes = ndimage.sum(hair, labels, range(1, count + 1))
keep = np.isin(labels, 1 + np.where(sizes > 400)[0])
hair = morphology.closing(keep, morphology.disk(6))
hair = ndimage.binary_fill_holes(hair)
print("hair pixels", hair.sum(), "rows", np.where(hair.any(1))[0][[0, -1]], "cols", np.where(hair.any(0))[0][[0, -1]])

# Beard: how much darker than bare skin, in the lower face.
skin_tone = np.median(lum[500:540, 420:470])
beard = np.clip((skin_tone * 0.9 - ndimage.gaussian_filter(lum, 1.2)) / (skin_tone * 0.62), 0, 1)
beard *= inside * (yy > 480) * (yy < 660)
neck_line = np.interp(xx[0], [380, 420, 470, 512, 560, 610, 650], [560, 628, 648, 653, 648, 624, 560])
beard *= np.clip((neck_line[None] - yy) / 4, 0, 1)
np.savez_compressed(
    STEPS / "masks.npz",
    hair=hair,
    beard=beard,
    frame=frame,
    lens=lens,
    left_rim=left_rim,
    right_rim=right_rim,
    bar=bar,
    bridge=bridge,
    arm_left=arm_left,
    arm_right=arm_right,
)

canvas = (image * 255).astype(np.uint8).copy()
tint = canvas.astype(float)
tint[hair] = 0.55 * tint[hair] + 0.45 * np.array([60, 120, 255])
tint += beard[..., None] * np.array([0, 90, 0])
zoom = 3
x0, y0, x1, y1 = 335, 240, 690, 680
view = cv2.resize(
    tint.clip(0, 255).astype(np.uint8)[y0:y1, x0:x1], None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC
)
for curve, closed in (
    (left_rim, True),
    (right_rim, True),
    (bar, False),
    (bridge, False),
    (arm_left, False),
    (arm_right, False),
):
    cv2.polylines(
        view, [np.round((curve - [x0, y0]) * zoom * 16).astype(np.int32)], closed, (0, 255, 255), 1, cv2.LINE_AA, 4
    )
save("masks.png", view)
