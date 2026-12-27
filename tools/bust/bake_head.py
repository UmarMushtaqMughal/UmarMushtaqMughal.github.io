"""The texture of the head: the photo where the camera saw the skin, invented skin and beard everywhere else."""

import cv2
import numpy as np
from scipy import ndimage

from baking import LUMINANCE, Sharp, encoded, spread, texels
from common import FOCAL, STEPS, Head, Raycaster, project, save
from surface import sample, smoothstep

low = np.load(STEPS / "lowpoly.npz")
V, F, UV = low["vertices"], low["triangles"], low["uv"]
masks = np.load(STEPS / "masks.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
N = np.load(STEPS / "refined.npz")["normals_clean"]
neckline = np.load(STEPS / "cloth.npz")["neckline"]
albedo = np.load(STEPS / "albedo-head.npz")
S = Sharp("head")
colour_image = albedo["image"].astype(np.float64)
tone = albedo["tone"]
head = Head()
full = np.load(STEPS / "head.npz")["vertices"]


def warp(uv):
    """Give the face most of the texture: squeeze the sides, the neck and the crown."""

    def squeeze(t, inner, rate):
        a = np.abs(t)
        soft_ = 0.05
        over = np.where(
            a < inner - soft_, 0, np.where(a > inner + soft_, a - inner, (a - inner + soft_) ** 2 / (4 * soft_))
        )
        return np.sign(t) * (a - over * (1 - rate))

    u = squeeze(uv[:, 0] - 0.5, 0.20, 0.40)
    v = uv[:, 1] - 0.56
    v = np.where(v < 0, squeeze(v, 0.17, 0.45), squeeze(v, 0.20, 0.6))
    return np.stack([u, v], 1)


W0 = warp(UV)
box = np.array([W0.min(0) - 0.003, W0.max(0) + 0.003])
WIDTH = 1024
HEIGHT = int(round(WIDTH * (box[1, 1] - box[0, 1]) / (box[1, 0] - box[0, 0]) / 8) * 8)
uv = (W0 - box[0]) / (box[1] - box[0])
face, bary = texels(uv, F, WIDTH, HEIGHT)
covered = face >= 0
corner = F[np.maximum(face, 0)]
P = (V[corner] * bary[..., None]).sum(2)
shape = (HEIGHT, WIDTH)

source = low["source"]
vn = np.zeros((source.max() + 1, 3))
a, b, c = (V[F[:, i]] for i in range(3))
fn = np.cross(b - a, c - a)
for i in range(3):
    np.add.at(vn, source[F[:, i]], fn)
vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
vn = vn[source]
normal = (vn[corner] * bary[..., None]).sum(2)
normal /= np.maximum(np.linalg.norm(normal, axis=-1, keepdims=True), 1e-9)

pixel = project(P.reshape(-1, 3), FOCAL)
toward = -P / np.maximum(np.linalg.norm(P, axis=-1, keepdims=True), 1e-9)
facing = (normal * toward).sum(-1)
caster = Raycaster(V, F)
distance = np.linalg.norm(P, axis=-1).ravel()
hit, _, reach = caster.hit(np.zeros((HEIGHT * WIDTH, 3)), P.reshape(-1, 3) / np.maximum(distance, 1e-9)[:, None])
seen = ((hit < 0) | (reach > distance - 0.0016)).reshape(shape)
solid = cv2.erode(soft, np.ones((5, 5)))
within = sample(solid, pixel).reshape(shape)
limit = np.interp(pixel[:, 0], neckline[3:31, 0], neckline[3:31, 1] - 2).reshape(shape)
above = (limit - pixel[:, 1].reshape(shape)) / 4
trust = covered * seen * smoothstep(0.14, 0.44, facing) * smoothstep(0.55, 0.95, within) * np.clip(above, 0, 1)
trust = cv2.GaussianBlur(cv2.erode(trust.astype(np.float32), np.ones((3, 3))), (0, 0), 1.2).astype(np.float64) * covered

colour = S.look(pixel, colour_image).reshape(HEIGHT, WIDTH, 3)
beard = sample(masks["beard"], pixel).reshape(shape) * trust
# Strand noise: streaks along the direction in which the beard grows (down the chart, slightly backwards).
rng = np.random.default_rng(11)


def streaks(length, thick, lean):
    noise = rng.standard_normal(shape).astype(np.float32)
    noise = cv2.GaussianBlur(noise, (0, 0), thick)
    kernel = np.zeros((length * 2 + 1, length * 2 + 1), np.float32)
    for k in np.linspace(-1, 1, length * 8):
        cx, cy = length + k * length * np.sin(lean), length + k * length * np.cos(lean)
        kernel[int(round(cy)), int(round(cx))] += 1 - abs(k)
    out = cv2.filter2D(noise, -1, kernel / kernel.sum())
    return out / out.std()


# Pale light from the wall lies on the beard and the brows in the photo. Every texel there is a mix of hair, skin
# and wall: work out how much of it is skin, and leave the wall away.
HAIR = np.array([0.024, 0.0195, 0.0175])
WALL = np.array([1.0, 1.02, 1.08])


def skin_share(mixed, skin_colour):
    d = skin_colour - HAIR
    y = mixed - HAIR
    dd, dw, ww = (d * d).sum(-1), (d * WALL).sum(-1), (WALL * WALL).sum()
    yd, yw = (y * d).sum(-1), (y * WALL).sum(-1)
    det = np.maximum(dd * ww - dw**2, 1e-9)
    share, haze = (yd * ww - yw * dw) / det, (yw * dd - yd * dw) / det
    return np.clip(np.where(haze < 0, yd / np.maximum(dd, 1e-9), share), 0, 1)


row, column = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float64)


def inside(polygon, soft_edge):
    """A soft mask from a polygon in texels."""
    canvas = np.zeros(shape, np.uint8)
    cv2.fillPoly(canvas, [np.array(polygon, np.int32)], 255)
    return cv2.GaussianBlur(canvas, (0, 0), soft_edge).astype(np.float64) / 255


brows = np.maximum(
    inside(
        [
            (338, 214),
            (366, 180),
            (392, 178),
            (430, 196),
            (466, 226),
            (472, 254),
            (446, 258),
            (412, 226),
            (376, 212),
            (346, 224),
        ],
        5,
    ),
    inside(
        [
            (548, 254),
            (556, 222),
            (590, 196),
            (640, 176),
            (664, 178),
            (694, 206),
            (690, 222),
            (650, 216),
            (612, 222),
            (580, 254),
        ],
        5,
    ),
)
spot = np.exp(-((((column - 692) ** 2 + (row - 470) ** 2) / 8.0**2) ** 2))  # one pale blemish on the cheek
bare = spread(colour, np.where((trust > 0.985) & (beard < 0.12) & (brows < 0.02) & (spot < 0.01), 1.0, 0.0))
share = skin_share(colour, bare)
level = colour @ LUMINANCE
hazy = 0.92 * np.clip(beard * 2.0, 0, 1) * smoothstep(0.028, 0.07, level)
hair_grain = np.clip(level / np.maximum(cv2.GaussianBlur(level, (0, 0), 2.5), 1e-3), 0.55, 1.7) ** 0.8
cleared = (HAIR + share[..., None] * (bare - HAIR)) * hair_grain[..., None]
colour = colour * (1 - hazy[..., None]) + cleared * hazy[..., None]
# The bar of the glasses covered part of the brows; what is left of them is too pale.
left_side = column < WIDTH / 2
brow_hairs = np.where(left_side, streaks(7, 0.5, -0.95), streaks(7, 0.5, 0.95))
dense = np.clip(((1 - share) * 1.45 - 0.10) * (0.92 + 0.20 * brow_hairs), 0, 0.90)
colour = (
    colour * (1 - brows[..., None])
    + (bare * (1 - dense[..., None]) + HAIR * 1.25 * dense[..., None]) * brows[..., None]
)

# Lint and shining single hairs in the dense part of the beard.
level = colour @ LUMINANCE
calm = cv2.GaussianBlur(
    cv2.morphologyEx(level.astype(np.float32), cv2.MORPH_OPEN, np.ones((5, 5))), (0, 0), 1.0
).astype(np.float64)
shiny = (
    smoothstep(1.35, 2.2, level / np.maximum(calm, 0.012))
    * smoothstep(0.75, 0.95, cv2.GaussianBlur((level < 0.06).astype(np.float32), (0, 0), 5))
    * np.clip(beard * 2, 0, 1)
)
colour = (
    colour * (1 - 0.85 * shiny[..., None]) + (calm[..., None] * np.array([1.15, 0.96, 0.88])) * 0.85 * shiny[..., None]
)

# The lower lip lies partly in the shadow of the upper one. The site casts that shadow itself.
away = (column - 512) / 66
seam = 539.4 - 1.6 * away**2
under = 555.2 - 13.5 * away**2
lip = (
    smoothstep(seam - 0.6, seam + 0.8, row)
    * (1 - smoothstep(under - 1.5, under + 1.5, row))
    * smoothstep(1.06, 0.94, np.abs(away))
)
depth_in_lip = np.clip((row - seam) / np.maximum(under - seam, 1), 0, 1)
lip_colour = (
    np.array([0.295, 0.118, 0.090])
    * ((0.66 + 0.34 * smoothstep(0, 0.5, depth_in_lip)) * (1 - 0.22 * away**2))[..., None]
)
level = colour @ LUMINANCE
grain_of_lip = np.clip(level / np.maximum(cv2.GaussianBlur(level, (0, 0), 2.5), 1e-3), 0.82, 1.2) ** 0.6
fix = lip * smoothstep(1.0, 0.7, level / np.maximum(lip_colour @ LUMINANCE, 1e-3))
colour = colour * (1 - fix[..., None]) + lip_colour * grain_of_lip[..., None] * fix[..., None]
corners = (
    smoothstep(under - 2, under + 1, row)
    * smoothstep(560, 553, row)
    * smoothstep(1.05, 0.9, np.abs(away))
    * smoothstep(0.45, 0.6, np.abs(away))
)
level = colour @ LUMINANCE
corners = corners * smoothstep(0.20, 0.12, level)
colour = colour * (1 - corners[..., None]) + bare * np.array([0.74, 0.70, 0.68]) * corners[..., None]

colour = colour * (1 - spot[..., None]) + bare * spot[..., None]

# --- beard and sideburns that the camera could not see --------------------------------------------
ears = full[head.groups["ears"] > 0.5]


def side_beard(sign):
    """Density of the beard on one side of the head, painted on the 3D surface (metres, photo camera space)."""
    ear = ears[np.sign(ears[:, 0] - 0.001) == sign]
    front = ear[:, 2].max()  # where the ear starts
    lobe = np.quantile(ear[:, 1], 0.06)
    top = np.quantile(ear[:, 1], 0.94)
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    here = np.sign(x - 0.001) == sign
    # Sideburn: a strip in front of the ear, wider towards the jaw.
    down = np.clip((top - y) / (top - lobe), 0, 1)
    wide = 0.021 + 0.026 * smoothstep(0.35, 1.0, down)
    strip = (
        smoothstep(front - 0.004, front + 0.002, z)
        * (1 - smoothstep(front + wide - 0.006, front + wide + 0.006, z))
        * (y > lobe - 0.004)
    )
    # Jaw: from under the ear lobe forward, down to the edge of the jaw.
    edge = np.interp(
        z,
        [front - 0.02, front + 0.01, front + 0.045, front + 0.09],
        [lobe - 0.013, lobe - 0.034, lobe - 0.052, lobe - 0.066],
    )
    upper = np.interp(
        z,
        [front - 0.01, front + 0.02, front + 0.05, front + 0.09],
        [lobe + 0.004, lobe + 0.012, lobe - 0.014, lobe - 0.03],
    )
    jaw = (
        smoothstep(edge - 0.005, edge + 0.004, y)
        * (1 - smoothstep(upper - 0.007, upper + 0.009, y))
        * smoothstep(front - 0.016, front - 0.004, z)
    )
    return here * np.maximum(strip * smoothstep(top + 0.030, top + 0.018, y), jaw)


painted = np.maximum(side_beard(1), side_beard(-1)) * covered
painted = cv2.GaussianBlur(painted.astype(np.float32), (0, 0), 3).astype(np.float64)
sure = (trust > 0.985).astype(np.float64)
reached = spread(beard, sure)
away_from = ndimage.distance_transform_edt(sure < 0.5)
lower = smoothstep(-0.012, -0.022, P[..., 1])  # only below the cheeks, not at the temples
density = np.maximum(beard, painted * (1 - trust) * 0.93 + painted * trust * beard)
density = np.maximum(density, (1 - trust) * np.clip(reached * 1.15, 0, 0.95) * np.exp(-((away_from / 26) ** 2)) * lower)
# Thin lines along the ears are no beard.
sides = np.abs(column / WIDTH - 0.5) > 0.3
density = np.where(
    sides, cv2.morphologyEx(density.astype(np.float32), cv2.MORPH_OPEN, np.ones((9, 9))), density
).astype(np.float64)
# The photo's beard fades out just before the outline of the face, where the wall was brightest. Close that gap.
closed = cv2.morphologyEx(
    density.astype(np.float32), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (45, 45))
)
closed = (
    cv2.GaussianBlur(closed, (0, 0), 4).astype(np.float64)
    * smoothstep(0.17, 0.22, np.abs(column / WIDTH - 0.5))
    * covered
)
gap = smoothstep(0.06, 0.30, closed - density) * smoothstep(0.17, 0.22, np.abs(column / WIDTH - 0.5))
density = np.maximum(density, closed * 0.95)

half = np.arange(WIDTH)[None] < WIDTH / 2
hairs = np.where(half, streaks(8, 0.45, -0.32), streaks(8, 0.45, 0.32)) + 0.7 * np.where(
    half, streaks(6, 0.4, 0.15), streaks(6, 0.4, -0.15)
)
hairs /= hairs.std()

not_beard = spread(colour, np.where((trust > 0.985) & (sample(masks["beard"], pixel).reshape(shape) < 0.12), 1.0, 0.0))
grain = cv2.GaussianBlur(rng.standard_normal(shape).astype(np.float32), (0, 0), 0.9)
grain /= grain.std()
blotch = cv2.GaussianBlur(rng.standard_normal(shape).astype(np.float32), (0, 0), 7)
blotch /= blotch.std()
skin = (not_beard * 0.6 + tone * 0.4) * (1 + 0.05 * grain + 0.03 * blotch)[..., None]
dark = np.array([0.021, 0.017, 0.016]) * (1 + 0.9 * smoothstep(-0.2, -2.0, hairs))[..., None]
cover = np.clip(density * (0.90 + 0.13 * hairs), 0, 0.97)
invented = skin * (1 - cover[..., None]) + dark * cover[..., None]
# The inner corners of the eyes lie in deep shadow in the photo. The site makes its own shadows there.
for sign, group in ((1, "left_orbital_region"), (-1, "right_orbital_region")):
    zone = full[head.groups[group] > 0.5]
    inner = zone[np.argmin(np.abs(zone[:, 0]))]
    spot = np.exp(
        -(
            ((P[..., 0] - inner[0] * 1.02) / 0.009) ** 2
            + ((P[..., 1] - (inner[1] - 0.002)) / 0.013) ** 2
            + ((P[..., 2] - inner[2]) / 0.016) ** 2
        )
    )
    level = colour @ LUMINANCE
    aim = tone @ LUMINANCE
    lift = np.clip(aim * 0.72 / np.maximum(level, 1e-3), 1, 2.4) ** (0.85 * spot)
    warm = colour / np.maximum(level, 1e-3)[..., None]
    calmed = warm * (1 - 0.6 * spot[..., None]) + (tone / aim) * 0.6 * spot[..., None]
    colour = calmed * (level * lift)[..., None]
edge = cv2.GaussianBlur(np.where(trust > 0.6, 1.0, 0.0).astype(np.float32), (0, 0), 5).astype(np.float64)
blend = trust * smoothstep(0.1, 0.8, edge) * (1 - gap)
result = colour * blend[..., None] + invented * (1 - blend[..., None])
# Lashes: a dark line along the edge of the upper lid, stronger towards the temple, and a faint one below.
for centre_x, centre_y, half_x, half_y, temple in ((395.0, 282.5, 38.0, 31.0, -1), (628.8, 282.5, 38.5, 31.0, 1)):
    across, down = (column - centre_x) / half_x, (row - centre_y) / half_y
    ring = np.hypot(across, down)
    # Shadows in the creases came out orange in the photo.
    glowing = smoothstep(3.2, 5.0, result[..., 0] / np.maximum(result[..., 2], 1e-3)) * smoothstep(2.4, 1.9, ring)
    brown = (result @ LUMINANCE)[..., None] * np.array([1.62, 0.87, 0.56])
    result = result * (1 - 0.8 * glowing[..., None]) + brown * 0.8 * glowing[..., None]
    outer = smoothstep(-0.9, 0.5, across * temple)
    upper = (
        np.exp(-(((ring - 1.035) / (0.045 + 0.030 * outer)) ** 2))
        * smoothstep(0.12, -0.25, down)
        * (0.62 + 0.30 * outer)
    )
    lower = np.exp(-(((ring - 1.03) / 0.035) ** 2)) * smoothstep(-0.05, 0.35, down) * (0.10 + 0.32 * outer)
    lash = np.clip(upper + lower, 0, 0.92)[..., None]
    result = result * (1 - lash) + np.array([0.018, 0.013, 0.012]) * lash

result = spread(result, covered.astype(np.float64)) * (1 - covered[..., None]) + result * covered[..., None]

# --- fine relief ----------------------------------------------------------------------------------
broad = np.stack([ndimage.gaussian_filter(N[..., k], 5.0) for k in range(3)], -1)
fine = ndimage.gaussian_filter(N, (0.5, 0.5, 0)) - broad
detail = sample(fine, pixel).reshape(HEIGHT, WIDTH, 3)
behind_glass = smoothstep(0.0, 0.5, sample((masks["lens"] > 0).astype(float), pixel).reshape(shape))
detail = detail * (1 - 0.3 * behind_glass[..., None])
target = normal + 1.05 * detail * blend[..., None]
e1 = V[F[:, 1]] - V[F[:, 0]]
e2 = V[F[:, 2]] - V[F[:, 0]]
d1 = uv[F[:, 1]] - uv[F[:, 0]]
d2 = uv[F[:, 2]] - uv[F[:, 0]]
size = np.array([1.0, HEIGHT / WIDTH])
d1, d2 = d1 * size, d2 * size
det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
det = np.where(np.abs(det) < 1e-14, 1e-14, det)
along_u = (e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det[:, None]
along_v = (e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det[:, None]
tu = along_u[np.maximum(face, 0)]
tu = tu - normal * (tu * normal).sum(-1, keepdims=True)
tu /= np.maximum(np.linalg.norm(tu, axis=-1, keepdims=True), 1e-9)
tv = np.cross(normal, tu)
tv *= np.sign((tv * along_v[np.maximum(face, 0)]).sum(-1, keepdims=True))
nx, ny, nz = (target * tu).sum(-1), (target * tv).sum(-1), np.maximum((target * normal).sum(-1), 0.2)
nx, ny = nx / nz, ny / nz
# The finest relief (pores, single hairs) is worked out from the colours by the shader; the file keeps the folds.
nx, ny = np.clip(nx, -1.0, 1.0), np.clip(ny, -1.0, 1.0)
nx, ny = (np.where(covered, k, 0) for k in (nx, ny))

np.savez_compressed(
    STEPS / "bake-head.npz",
    colour=result.astype(np.float32),
    slope=np.stack([nx, ny], -1).astype(np.float32),
    density=density.astype(np.float32),
    uv=uv,
)
print("share of the texture that comes from the photo", blend[covered].mean().round(2))
save("bake-head.png", (encoded(result) * 255).astype(np.uint8))
save(
    "bake-slope.png",
    (np.dstack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, np.full(shape, 0.5)]).clip(0, 1) * 255).astype(np.uint8),
)
