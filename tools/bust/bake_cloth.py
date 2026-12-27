"""The textures of the clothes: the photo for the front, invented cloth for the back."""

import cv2
import numpy as np
from scipy import ndimage

from baking import Sharp, encoded, harmonics, linear
from common import FOCAL, STEPS, photo, project, save
from surface import sample, smoothstep

torso = np.load(STEPS / "torso.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
N = np.load(STEPS / "photo-normals.npz")["normals"]
cloth = np.load(STEPS / "cloth.npz")
neckline = cloth["neckline"]
light = np.load(STEPS / "light.npy")
S = Sharp("cloth")

# --- front: a flat picture of the chest, in photo coordinates -------------------------------------
X0, Y0, X1, Y1 = 108, 640, 952, 1024
WIDTH, HEIGHT = 768, 352
gx, gy = np.meshgrid(
    (np.arange(WIDTH) + 0.5) / WIDTH * (X1 - X0) + X0, (np.arange(HEIGHT) + 0.5) / HEIGHT * (Y1 - Y0) + Y0
)
pixel = np.stack([gx.ravel(), gy.ravel()], 1)
reduced = cv2.GaussianBlur(S.image, (0, 0), 0.6)
colour = S.look(pixel, reduced).reshape(HEIGHT, WIDTH, 3).astype(np.float64)
# The upscaler treats the plain waistcoat differently from tile to tile: use the photo itself there.
plain = linear(photo().astype(np.float32) / 255)
plain = (
    np.stack(
        [
            ndimage.map_coordinates(plain[..., c], [pixel[:, 1] - 0.5, pixel[:, 0] - 0.5], order=3, mode="nearest")
            for c in range(3)
        ],
        1,
    )
    .reshape(HEIGHT, WIDTH, 3)
    .clip(0, 1)
)
soft_plain = cv2.GaussianBlur(plain, (0, 0), 2.5)
darkness = soft_plain @ [0.2126, 0.7152, 0.0722]
redness = soft_plain[..., 0] / np.maximum(soft_plain[..., 1], 1e-4)
vest_area = smoothstep(0.20, 0.13, darkness) * smoothstep(2.2, 1.6, redness)
colour = colour * (1 - vest_area[..., None]) + plain * vest_area[..., None]
n = sample(N, pixel).reshape(HEIGHT, WIDTH, 3)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
shade = np.einsum("hwk,kc->hwc", harmonics(n), light[:9]) / light[9]
grey_shade = np.clip(shade.mean(-1, keepdims=True), 0.6, 1.5)
colour = colour / grey_shade**0.7

region = np.zeros((1024, 1024), np.uint8)
hole = np.vstack([neckline, [(615.5, 600), (426, 600)]])
cv2.fillPoly(region, [np.round(hole * 16).astype(np.int32)], 1, cv2.LINE_8, 4)
inside = (soft > 0.5) & (region == 0)
inside = ndimage.binary_erosion(inside, iterations=3) | ((np.mgrid[0:1024, 0:1024][0] > 1018) & (soft > 0.5))
known = sample(inside.astype(np.float32), pixel).reshape(HEIGHT, WIDTH) > 0.98
_, near = ndimage.distance_transform_edt(~known, return_indices=True)
filled = colour[near[0], near[1]]
smooth_fill = cv2.GaussianBlur(filled, (0, 0), 2.0)
colour = np.where(known[..., None], colour, smooth_fill)

# White cloth in the photo is lit by the wall: a touch darker and more neutral leaves room for the site's lights.
grey = colour @ [0.2126, 0.7152, 0.0722]
white = smoothstep(0.30, 0.52, grey) * smoothstep(
    0.30, 0.12, (colour.max(-1) - colour.min(-1)) / np.maximum(colour.max(-1), 1e-6)
)
neutral = grey[..., None] * np.array([0.985, 0.99, 1.03])
colour = colour * (1 - 0.7 * white[..., None]) + neutral * 0.7 * white[..., None]
colour = colour * (1 - 0.08 * white[..., None])

broad = np.stack([ndimage.gaussian_filter(N[..., k], 7.0) for k in range(3)], -1)
detail = sample(ndimage.gaussian_filter(N, (0.5, 0.5, 0)) - broad, pixel).reshape(HEIGHT, WIDTH, 3)
nx, ny = detail[..., 0] / 0.85, detail[..., 1] / 0.85
fade = np.clip(cv2.GaussianBlur(known.astype(np.float32), (0, 0), 1.5) * 1.6 - 0.6, 0, 1)
nx, ny = np.clip(nx * fade, -1.2, 1.2), np.clip(ny * fade, -1.2, 1.2)
small = torso["small"]
front_uv = project(small, FOCAL)
front_uv = np.stack([(front_uv[:, 0] - X0) / (X1 - X0), 1 - (front_uv[:, 1] - Y0) / (Y1 - Y0)], 1)

# --- back: waistcoat, sleeves and collar, continued from the outline of the front -----------------
BW, BH = 256, 128
back = torso["back"]
COLUMNS = 35
ROWS = len(back) // COLUMNS
s = np.concatenate([[0.0], np.linspace(0.04, 0.96, COLUMNS - 2), [1.0]])
photo_rows = np.concatenate([np.linspace(651, 700, 6), np.linspace(716, 1023, 13)])
t = np.linspace(0, 1, ROWS)
back_uv = np.stack(np.meshgrid(s, 1 - t), -1).reshape(-1, 2)
v = (np.arange(BH) + 0.5) / BH
row_y = np.interp(v, t, photo_rows)
u = (np.arange(BW) + 0.5) / BW
patch = colour[
    int((860 - Y0) / (Y1 - Y0) * HEIGHT) : int((960 - Y0) / (Y1 - Y0) * HEIGHT),
    int((270 - X0) / (X1 - X0) * WIDTH) : int((380 - X0) / (X1 - X0) * WIDTH),
]
vest = np.median(patch.reshape(-1, 3), 0)
texture = patch / cv2.GaussianBlur(patch, (0, 0), 6)
tile = np.tile(
    np.concatenate(
        [np.concatenate([texture, texture[:, ::-1]], 1), np.concatenate([texture[::-1], texture[::-1, ::-1]], 1)], 0
    ),
    (4, 4, 1),
)[:BH, :BW]
back_colour = vest * tile
shirt = np.median(colour[known & (white > 0.9)], 0)
gu, gy_ = np.meshgrid(u, row_y)
sleeve_left = smoothstep(784, 800, gy_) * smoothstep(0.17, 0.13, gu)
sleeve_right = smoothstep(790, 806, gy_) * smoothstep(0.83, 0.87, gu)
collar = smoothstep(693, 688, gy_)
is_white = np.maximum(np.maximum(sleeve_left, sleeve_right), collar)[..., None]
back_colour = back_colour * (1 - is_white) + shirt * is_white
np.savez_compressed(
    STEPS / "bake-cloth.npz",
    front=colour.astype(np.float32),
    front_slope=np.stack([nx, ny], -1).astype(np.float32),
    front_uv=front_uv,
    back=back_colour.astype(np.float32),
    back_uv=back_uv,
)
save("bake-cloth.png", (encoded(colour) * 255).astype(np.uint8))
save("bake-back.png", (encoded(back_colour) * 255).astype(np.uint8))
