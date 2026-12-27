"""Moves the fitted head onto the measured surface. Points only move along the lines of sight, so the view from
the front stays the same."""

import cv2
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from scipy import ndimage

from common import FOCAL, STEPS, Head, preview, project, save, vertex_normals
from surface import edges_of, laplacian, sample, visible_vertices

head = Head()
first = np.load(STEPS / "first.npz")
V0 = first["vertices"].copy()
masks = np.load(STEPS / "masks.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
N = np.load(STEPS / "photo-normals.npz")["normals"]
T = head.triangles
skin = head.groups["skin_exterior"] > 0.5
lids = (head.groups["left_orbital_region"] > 0.5) | (head.groups["right_orbital_region"] > 0.5)
ears = head.groups["ears"] > 0.5
count = len(V0)

# Normals without the wire of the glasses: fill from the neighbourhood.
wire = cv2.dilate(masks["frame"], np.ones((3, 3), np.uint8)) > 0


def fill(field, hole):
    weight = (~hole).astype(np.float64)
    out = field.copy()
    for sigma in (2, 4, 8):
        w = ndimage.gaussian_filter(weight, sigma)
        blurred = (
            np.stack([ndimage.gaussian_filter(field[..., c] * weight, sigma) for c in range(3)], -1)
            / np.maximum(w, 1e-6)[..., None]
        )
        ok = hole & (w > 0.12)
        out[ok] = blurred[ok]
        hole = hole & ~ok
    return out / np.maximum(np.linalg.norm(out, axis=-1, keepdims=True), 1e-9)


N = fill(N, wire)

skin_triangles = T[skin[T].all(1)]
edges = edges_of(skin_triangles)
L = laplacian(edges, count)

# Trust in the measured normals, per photo pixel.
yy, xx = np.mgrid[0:1024, 0:1024]
solid = ndimage.distance_transform_edt(soft > 0.5)
trust = np.clip((solid - 3) / 8, 0, 1)
hair_near = ndimage.gaussian_filter(ndimage.binary_dilation(masks["hair"], iterations=5).astype(float), 2)
trust *= 1 - np.clip(hair_near * 1.4, 0, 1)
neckline = np.interp(
    xx[0],
    [410, 426, 440, 468, 488, 516, 547, 580, 600, 620, 627, 640],
    [640, 668, 700, 734, 744, 750, 748, 726, 706, 684, 660, 640],
)
trust *= np.clip((neckline[None] - yy) / 6, 0, 1)

V = V0.copy()
for round_ in range(3):
    seen = visible_vertices(V, T) & skin
    pixel = project(V, FOCAL)
    vn = vertex_normals(V, T)
    toward = -V / np.linalg.norm(V, axis=1, keepdims=True)
    facing = (vn * toward).sum(1)
    t = np.where(seen, sample(trust, pixel), 0) * np.clip((facing - 0.12) / 0.25, 0, 1)
    t[ears] *= 0.25
    t[lids] *= 0.6
    target = sample(N, pixel)
    # Broad shape from the head model, details from the photo: add only the short-wave part of the difference.
    # The measured normals are a little flat, so their detail is amplified slightly.
    i, j = edges.T
    delta = V[j] - V[i]
    length = np.linalg.norm(delta, axis=1)
    n = target[i] + target[j]
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    w = np.sqrt(np.minimum(t[i], t[j])) / np.maximum(length, 1e-4)
    use = w > 0
    rows = np.arange(use.sum())
    a = (n * V[j]).sum(1)[use] * w[use]
    b = -(n * V[i]).sum(1)[use] * w[use]
    A = sp.coo_matrix(
        (np.concatenate([a, b]), (np.concatenate([rows, rows]), np.concatenate([j[use], i[use]]))), (use.sum(), count)
    ).tocsr()
    rhs = -(n * delta).sum(1)[use] * w[use]
    depth = np.linalg.norm(V, axis=1)
    anchor = 1.0 / 0.006  # leaving the head model by 6 mm costs as much as tilting an edge by 45 degrees
    smooth = 1.0 / 0.0011
    drift = np.log(np.linalg.norm(V, axis=1) / np.linalg.norm(V0, axis=1))
    A_full = sp.vstack([A, sp.diags(depth * anchor * np.where(skin, 1, 1e3)), sp.diags(depth) @ L * smooth * 0.35])
    b_full = np.concatenate([rhs, -drift * depth * anchor, -(L @ drift) * depth * smooth * 0.35])
    normal = (A_full.T @ A_full + sp.identity(count) * 1e-9).tocsc()
    s = spla.spsolve(normal, A_full.T @ b_full)
    V = V * np.exp(s)[:, None]
    moved = (np.linalg.norm(V, axis=1) - np.linalg.norm(V0, axis=1)) * 1000
    after = vertex_normals(V, T)
    angle = np.degrees(np.arccos((after * target).sum(1).clip(-1, 1)))
    print(
        round_,
        "moved mm: 1% {:.1f}  50% {:.1f}  99% {:.1f}".format(*np.quantile(moved[t > 0.3], [0.01, 0.5, 0.99])),
        " angle to photo",
        round(float(np.median(angle[t > 0.3])), 1),
    )
np.savez(STEPS / "refined.npz", vertices=V, normals_clean=N, trust=trust)

centre = V0[skin].mean(0)
views = [(0, 0), (-35, 0), (35, 0), (80, 0)]
before = preview(V0 - centre, T, views, centre=(0, 0.05, 0), span=0.33, light=(0.6, 0.5, 0.6))
later = preview(V - centre, T, views, centre=(0, 0.05, 0), span=0.33, light=(0.6, 0.5, 0.6))
save("refined.png", np.concatenate([before, later], 0))
