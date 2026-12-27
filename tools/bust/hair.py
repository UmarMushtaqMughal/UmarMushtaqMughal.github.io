"""The volume of the hair: measured where the photo shows it, invented at the back."""

import cv2
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from scipy import ndimage

from common import FOCAL, STEPS, Head, Raycaster, photo, preview, project, save, sight
from scalp import REACH, chart, directions, polar_point
from surface import sample

SIZE = 129
head = Head()
data = np.load(STEPS / "head.npz")
V, N = data["vertices"], data["normals_clean"]
centre = np.load(STEPS / "scalp-centre.npy")
masks = np.load(STEPS / "masks.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
T = head.triangles
skin = head.groups["skin"] > 0.5
ears = head.groups["ears"] > 0.5
line = np.load(STEPS / "hairline.npz")

axis = np.linspace(-1, 1, SIZE)
U, W = np.meshgrid(axis, axis[::-1])
D = directions(U, W)
disc = np.hypot(U, W) <= 1.0

# Skull radius in every direction (without the ears).
bare = T[(skin & ~ears)[T].all(1)]
caster = Raycaster(V, bare)
flat = D.reshape(-1, 3)
face, _, reach = caster.hit(np.repeat(centre[None], len(flat), 0), flat)
skull = np.where(face >= 0, reach, np.nan).reshape(SIZE, SIZE)
bad = np.isnan(skull) | (skull > 0.2)
nearest = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
skull = skull[nearest[0], nearest[1]]
skull = np.where(bad, ndimage.gaussian_filter(skull, 3), skull)

# Hairline: the photo's own line in front, a natural line around the ears and across the nape.
front = chart(line["points"] - centre)
azimuth = np.degrees(np.arctan2(front[:, 0], -front[:, 1]))
angle = np.hypot(front[:, 0], front[:, 1]) * REACH
order = np.argsort(azimuth)
azimuth, angle = azimuth[order], angle[order]
bins = np.arange(-58, 60, 2.0)
smooth_front = []
for b in bins:
    near = np.abs(azimuth - b) < 1.6
    if near.any():
        smooth_front.append((b, np.quantile(angle[near], 0.8)))
smooth_front = np.array(smooth_front)
smooth_front[:, 1] = ndimage.gaussian_filter1d(ndimage.median_filter(smooth_front[:, 1], 5), 1.0)
right_side = [
    (62, 79),
    (66, 83.5),
    (70, 89),
    (73.5, 97),
    (76.5, 107),
    (79, 113),
    (82.5, 107),
    (85, 98.5),
    (92, 94.5),
    (101, 95.5),
    (109, 100),
    (114.5, 108),
    (118, 118),
    (126, 126),
    (140, 129),
    (160, 130.5),
    (180, 131),
]
left_side = [(-a, p) for a, p in right_side[:-1]]
outline = [tuple(p) for p in smooth_front] + right_side + left_side[::-1]
polygon = np.array([polar_point(a, p) for a, p in outline])
grid_px = lambda c: np.stack([(c[:, 0] + 1) / 2 * (SIZE - 1), (1 - c[:, 1]) / 2 * (SIZE - 1)], -1)
FINE = 8
fine = np.zeros((SIZE * FINE, SIZE * FINE), np.uint8)
cv2.fillPoly(fine, [np.round((grid_px(polygon) + 0.5) * FINE).astype(np.int32)], 255)
signed = ndimage.distance_transform_edt(fine > 0) - ndimage.distance_transform_edt(fine == 0)
signed = cv2.resize(signed.astype(np.float32), (SIZE, SIZE), interpolation=cv2.INTER_AREA) / FINE
unit = 2 / (SIZE - 1) * np.radians(REACH) * 0.1  # metres per grid step, roughly
distance = signed * unit
domain = distance > 0

# Expected thickness where nothing is visible.
az = np.degrees(np.arctan2(U, -W))
polar = np.hypot(U, W) * REACH
rear = np.clip((np.abs(az) - 90) / 60, 0, 1)
expected = 0.0168 + 0.002 * np.exp(-(((polar - 20) / 34) ** 2))
fade_from = 78 - 6 * rear
expected = expected * (1 - 0.72 * np.clip((polar - fade_from) / 48, 0, 1))
ramp = np.where(np.abs(az) < 62, 0.007, 0.018)
rise = np.clip(distance / ramp, 0, 1)
rise = np.sqrt(rise * (2 - rise))  # a rounded edge
# Nothing may stick out behind the outline of the photo.
room = np.full((SIZE, SIZE), 0.05)
solid = cv2.GaussianBlur(soft.astype(np.float32), (0, 0), 1.5)
for extra in np.arange(0.05, 0.0, -0.0005):
    p = project((centre + (skull + extra)[..., None] * D).reshape(-1, 3), FOCAL)
    outside = (sample(solid, p).reshape(SIZE, SIZE) < 0.5) & (p[:, 1].reshape(SIZE, SIZE) < 445)
    room[outside] = extra - 0.0005
room = ndimage.gaussian_filter(ndimage.minimum_filter(room, 3), 1.2)
expected = np.minimum(expected, np.maximum(room, 0.004))
prior = skull + np.where(domain, expected * rise, -0.006)

# Outline of the hair in the photo: the surface touches these lines of sight.
rows, silhouette = np.arange(258, 446), []
for y in rows:
    line_ = soft[y]
    inside = np.where(line_ > 0.5)[0]
    silhouette += [(inside.min() + 0.5, y + 0.5), (inside.max() + 0.5, y + 0.5)]
for x in range(420, 611):
    column = np.where(soft[:, x] > 0.5)[0]
    silhouette.append((x + 0.5, column.min() + 0.5))
silhouette = np.array(silhouette)
rays = sight(silhouette)

index = -np.ones((SIZE, SIZE), int)
index[disc] = np.arange(disc.sum())
count = disc.sum()
R = prior.copy()
hair_mask = masks["hair"] | (
    (soft > 0.6) & (np.mgrid[0:1024, 0:1024][0] < 330) & ~masks["hair"] & (photo().mean(-1) < 130)
)
deep = np.clip((ndimage.distance_transform_edt(hair_mask) - 1.5) / 5, 0, 1)


def interpolation_rows(coordinates):
    g = np.clip(grid_px(coordinates), 0, SIZE - 1.001)
    c0, r0 = np.floor(g[:, 0]).astype(int), np.floor(g[:, 1]).astype(int)
    fx, fy = g[:, 0] - c0, g[:, 1] - r0
    cols = np.stack([index[r0, c0], index[r0, c0 + 1], index[r0 + 1, c0], index[r0 + 1, c0 + 1]], 1)
    weights = np.stack([(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy], 1)
    ok = (cols >= 0).all(1)
    n = ok.sum()
    return sp.coo_matrix((weights[ok].ravel(), (np.repeat(np.arange(n), 4), cols[ok].ravel())), (n, count)).tocsr(), ok


pairs = [
    (np.s_[:, :-1], np.s_[:, 1:]),
    (np.s_[:-1, :], np.s_[1:, :]),
    (np.s_[:-1, :-1], np.s_[1:, 1:]),
    (np.s_[1:, :-1], np.s_[:-1, 1:]),
]
for round_ in range(8):
    S = centre + R[..., None] * D
    pixel = project(S.reshape(-1, 3), FOCAL)
    normal = sample(N, pixel).reshape(SIZE, SIZE, 3)
    toward = -S / np.linalg.norm(S, axis=-1, keepdims=True)
    depth_ok = np.clip(((D * toward).sum(-1) + 0.12) / 0.25, 0, 1)
    trust = sample(deep, pixel).reshape(SIZE, SIZE) * depth_ok * np.clip(distance / 0.004, 0, 1) * disc
    A_rows, b_rows = [], []
    for a, b in pairs:
        w = np.sqrt(np.minimum(trust[a], trust[b])) * (index[a] >= 0) * (index[b] >= 0)
        use = w > 0.02
        n = normal[a][use] + normal[b][use]
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        step = np.linalg.norm(S[b][use] - S[a][use], axis=1)
        scale = w[use] / np.maximum(step, 1e-4)
        k = use.sum()
        r = np.arange(k)
        A_rows.append(
            sp.coo_matrix(
                (
                    np.concatenate([(n * D[b][use]).sum(1) * scale, -(n * D[a][use]).sum(1) * scale]),
                    (np.concatenate([r, r]), np.concatenate([index[b][use], index[a][use]])),
                ),
                (k, count),
            )
        )
        b_rows.append(np.zeros(k))
    # Expected thickness: loose where the photo speaks, firm at the back, very firm below the hairline.
    firm = np.where(domain, 1 / np.where(trust > 0.3, 0.012, 0.006), 1 / 0.0003)[disc]
    A_rows.append(sp.diags(firm))
    b_rows.append(prior[disc] * firm)
    # Outline: the surface passes through the point of each line of sight that comes closest to the skull's middle.
    away = rays * (rays * centre).sum(1)[:, None] - centre
    A_sil, ok = interpolation_rows(chart(away))
    target = np.linalg.norm(away, axis=1)[ok]
    A_rows.append(A_sil / 0.0007)
    b_rows.append(target / 0.0007)
    # Smoothness.
    mid = index[1:-1, 1:-1]
    for left, right in ((index[1:-1, :-2], index[1:-1, 2:]), (index[:-2, 1:-1], index[2:, 1:-1])):
        use = (mid >= 0) & (left >= 0) & (right >= 0)
        k = use.sum()
        r = np.arange(k)
        edge = np.abs(distance[1:-1, 1:-1][use]) < 0.009
        w = np.where(edge, 1 / 0.004, 1 / 0.0004)
        A_rows.append(
            sp.coo_matrix(
                (
                    np.concatenate([w, w, -2 * w]),
                    (np.concatenate([r, r, r]), np.concatenate([left[use], right[use], mid[use]])),
                ),
                (k, count),
            )
        )
        b_rows.append(np.zeros(k))
    A = sp.vstack(A_rows).tocsr()
    b = np.concatenate(b_rows)
    new = spla.spsolve((A.T @ A).tocsc(), A.T @ b)
    change = np.abs(new - R[disc]).max()
    R[disc] = new
    if round_ in (0, 3, 7):
        thick = (R - skull)[disc & domain & (distance > 0.012)] * 1000
        print(
            round_,
            "largest change mm",
            round(change * 1000, 2),
            "thickness mm",
            np.quantile(thick, [0.02, 0.5, 0.98]).round(1),
            "outline error mm",
            np.abs(A_sil @ new - target).mean().round(5) * 1000,
        )

np.savez(STEPS / "hair.npz", radius=R, distance=distance, size=SIZE)
S = centre + R[..., None] * D
index_grid = np.arange(SIZE * SIZE).reshape(SIZE, SIZE)
use = distance > -0.006
quads = np.stack([index_grid[:-1, :-1], index_grid[1:, :-1], index_grid[1:, 1:], index_grid[:-1, 1:]], -1)
ok = (
    (use[:-1, :-1] | use[1:, :-1] | use[1:, 1:] | use[:-1, 1:])
    & disc[:-1, :-1]
    & disc[1:, :-1]
    & disc[1:, 1:]
    & disc[:-1, 1:]
)
q = quads[ok]
hair_triangles = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
points = S.reshape(-1, 3)
face_normal = np.cross(
    points[hair_triangles[0, 1]] - points[hair_triangles[0, 0]],
    points[hair_triangles[0, 2]] - points[hair_triangles[0, 0]],
)
if face_normal @ D.reshape(-1, 3)[hair_triangles[0, 0]] < 0:
    hair_triangles = hair_triangles[:, ::-1]
np.savez(STEPS / "hair-mesh.npz", vertices=points, triangles=hair_triangles)
everything = np.vstack([V, points])
triangles = np.vstack([T, hair_triangles + len(V)])
colours = np.vstack([np.full((len(V), 3), 0.72), np.full((len(points), 3), 0.36)])
middle = V[skin].mean(0)
rows = [
    preview(
        everything - middle,
        triangles,
        [(0, 0), (-35, 0), (35, 0), (90, 0)],
        centre=(0, 0.06, 0),
        span=0.33,
        colors=colours,
        light=(0.5, 0.6, 0.6),
    ),
    preview(
        everything - middle,
        triangles,
        [(-70, 8), (180, 0), (140, 15), (0, 60)],
        centre=(0, 0.06, 0),
        span=0.33,
        colors=colours,
        light=(-0.2, 0.7, -0.4),
    ),
]
save("hair.png", np.concatenate(rows, 0))
