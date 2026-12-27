"""Closes the clothes at the back, makes the front lighter and drops the skin that nobody can see."""

import cv2
import fast_simplification
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

from common import FOCAL, STEPS, Head, preview, project, save, sight
from scalp import chart

head = Head()
V = np.load(STEPS / "head.npz")["vertices"]
T = head.triangles
skin = head.groups["skin"] > 0.5
ears = head.groups["ears"] > 0.5
data = np.load(STEPS / "cloth.npz")
depth, m, STEP, neckline = data["depth"], data["mask"], int(data["step"]), data["neckline"]
soft = np.load(STEPS / "cutout.npz")["soft"]
h, w = m.shape

# --- front: the relief, with its edge pulled onto the smooth outline ------------------------------
level = ndimage.gaussian_filter(soft.astype(np.float64), 1.2)
contours = cv2.findContours(
    ((level > 0.5) & (np.mgrid[0:1024, 0:1024][0] > 640)).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE
)[0]
outer = max(contours, key=len)[:, 0].astype(float) + 0.5
outer = np.stack([ndimage.gaussian_filter1d(outer[:, i], 4, mode="wrap") for i in (0, 1)], 1)
outer = outer[outer[:, 1] < 1012]
fine_neck = np.concatenate([np.linspace(a, b, 12, endpoint=False) for a, b in zip(neckline[:-1], neckline[1:])])
rim = np.vstack([outer, fine_neck])
tree = cKDTree(rim)

m = ndimage.binary_opening(m, iterations=1)
labels, n = ndimage.label(m)
m = labels == labels[450, 256]
idx = -np.ones((h, w), int)
idx[m] = np.arange(m.sum())
ys, xs = np.where(m)
pixels = np.stack([xs * STEP + 0.5, ys * STEP + 0.5], 1).astype(float)
z = depth[m]
edge = (m & ~ndimage.binary_erosion(m, structure=np.ones((3, 3))))[m] & (pixels[:, 1] < 1018)
gap, near = tree.query(pixels)
move = edge & (gap < 6)
pixels[move] = rim[near[move]]
z = ndimage.gaussian_filter(np.where(m, np.nan_to_num(depth), 0), 0.8)[m] / np.maximum(
    ndimage.gaussian_filter(m.astype(float), 0.8)[m], 1e-6
)
front = sight(pixels, unit=False) * z[:, None]
ok = m[:-1, :-1] & m[1:, :-1] & m[1:, 1:] & m[:-1, 1:]
q = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1)[ok]
front_triangles = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])

small, small_triangles = fast_simplification.simplify(
    front.astype(np.float32), front_triangles.astype(np.int32), target_count=4200, agg=3
)
print("front: vertices", len(small), "triangles", len(small_triangles))


# --- back: one arc per height, from outline to outline --------------------------------------------
def neck_back(y):
    """Depth of the back of the neck at an image height."""
    height = -(y - 512) / FOCAL * 1.40
    near = skin & ~ears & (np.abs(V[:, 1] - height) < 0.006) & (np.abs(V[:, 0]) < 0.03)
    return -V[near][:, 2].min()


rows = np.concatenate([np.linspace(651, 700, 6), np.linspace(716, 1023, 13)])
S = 33
grid = np.zeros((len(rows), S + 2, 3))


def depth_near(x, y, step):
    """Depth of the front at x, or at the first known place in the direction of `step`."""
    for k in range(30):
        found = depth[int(np.clip(round(y / STEP), 0, h - 1)), int(np.clip(round((x + step * k) / STEP), 0, w - 1))]
        if np.isfinite(found):
            return found
    return 1.40


def ends(y):
    """First and last column of the person in a row of the photo."""
    line = np.where(level[int(min(y, 1010))] > 0.5)[0]
    return line.min() + 0.5, line.max() + 0.5


# The depth of the outline wobbles a little from row to row: smooth it before the back starts from it.
wobbling = np.array([[depth_near(ends(y)[0] + 2, y, 1), depth_near(ends(y)[1] - 2, y, -1)] for y in rows])
smooth_depths = np.maximum(ndimage.gaussian_filter1d(wobbling, 1.0, axis=0, mode="nearest"), wobbling - 0.002)
for r, y in enumerate(rows):
    left, right = ends(y)
    if y > 1010:
        left, right = left - (y - 1010) * 0.32, right + (y - 1010) * 0.32
    z_left, z_right = smooth_depths[r]
    middle = (z_left + z_right) / 2
    body = np.interp(y, [651, 690, 730, 790, 860, 1023], [0.052, 0.062, 0.078, 0.098, 0.112, 0.122])
    if y < 760:
        spine = neck_back(min(y, 735)) + np.interp(y, [651, 690, 760], [0.006, 0.011, 0.02])
        body = max(spine - middle, 0.03)
    t = np.linspace(-1, 1, S)
    t = np.sign(t) * np.abs(t) ** 0.8
    power = np.interp(y, [651, 700, 800], [2.0, 2.2, 2.6])
    bulge = np.maximum(1 - np.abs(t) ** power, 0) ** (1 / power)
    x = (left + right) / 2 + (right - left) / 2 * t
    d = np.interp(t, [-1, 1], [z_left, z_right]) + 0.001 + body * bulge
    # x is given on the outline; keep it there while the surface runs backwards.
    X = (x - 512) / FOCAL * np.interp(t, [-1, 1], [z_left, z_right])
    grid[r, 1:-1] = np.stack([X, np.full(S, -(y - 512) / FOCAL * middle), -d], 1)
    # One more column on each side reaches in under the front, so the seam can never open.
    for column, x0, step in ((0, left, 1), (-1, right, -1)):
        tucked = x0 + 13 * step
        grid[r, column] = sight([tucked, y], unit=False) * (depth_near(tucked, y, step) + 0.0042)
back = grid.reshape(-1, 3)
g = np.arange(len(back)).reshape(len(rows), S + 2)
quad = np.stack([g[:-1, :-1], g[:-1, 1:], g[1:, 1:], g[1:, :-1]], -1).reshape(-1, 4)
back_triangles = np.concatenate([quad[:, [0, 1, 2]], quad[:, [0, 2, 3]]])

# --- skin that the clothes hide -------------------------------------------------------------------
P = project(V, FOCAL)
limit = np.interp(P[:, 0], neckline[3:31, 0], neckline[3:31, 1] + 9)
collar_plane = np.polyfit([-1.345, -1.46], [-(757 - 512) / FOCAL * 1.352, -(655 - 512) / FOCAL * 1.43], 1)
under = V[:, 1] < np.polyval(collar_plane, V[:, 2]) - 0.016
hair = np.load(STEPS / "hair.npz")
centre = np.load(STEPS / "scalp-centre.npy")
c = chart(V - centre)
SIZE = int(hair["size"])
gx = np.stack([(1 - c[:, 1]) / 2 * (SIZE - 1), (c[:, 0] + 1) / 2 * (SIZE - 1)])
deep_under_hair = (
    ndimage.map_coordinates(np.where(np.isfinite(hair["distance"]), hair["distance"], -1), gx, order=1, mode="nearest")
    > 0.013
)
behind_shirt = (P[:, 1] > limit) & (V[:, 2] > -1.402) & (np.abs(P[:, 0] - 521) < 96)
hidden = under | behind_shirt | (deep_under_hair & ~ears)
face_skin = T[skin[T].all(1)]
visible = face_skin[~hidden[face_skin].all(1)]
np.savez(
    STEPS / "torso.npz",
    small=small,
    small_triangles=small_triangles,
    back=back,
    back_triangles=back_triangles,
    skin_triangles=visible,
)

hair_mesh = np.load(STEPS / "hair-mesh.npz")
parts = [
    (V, visible, 0.72),
    (hair_mesh["vertices"], hair_mesh["triangles"], 0.34),
    (small, small_triangles, 0.85),
    (back, back_triangles, 0.6),
]
vertices, triangles, colours, offset = [], [], [], 0
for p, t, c in parts:
    vertices.append(p)
    triangles.append(t + offset)
    colours.append(np.full((len(p), 3), c))
    offset += len(p)
vertices, triangles, colours = np.vstack(vertices), np.vstack(triangles), np.vstack(colours)
middle = V[skin].mean(0) + [0, -0.06, 0]
views = [(0, 0), (-35, 0), (35, 0), (-70, 5)]
views2 = [(90, 0), (150, 10), (180, 5), (25, 35)]
save(
    "torso.png",
    np.concatenate(
        [
            preview(
                vertices - middle,
                triangles,
                v,
                centre=(0, 0, 0),
                span=0.52,
                size=(460, 480),
                colors=colours,
                light=(0.6, 0.6, 0.5),
            )
            for v in (views, views2)
        ],
        0,
    ),
)
