"""Which way the hair grows: measured in the photo, continued over the rest of the head."""

import cv2
import numpy as np
from scipy import ndimage

from baking import Sharp, encoded
from common import STEPS, Raycaster, photo, save, sight
from scalp import chart
from surface import sample, smoothstep

SIZE = 256
mesh = np.load(STEPS / "hair-mesh.npz")
centre = np.load(STEPS / "scalp-centre.npy")
masks = np.load(STEPS / "masks.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
S = Sharp("head")
P = S.pixels()
h, w = P.shape[:2]
flat = P.reshape(-1, 2)
hair_mask = masks["hair"] | (
    (soft > 0.6) & (np.mgrid[0:1024, 0:1024][0] < 400) & (photo().mean(-1) < 120) & (np.mgrid[0:1024, 0:1024][0] < 330)
)
inside = sample(ndimage.gaussian_filter(hair_mask.astype(float), 1), flat).reshape(h, w)

# Which way the hairs run in the photo.
grey = encoded(S.image) @ np.array([0.3, 0.59, 0.11])
grey = np.log(grey + 0.03)
grey = grey - cv2.GaussianBlur(grey, (0, 0), 6)
gx = cv2.GaussianBlur(cv2.Sobel(grey, cv2.CV_64F, 1, 0, ksize=3), (0, 0), 0.7)
gy = cv2.GaussianBlur(cv2.Sobel(grey, cv2.CV_64F, 0, 1, ksize=3), (0, 0), 0.7)
core = (inside > 0.9).astype(np.float64)
core = ndimage.binary_erosion(core > 0, iterations=5).astype(np.float64)
blur = lambda a: cv2.GaussianBlur(a * core, (0, 0), 7) / np.maximum(cv2.GaussianBlur(core, (0, 0), 7), 1e-3)
xx, yy, xy = blur(gx * gx), blur(gy * gy), blur(gx * gy)
angle = 0.5 * np.arctan2(2 * xy, xx - yy) + np.pi / 2
clarity = np.sqrt((xx - yy) ** 2 + 4 * xy**2) / np.maximum(xx + yy, 1e-9)
dx, dy = np.cos(angle), np.sin(angle)
right = P[..., 0] > np.interp(P[..., 1], [255, 320, 345, 460], [612, 606, 618, 640])
want_x = np.where(right, 0.55, -1.0)
want_y = np.where(right, 1.0, np.interp(P[..., 0], [355, 420, 520, 600], [1.6, 0.6, 0.0, -0.2]))
flip = np.sign(dx * want_x + dy * want_y)
flip[flip == 0] = 1
dx, dy = dx * flip, dy * flip

# Carry the directions onto the scalp map.
caster = Raycaster(mesh["vertices"], mesh["triangles"])


def lift(points):
    rays = sight(points)
    face, _, reach = caster.hit(np.zeros_like(rays), rays)
    return rays * np.where(face >= 0, reach, 0)[:, None], face >= 0


pick = np.zeros((h, w), bool)
pick[::5, ::5] = True
pick &= core > 0
pts = P[pick]
d = np.stack([dx[pick], dy[pick]], 1)
a, ok_a = lift(pts - d * 1.5)
b, ok_b = lift(pts + d * 1.5)
ok = ok_a & ok_b
ca, cb = chart(a[ok] - centre), chart(b[ok] - centre)
step = cb - ca
size = np.linalg.norm(step, axis=1)
fine = size < 0.12
known_at = ((ca + cb) / 2)[fine]
known_dir = (step / np.maximum(size, 1e-9)[:, None])[fine]
known_w = clarity[pick][ok][fine]

# Invented directions for the rest: a whorl at the crown, falling down the sides and the back.
axis = np.linspace(-1, 1, SIZE)
U, W = np.meshgrid(axis, axis[::-1])
whorl = np.array([0.06, 0.20])
out = np.stack([U - whorl[0], W - whorl[1]], -1)
r = np.linalg.norm(out, axis=-1, keepdims=True)
radial = out / np.maximum(r, 1e-6)
twist = np.stack([-radial[..., 1], radial[..., 0]], -1)
invented = radial + twist * 0.8 * np.exp(-r / 0.22)
swept = np.stack(
    [np.full_like(U, -0.75), np.full_like(U, -0.55)], -1
)  # the top is combed forward and to the photo's left
top = np.exp(-(((U + 0.02) / 0.42) ** 2)) * smoothstep(0.32, -0.02, W)
part = smoothstep(0.24, 0.34, U)
invented = invented * (1 - top * (1 - part))[..., None] + swept * (top * (1 - part))[..., None]
sides = smoothstep(0.42, 0.62, np.abs(U)) * smoothstep(0.5, 0.1, np.abs(W))
back_down = np.stack([np.sign(U) * 0.75, np.full_like(U, 0.65)], -1)
invented = invented * (1 - 0.75 * sides)[..., None] + back_down * (0.75 * sides)[..., None]
invented /= np.maximum(np.linalg.norm(invented, axis=-1, keepdims=True), 1e-9)

field = np.zeros((SIZE, SIZE, 2))
weight = np.zeros((SIZE, SIZE))
gx_, gy_ = (known_at[:, 0] + 1) / 2 * (SIZE - 1), (1 - known_at[:, 1]) / 2 * (SIZE - 1)
np.add.at(
    field,
    (np.round(gy_).astype(int).clip(0, SIZE - 1), np.round(gx_).astype(int).clip(0, SIZE - 1)),
    known_dir * known_w[:, None],
)
np.add.at(weight, (np.round(gy_).astype(int).clip(0, SIZE - 1), np.round(gx_).astype(int).clip(0, SIZE - 1)), known_w)
soft_field = np.stack([ndimage.gaussian_filter(field[..., k], 4) for k in (0, 1)], -1)
soft_weight = ndimage.gaussian_filter(weight, 4)
share = np.clip(soft_weight / (np.quantile(soft_weight[soft_weight > 1e-4], 0.5) * 0.7), 0, 1)
share = ndimage.gaussian_filter(share, 5)
seen_dir = soft_field / np.maximum(np.linalg.norm(soft_field, axis=-1, keepdims=True), 1e-9)
flow = seen_dir * share[..., None] + invented * (1 - share[..., None])
flow = np.stack([ndimage.gaussian_filter(flow[..., k], 3) for k in (0, 1)], -1)
flow /= np.maximum(np.linalg.norm(flow, axis=-1, keepdims=True), 1e-9)
np.savez(STEPS / "flow.npz", flow=flow)

# The map with arrows along the flow.
SIDE = 720
canvas = np.full((SIDE, SIDE, 3), 245, np.uint8)
for r in range(0, SIZE, 10):
    for c in range(0, SIZE, 10):
        x, y = c / SIZE * SIDE, r / SIZE * SIDE
        dx, dy = flow[r, c] * 20
        tint = (200, 30, 30) if share[r, c] > 0.5 else (90, 90, 90)
        cv2.arrowedLine(
            canvas, (round(x), round(y)), (round(x + dx), round(y - dy)), tint, 1, cv2.LINE_AA, tipLength=0.35
        )
save("hair-flow.png", canvas)
