"""Lets the beard stand off the skin, brings the outline of jaw and neck onto the photo's, and finds the middle of the
skull."""

import numpy as np
import scipy.sparse as sp
from scipy import ndimage

from common import FOCAL, STEPS, Head, Raycaster, project, sight, vertex_normals
from surface import edges_of, laplacian, sample, visible_vertices

head = Head()
data = np.load(STEPS / "refined.npz")
V = data["vertices"]
soft = np.load(STEPS / "cutout.npz")["soft"]
beard = np.load(STEPS / "masks.npz")["beard"]
T = head.triangles
skin = head.groups["skin"] > 0.5
ears = head.groups["ears"] > 0.5

# The beard stands off the skin: a few millimetres where it is dense.
seen = visible_vertices(V, T)
pixel = project(V, FOCAL)
density = ndimage.gaussian_filter(
    beard * ((np.mgrid[0:1024, 0:1024][1] > 380) & (np.mgrid[0:1024, 0:1024][1] < 650)), 3
)
amount = np.where(seen, sample(density, pixel), 0)
lips = (
    (head.groups["upper_lip"] > 0)
    | (head.groups["lower_lip"] > 0)
    | (head.groups["mouth_sock"] > 0)
    | (head.groups["nose_region"] > 0.5)
)
amount[lips | ears] = 0
edges = edges_of(T[skin[T].all(1)])
W = laplacian(edges, len(V)) + sp.identity(len(V))
amount = np.clip(amount * 1.25, 0, 1)
for _ in range(9):
    amount = np.maximum(amount * 0.5 + 0.5 * (W @ amount), 0)
    amount[ears] = 0
mouth = V[(head.groups["upper_lip"] > 0) | (head.groups["lower_lip"] > 0)]
gap = np.array([np.linalg.norm(mouth - p, axis=1).min() for p in V])
amount *= np.clip((gap - 0.002) / 0.014, 0, 1)
V = V + vertex_normals(V, T) * (amount * 0.0034)[:, None]

# Sideways correction, so the outline of jaw and neck coincides with the photo.
rows = np.arange(565, 646, 5)
caster = Raycaster(V, T)
left, right, middle, half = [], [], [], []
for y in rows:
    xs = np.arange(330, 700, 0.2)
    rays = sight(np.stack([xs, np.full_like(xs, y + 0.5)], 1))
    hit = xs[caster.hit(np.zeros_like(rays), rays)[0] >= 0]
    line = soft[y]
    inside = np.where(line > 0.5)[0]
    left.append(inside.min() + 0.5 - hit.min())
    right.append(inside.max() + 0.5 - hit.max())
    middle.append((hit.min() + hit.max()) / 2)
    half.append((hit.max() - hit.min()) / 2)
print("still to move (px) left", np.round(left, 1))
print("still to move (px) right", np.round(right, 1))
soften = lambda v: ndimage.gaussian_filter1d(np.asarray(v, float), 1.5, mode="nearest")
left, right, middle, half = map(soften, (left, right, middle, half))
pixel = project(V, FOCAL)
y = pixel[:, 1]
fade = np.clip((y - 556) / 16, 0, 1)
fade = fade * fade * (3 - 2 * fade)
fade[ears] = 0
at = lambda v: np.interp(y, rows, v)
t = np.clip((pixel[:, 0] - at(middle)) / at(half), -1.15, 1.15)
shift = np.where(t < 0, at(left), at(right)) * np.abs(t) ** 2.5 * fade * skin
V[:, 0] += shift * -V[:, 2] / FOCAL
np.savez(STEPS / "head.npz", vertices=V, normals_clean=data["normals_clean"])

# The middle of the skull: hair is stored as a distance from this point.
top = V[skin][V[skin][:, 1].argmax()]
ear_mid = V[ears].mean(0)
brow = V[head.groups["middle_brow_region"] > 0.5].mean(0)
back = V[skin & (np.abs(V[:, 1] - brow[1]) < 0.01)][:, 2].min()
centre = np.array([ear_mid[0], top[1] - 0.088, (brow[2] + back) / 2 + 0.004])
print("middle of the skull", centre.round(4))
np.save(STEPS / "scalp-centre.npy", centre)
