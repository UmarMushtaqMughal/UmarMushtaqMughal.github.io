"""A light mesh of the head with texture coordinates and the movement of the eyelids."""

import fast_simplification
import numpy as np
import trimesh

from common import STEPS, Head, preview, rodrigues, save

head = Head()
rig = Head("gnm_openxr_head.npz")  # the same mesh, with movements that have names
V = np.load(STEPS / "head.npz")["vertices"]
keep = np.load(STEPS / "torso.npz")["skin_triangles"]
first = np.load(STEPS / "first.npz")
pose = first["pose"]
turn = rodrigues(pose[:3]) @ rodrigues(pose[3:6])

# No inside of the mouth, no sockets behind the eyeballs.
sock = head.groups["mouth_sock"] > 0.5
keep = keep[~sock[keep].any(1)]
used = np.unique(keep)
remap = -np.ones(len(V), int)
remap[used] = np.arange(len(used))
P, F = V[used], remap[keep]

low, low_f = fast_simplification.simplify((P * 1000).astype(np.float32), F.astype(np.int32), target_count=7600, agg=4)
low = low.astype(np.float64) / 1000

# Carry everything the full mesh knows over to the light one.
full = trimesh.Trimesh(P, F, process=False)
closest, gap, face = trimesh.proximity.closest_point(full, low)
print("triangles", len(F), "->", len(low_f), "largest distance (mm)", (gap.max() * 1000).round(2))
bary = trimesh.triangles.points_to_barycentric(P[F[face]], closest).clip(0, 1)
bary /= bary.sum(1, keepdims=True)
corner = used[F[face]]
carry = lambda field: (field[corner] * (bary[..., None] if field.ndim > 1 else bary)).sum(1)

closing = {}
for eye in ("eyes_closed_l", "eyes_closed_r"):
    closing[eye] = carry(rig.expression[rig.expression_names.index(eye)] @ turn.T)
turning = carry(head.weights[1] + head.weights[2] + head.weights[3])  # how much a vertex follows the head

# Texture coordinates per corner of the light triangles, taken from the full triangle under each corner.
lookup = {tuple(t): i for i, t in enumerate(map(tuple, head.triangles))}
full_uv = np.array([head.triangle_uvs[lookup[tuple(t)]] for t in keep])
uv_low = (full_uv[face] * bary[..., None]).sum(1)
spread = uv_low[low_f]
wide = np.ptp(spread[..., 0], axis=1) > 0.4
extra, extra_uv, tri = [], [], low_f.copy()
for t in np.where(wide)[0]:
    for k in range(3):
        if uv_low[tri[t, k], 0] < 0.5:
            extra.append(tri[t, k])
            extra_uv.append([0.99, uv_low[tri[t, k], 1]])
            tri[t, k] = len(low) + len(extra) - 1
source_index = np.concatenate([np.arange(len(low)), np.array(extra, int)])
low_all = low[source_index]
uv_all = np.vstack([uv_low, np.array(extra_uv).reshape(-1, 2)])
np.savez(
    STEPS / "lowpoly.npz",
    vertices=low_all,
    triangles=tri,
    uv=uv_all,
    source=source_index,
    turning=turning[source_index],
    groups_lip=carry((head.groups["upper_lip"] + head.groups["lower_lip"]).astype(float))[source_index],
    **{f"shape_{k}": v[source_index] for k, v in closing.items()},
)
joints = head.joints + np.tensordot(first["shape"][:173], head.joint_identity[:173], 1)
world_neck = rodrigues(pose[:3])
neck = joints[0] + pose[6:9]
head_joint = neck + world_neck @ (joints[1] - joints[0])
np.savez(STEPS / "joints.npz", neck=neck, head=head_joint)
middle = V[used].mean(0)
save(
    "lowpoly.png",
    np.concatenate(
        [
            preview(
                low_all - middle,
                tri,
                [(0, 0), (-35, 0), (35, 0), (80, 0)],
                centre=(0, 0.01, 0.0),
                span=0.3,
                light=(0.6, 0.6, 0.5),
            ),
            preview(
                low_all + closing["eyes_closed_l"][source_index] + closing["eyes_closed_r"][source_index] - middle,
                tri,
                [(0, 0), (-35, 0), (35, 0), (80, 0)],
                centre=(0, 0.01, 0.0),
                span=0.3,
                light=(0.6, 0.6, 0.5),
            ),
        ],
        0,
    ),
)
