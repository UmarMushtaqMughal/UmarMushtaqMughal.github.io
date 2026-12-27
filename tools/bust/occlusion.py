"""How much of its surroundings every point can see. These soft shadows never change, so they are worked out once."""

import numpy as np

from common import STEPS, Raycaster, vertex_normals

low = np.load(STEPS / "lowpoly.npz")
torso = np.load(STEPS / "torso.npz")
hair_mesh = np.load(STEPS / "hair-mesh.npz")

parts = {
    "skin": (low["vertices"], low["triangles"]),
    "hair": (hair_mesh["vertices"], hair_mesh["triangles"]),
    "front": (torso["small"], torso["small_triangles"]),
    "back": (torso["back"], torso["back_triangles"]),
}
vertices, triangles, offset = [], [], 0
for v, t in parts.values():
    vertices.append(v)
    triangles.append(t + offset)
    offset += len(v)
caster = Raycaster(np.vstack(vertices), np.vstack(triangles))
rng = np.random.default_rng(1)
RAYS = 160
u1, u2 = rng.random(RAYS), rng.random(RAYS)
local = np.stack([np.sqrt(u1) * np.cos(2 * np.pi * u2), np.sqrt(u1) * np.sin(2 * np.pi * u2), np.sqrt(1 - u1)], 1)


def openness(points, normals, reach=0.09, lift=0.0012):
    helper = np.where(np.abs(normals[:, :1]) > 0.8, [[0.0, 1.0, 0.0]], [[1.0, 0.0, 0.0]])
    t = np.cross(helper, normals)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    b = np.cross(normals, t)
    total = np.zeros(len(points))
    for ray in local:
        d = t * ray[0] + b * ray[1] + normals * ray[2]
        face, _, far = caster.hit(points + normals * lift, d)
        total += np.where(face < 0, 1.0, np.clip(far / reach, 0, 1) ** 0.7)
    return total / RAYS


source = low["source"]
n = np.zeros((source.max() + 1, 3))
F, V = low["triangles"], low["vertices"]
fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
for i in range(3):
    np.add.at(n, source[F[:, i]], fn)
n = (n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12))[source]
skin = openness(V, n)
front_normals = vertex_normals(torso["small"], torso["small_triangles"])
front = openness(torso["small"], front_normals)
np.savez(STEPS / "occlusion.npz", skin=skin, front=front)
