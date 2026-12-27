"""The texture of the hair on its flat map."""

import cv2
import numpy as np
from scipy import ndimage

from baking import Sharp, encoded
from common import FOCAL, STEPS, Raycaster, photo, project, save
from scalp import directions
from surface import sample, smoothstep

SIZE = 512
data = np.load(STEPS / "hair.npz")
mesh = np.load(STEPS / "hair-mesh.npz")
centre = np.load(STEPS / "scalp-centre.npy")
masks = np.load(STEPS / "masks.npz")
soft = np.load(STEPS / "cutout.npz")["soft"]
N = np.load(STEPS / "refined.npz")["normals_clean"]
flow_data = np.load(STEPS / "flow.npz")
S = Sharp("head")
G = int(data["size"])
R = data["radius"]

axis = (np.arange(SIZE) + 0.5) / SIZE * 2 - 1
U, W = np.meshgrid(axis, -axis)
D = directions(U, W)
at = lambda field, u, w: ndimage.map_coordinates(
    field, [(1 - w) / 2 * (G - 1), (u + 1) / 2 * (G - 1)], order=1, mode="nearest"
)
radius = at(np.nan_to_num(R), U, W)
P = centre + D * radius[..., None]
e = 2 / SIZE
Pu = (centre + directions(U + e, W) * at(R, U + e, W)[..., None]) - (
    centre + directions(U - e, W) * at(R, U - e, W)[..., None]
)
Pv = (centre + directions(U, W + e) * at(R, U, W + e)[..., None]) - (
    centre + directions(U, W - e) * at(R, U, W - e)[..., None]
)
normal = np.cross(Pu, Pv)
normal /= np.maximum(np.linalg.norm(normal, axis=-1, keepdims=True), 1e-12)
normal *= np.sign((normal * D).sum(-1, keepdims=True))
tu = Pu - normal * (Pu * normal).sum(-1, keepdims=True)
tu /= np.maximum(np.linalg.norm(tu, axis=-1, keepdims=True), 1e-12)
tv = np.cross(normal, tu)
tv *= np.sign((tv * Pv).sum(-1, keepdims=True))

pixel = project(P.reshape(-1, 3), FOCAL)
toward = -P / np.linalg.norm(P, axis=-1, keepdims=True)
facing = (normal * toward).sum(-1)
caster = Raycaster(mesh["vertices"], mesh["triangles"])
distance = np.linalg.norm(P, axis=-1).ravel()
hit, _, reach = caster.hit(np.zeros((SIZE * SIZE, 3)), P.reshape(-1, 3) / distance[:, None])
seen = ((hit < 0) | (reach > distance - 0.003)).reshape(SIZE, SIZE)
hair_mask = masks["hair"] | ((soft > 0.75) & (np.mgrid[0:1024, 0:1024][0] < 330) & (photo().mean(-1) < 115))
solid = ndimage.gaussian_filter(ndimage.binary_erosion(hair_mask, iterations=3).astype(float), 1.0)
trust = seen * smoothstep(0.12, 0.42, facing) * smoothstep(0.3, 0.8, sample(solid, pixel).reshape(SIZE, SIZE))
trust = cv2.GaussianBlur(cv2.erode(trust.astype(np.float32), np.ones((3, 3))), (0, 0), 3).astype(np.float64)
colour = S.look(pixel).reshape(SIZE, SIZE, 3)
# Skin that shines through at the hairline is not hair.
trust = trust * ndimage.gaussian_filter(smoothstep(0.07, 0.02, colour[..., 0] - colour[..., 2]), 1.5)

# Real hair is dark brown; the bright, violet parts are reflections. Keep only a hint of them.
grey = colour @ [0.2126, 0.7152, 0.0722]
brown = np.array([1.16, 0.96, 0.86])
matte = np.minimum(grey, 0.030 + (grey - 0.030) * 0.42)
real = (matte[..., None] * brown) * 0.8 + colour * (matte / np.maximum(grey, 1e-6))[..., None] * 0.2

flow = np.stack([ndimage.zoom(flow_data["flow"][..., k], SIZE / 256, order=1) for k in (0, 1)], -1)
flow /= np.maximum(np.linalg.norm(flow, axis=-1, keepdims=True), 1e-9)


def trails(length, thick, seed, bend=0.0):
    rng = np.random.default_rng(seed)
    noise = ndimage.gaussian_filter(rng.standard_normal((SIZE, SIZE)), thick, mode="wrap")
    c, s = np.cos(bend), np.sin(bend)
    f = np.stack([flow[..., 0] * c - flow[..., 1] * s, flow[..., 0] * s + flow[..., 1] * c], -1)
    total, count = noise.copy(), 1
    for sign in (1, -1):
        y, x = np.mgrid[0:SIZE, 0:SIZE].astype(float)
        for _ in range(length):
            fx = ndimage.map_coordinates(f[..., 0], [y, x], order=1, mode="nearest")
            fy = ndimage.map_coordinates(f[..., 1], [y, x], order=1, mode="nearest")
            x += sign * fx * 0.9
            y -= sign * fy * 0.9
            total += ndimage.map_coordinates(noise, [y, x], order=1, mode="nearest")
            count += 1
    out = total / count
    return (out - out.mean()) / out.std()


strands = 0.62 * trails(22, 0.35, 1, 0.05) + 0.5 * trails(16, 0.6, 2, -0.10) + 0.55 * trails(30, 1.7, 3)
strands /= strands.std()
level = np.exp(np.log(np.maximum(matte, 1e-4))[trust > 0.95].mean())
invented = level * 0.95 * np.exp(0.36 * strands)[..., None] * brown
# Broad differences in brightness are the light of the photo. The site brings its own, so only the strands stay.
tone = np.log(np.maximum(real @ [0.2126, 0.7152, 0.0722], 1e-4))
sure = trust * smoothstep(0.35, 0.05, real[..., 0] - real[..., 2]) + 1e-6
near = lambda values, reach: ndimage.gaussian_filter(values * sure, reach) / ndimage.gaussian_filter(sure, reach)
broad_tone = near(tone, 9)
real = real * np.exp((np.log(level) - broad_tone) * 0.9)[..., None]
# Where the photo shows nothing but darkness, strands have to be invented as well.
contrast = np.sqrt(near((tone - broad_tone) ** 2, 6))
real = real * np.exp(0.36 * strands * smoothstep(0.34, 0.16, contrast))[..., None]
result = real * trust[..., None] + invented * (1 - trust[..., None])

# Relief: waves from the measured normals. The shader works out the strands from the brightness.
broad = np.stack([ndimage.gaussian_filter(N[..., k], 6.0) for k in range(3)], -1)
detail = sample(ndimage.gaussian_filter(N, (0.6, 0.6, 0)) - broad, pixel).reshape(SIZE, SIZE, 3)
nx, ny = (detail * tu).sum(-1) * trust, (detail * tv).sum(-1) * trust
nx, ny = np.clip(nx, -1.0, 1.0), np.clip(ny, -1.0, 1.0)
np.savez_compressed(
    STEPS / "bake-hair.npz", colour=result.astype(np.float32), slope=np.stack([nx, ny], -1).astype(np.float32)
)
save("bake-hair.png", (encoded(result * 2.2) * 255).astype(np.uint8))
