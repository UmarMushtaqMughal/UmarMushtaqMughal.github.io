"""Takes the light of the photo out of the face, so that the site can light it anew."""

import cv2
import numpy as np

from baking import Sharp, encoded, harmonics
from common import FOCAL, STEPS, Head, project, save
from surface import sample, smoothstep

S = Sharp("head")
masks = np.load(STEPS / "masks.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
N = np.load(STEPS / "refined.npz")["normals_clean"]
neckline = np.load(STEPS / "cloth.npz")["neckline"]
P = S.pixels()
h, w = P.shape[:2]
flat = P.reshape(-1, 2)
get = lambda field: sample(field, flat).reshape(h, w, *field.shape[2:])
image = S.image.astype(np.float64)
grey = image @ [0.2126, 0.7152, 0.0722]
n = get(N)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
inside = get(cv2.erode(soft, np.ones((7, 7))))
hair_near = get(cv2.dilate(masks["hair"].astype(np.float32), np.ones((9, 9))))
beard = get(cv2.GaussianBlur(masks["beard"].astype(np.float32), (0, 0), 2))
limit = np.interp(P[..., 0], neckline[3:31, 0], neckline[3:31, 1] - 4)
skin = (inside > 0.9) & (hair_near < 0.05) & (P[..., 1] < limit)
head = Head()
V = np.load(STEPS / "head.npz")["vertices"]
pix = project(V, FOCAL)


def blob(group, grow):
    canvas = np.zeros((1024, 1024), np.uint8)
    pts = pix[head.groups[group] > 0.5]
    cv2.fillConvexPoly(canvas, cv2.convexHull(np.round(pts).astype(np.int32)), 255)
    return get(cv2.dilate(canvas, np.ones((grow, grow), np.uint8)).astype(np.float32)) > 127


features = (
    blob("upper_lip", 5)
    | blob("lower_lip", 5)
    | blob("left_eye", 1)
    | blob("right_eye", 1)
    | blob("left_brow_region", 3)
    | blob("right_brow_region", 3)
)
clear = skin & (beard < 0.1) & ~features

H = harmonics(n)
rows = np.where(clear.ravel())[0][::7]
A = H.reshape(-1, 9)[rows]
light = np.zeros((9, 3))
for c in range(3):
    b = image[..., c].ravel()[rows]
    weight = np.ones(len(b))
    for _ in range(12):
        l = np.linalg.solve((A * weight[:, None]).T @ A + np.eye(9) * len(b) * 2e-4, (A * weight[:, None]).T @ b)
        r = b - A @ l
        s = 1.48 * np.median(np.abs(r)) + 1e-6
        weight = 1 / np.maximum(1, np.abs(r) / (1.3 * s))
    light[:, c] = l
shade = np.einsum("hwk,kc->hwc", H, light)
mean = np.median(shade[clear], 0)
ratio = np.clip(shade / mean, 0.45, 1.7)
flat_image = image / ratio**0.9
np.save(STEPS / "light.npy", np.vstack([light, mean]))

# What light the model misses (reflections, soft shadows): even out broad differences on bare skin.
tone = np.median(flat_image[clear], 0)


def broad(values, sigma):
    w_ = cv2.GaussianBlur(clear.astype(np.float64), (0, 0), sigma)
    return np.stack([cv2.GaussianBlur(values[..., c] * clear, (0, 0), sigma) for c in range(3)], -1) / np.maximum(
        w_, 1e-3
    )[..., None], w_


soft_tone, support = broad(flat_image, 26)
trust = np.clip(support * 2.5, 0, 1)[..., None]
even = (soft_tone / tone).clip(0.5, 1.8) ** 0.62
even = even * trust + (1 - trust)
skin_colour = flat_image / even
# Skin close to the hair glows orange in the photo: give it the hue of the rest of the forehead.
level_ = skin_colour @ [0.2126, 0.7152, 0.0722]
hue = np.median(skin_colour[clear], 0)
hue = hue / (hue @ [0.2126, 0.7152, 0.0722])
rim_ = (
    get(cv2.GaussianBlur(cv2.dilate(masks["hair"].astype(np.float32), np.ones((25, 25))), (0, 0), 6))
    * smoothstep(0.03, 0.08, level_)
    * (P[..., 1] < 470)
)
skin_colour = skin_colour * (1 - 0.72 * rim_[..., None]) + (level_[..., None] * hue) * 0.72 * rim_[..., None]
# The beard mirrors the pale wall at its sides: bring it back to one dark, neutral brown.
grey_ = skin_colour @ [0.2126, 0.7152, 0.0722]
hairy = np.clip(beard * 1.6, 0, 1) * smoothstep(0.13, 0.045, grey_)
hairy = np.maximum(
    hairy,
    np.clip(beard * 1.3, 0, 1)
    * smoothstep(0.30, 0.10, grey_)
    * smoothstep(1.02, 0.86, skin_colour[..., 0] / np.maximum(skin_colour[..., 2], 1e-4) / 1.35),
)
neutral = np.array([1.10, 0.97, 0.90])
calm = np.minimum(grey_, 0.045 + (grey_ - 0.045) * 0.45)
skin_colour = skin_colour * (1 - hairy[..., None]) + (calm[..., None] * neutral) * hairy[..., None]
print("skin tone (sRGB)", encoded(np.median(skin_colour[clear], 0)).round(3))
np.savez_compressed(
    STEPS / "albedo-head.npz", image=skin_colour.astype(np.float32), tone=np.median(skin_colour[clear], 0)
)
view = np.concatenate([encoded(image), encoded(ratio * 0.45), encoded(skin_colour)], 1)
save("albedo.png", (view * 255).astype(np.uint8))
