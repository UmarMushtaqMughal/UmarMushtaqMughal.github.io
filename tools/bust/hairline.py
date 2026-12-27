"""Carries the hairline of the photo onto the flat map of the head."""

import cv2
import numpy as np
from scipy import ndimage

from common import STEPS, Head, Raycaster, save, sight
from scalp import REACH, chart
from surface import sample

head = Head()
V = np.load(STEPS / "head.npz")["vertices"]
centre = np.load(STEPS / "scalp-centre.npy")
hair = np.load(STEPS / "masks.npz")["hair"].astype(np.uint8)
soft = np.load(STEPS / "cutout.npz")["soft"]

contours, _ = cv2.findContours(hair, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
contour = max(contours, key=len)[:, 0].astype(float) + 0.5
# Only where hair ends on skin, not where it ends against the wall.
on_skin = sample(ndimage.distance_transform_edt(soft > 0.5), contour) > 9
rays = sight(contour)
face, _, reach = Raycaster(V, head.triangles[(head.groups["skin"] > 0.5)[head.triangles].all(1)]).hit(
    np.zeros_like(rays), rays
)
ok = on_skin & (face >= 0)
points = rays[ok] * reach[ok][:, None]
np.savez(STEPS / "hairline.npz", points=points)

# The map with the hairline on it, angles from straight up as circles.
SIZE = 900
canvas = np.full((SIZE, SIZE, 3), 250, np.uint8)
to_px = lambda c: np.stack([(c[..., 0] * 0.5 + 0.5) * SIZE, (0.5 - c[..., 1] * 0.5) * SIZE], -1)
corners = to_px(chart(V - centre))
skin = head.groups["skin_exterior"] > 0.5
for triangle in head.triangles[skin[head.triangles].all(1)]:
    p = np.round(corners[triangle]).astype(np.int32)
    if np.ptp(p, 0).max() < 60:
        cv2.polylines(canvas, [p], True, (200, 200, 200), 1, cv2.LINE_AA)
for angle in range(30, 151, 30):
    cv2.circle(canvas, (SIZE // 2, SIZE // 2), round(angle / REACH * SIZE / 2), (0, 0, 0), 1, cv2.LINE_AA)
for p in to_px(chart(points - centre)):
    cv2.circle(canvas, tuple(int(round(v)) for v in p), 1, (220, 0, 0), -1)
save("hairline.png", canvas)
