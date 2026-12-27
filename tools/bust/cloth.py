"""The front of the clothes, integrated from the measured directions of the surface."""

import cv2
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from scipy import ndimage

from common import FOCAL, STEPS, Head, Raycaster, preview, save, sight

head = Head()
V = np.load(STEPS / "head.npz")["vertices"]
N = np.load(STEPS / "photo-normals.npz")["normals"]
soft = np.load(STEPS / "cutout.npz")["soft"]
T = head.triangles
skin = head.groups["skin"] > 0.5

neckline = np.array(
    [
        (426, 647),
        (426.3, 656),
        (426, 666),
        (427, 676),
        (430, 690),
        (436, 702),
        (444, 712),
        (454, 722),
        (462, 733),
        (470, 743),
        (478, 752),
        (488, 752.8),
        (496, 754),
        (504, 756.5),
        (510, 759.5),
        (516, 761.6),
        (522, 759.3),
        (530, 758.2),
        (540, 757.9),
        (547, 757.6),
        (554, 752),
        (560, 748),
        (570, 741),
        (580, 734),
        (590, 725),
        (600, 716),
        (610, 706),
        (620, 694),
        (624.5, 685),
        (627, 676),
        (627.3, 666),
        (625, 657),
        (620, 651),
        (615.5, 647),
    ],
    float,
)
region = np.zeros((1024, 1024), np.uint8)
hole = np.vstack([neckline, [(615.5, 600), (426, 600)]])
cv2.fillPoly(region, [np.round(hole * 16).astype(np.int32)], 1, cv2.LINE_8, 4)
yy, xx = np.mgrid[0:1024, 0:1024]
cloth = (soft > 0.5) & (region == 0) & (yy > 640) & ~((yy < 692) & (xx > 432) & (xx < 612))
labels, n = ndimage.label(cloth)
cloth = labels == labels[900, 512]

STEP = 2
m = cloth[::STEP, ::STEP]
Ns = cv2.resize(ndimage.gaussian_filter(N, (0.6, 0.6, 0)), (512, 512), interpolation=cv2.INTER_AREA)
Ns /= np.linalg.norm(Ns, axis=-1, keepdims=True)
h, w = m.shape
ys, xs = np.mgrid[0:h, 0:w]
px, py = xs * STEP + 0.5, ys * STEP + 0.5
ray = sight(np.stack([px, py], -1), unit=False)
facing = -(Ns * ray).sum(-1)
clear = np.clip(facing, 0.16, None)
gx = Ns[..., 0] / (FOCAL * clear) * STEP
gy = -Ns[..., 1] / (FOCAL * clear) * STEP
index = -np.ones((h, w), int)
index[m] = np.arange(m.sum())
count = m.sum()
A_rows, b_rows = [], []
for a, b, g in ((np.s_[:, :-1], np.s_[:, 1:], gx), (np.s_[:-1, :], np.s_[1:, :], gy)):
    use = m[a] & m[b]
    value = (g[a] + g[b])[use] / 2
    certain = np.minimum(facing[a], facing[b])[use]
    weight = np.clip((certain - 0.1) / 0.4, 0.05, 1)
    r = np.arange(use.sum())
    A_rows.append(
        sp.coo_matrix(
            (
                np.concatenate([weight, -weight]),
                (np.concatenate([r, r]), np.concatenate([index[b][use], index[a][use]])),
            ),
            (len(r), count),
        )
    )
    b_rows.append(value * weight)

# The collar rests just off the skin of the neck.
caster = Raycaster(V, T[skin[T].all(1)])
near = neckline[3:31]
rays = sight(near, unit=False)
length = np.linalg.norm(rays, axis=1)
face, _, reach = caster.hit(np.zeros_like(rays), rays / length[:, None])
skin_depth = reach / length
rows, cols, vals, rhs = [], [], [], []
tree_y, tree_x = np.where(m)
k = 0
for (x, y), d, ok in zip(near, skin_depth, face >= 0):
    if not ok or abs(x - 520) > 95:
        continue
    j = np.argmin((tree_x * STEP - x) ** 2 + (tree_y * STEP - y) ** 2)
    rows.append(k)
    cols.append(j)
    vals.append(3.0)
    rhs.append(3.0 * np.log(d - 0.007))
    k += 1
A_rows.append(sp.coo_matrix((vals, (rows, cols)), (k, count)))
b_rows.append(np.array(rhs))

# Shoulders lie about level with the ears.
shoulder = V[head.groups["ears"] > 0.5][:, 2].mean()
edge = m & ~ndimage.binary_erosion(m) & (ys * STEP > 690) & (ys * STEP < 1000) & (np.abs(xs * STEP - 520) > 120)
j = index[edge]
A_rows.append(sp.coo_matrix((np.full(len(j), 0.02), (np.arange(len(j)), j)), (len(j), count)))
b_rows.append(np.full(len(j), 0.02 * np.log(-shoulder)))
A = sp.vstack(A_rows).tocsr()
b = np.concatenate(b_rows)
tiny = 1e-7
L = spla.spsolve((A.T @ A + tiny * sp.identity(count)).tocsc(), A.T @ b + tiny * np.log(1.38))
depth = np.full((h, w), np.nan)
depth[m] = np.exp(L)
np.savez_compressed(STEPS / "cloth.npz", depth=depth, mask=m, step=STEP, neckline=neckline)

P = ray * depth[..., None]
idx = np.arange(h * w).reshape(h, w)
ok = m[:-1, :-1] & m[1:, :-1] & m[1:, 1:] & m[:-1, 1:]
q = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1)[ok]
tri = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
points = np.nan_to_num(P.reshape(-1, 3))
hair = np.load(STEPS / "hair-mesh.npz")
everything = np.vstack([V, hair["vertices"], points])
triangles = np.vstack([T[skin[T].all(1)], hair["triangles"] + len(V), tri + len(V) + len(hair["vertices"])])
colours = np.vstack(
    [np.full((len(V), 3), 0.72), np.full((len(hair["vertices"]), 3), 0.36), np.full((len(points), 3), 0.8)]
)
middle = V[skin].mean(0) + [0, -0.06, 0]
save(
    "cloth.png",
    preview(
        everything - middle,
        triangles,
        [(0, 0), (-35, 0), (35, 0), (90, 0)],
        centre=(0, 0.0, 0),
        span=0.52,
        size=(460, 520),
        colors=colours,
        light=(0.6, 0.6, 0.6),
    ),
)
