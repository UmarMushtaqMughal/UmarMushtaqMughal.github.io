"""Folders, the GNM head model, and a small ray caster that also draws previews."""

from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parents[1] / "src" / "assets"
WORK = HERE / ".work"  # not in git: the photo, the downloaded models and what every step leaves behind
MODELS = WORK / "models"
STEPS = WORK / "steps"
VIEWS = WORK / "views"
PHOTO = WORK / "photo"

FOCAL = 2350.0  # focal length of the photo in pixels; of several that were tried it fits the landmarks best


def photo():
    return cv2.cvtColor(cv2.imread(str(PHOTO)), cv2.COLOR_BGR2RGB)


def save(name, array):
    """Keep a picture to look at."""
    cv2.imwrite(str(VIEWS / name), cv2.cvtColor(np.asarray(array), cv2.COLOR_RGB2BGR))


def rodrigues(vector):
    return cv2.Rodrigues(np.asarray(vector, np.float64))[0]


class Head:
    """GNM Head: linear bases for identity and expression, and a skeleton of four joints. All lengths are metres."""

    def __init__(self, name="gnm_head.npz"):
        data = np.load(MODELS / name, allow_pickle=True)
        self.template = data["template_vertex_positions"].astype(np.float64)
        self.joints = data["template_joint_positions"].astype(np.float64)
        self.identity = data["vertex_identity_basis"].astype(np.float64)
        self.joint_identity = data["joint_identity_basis"].astype(np.float64)
        self.expression = data["expression_basis"].astype(np.float64)
        self.expression_names = [str(n) for n in data["expression_names"]]
        self.parents = data["joint_parent_indices"]
        self.weights = data["skinning_weights"].astype(np.float64)
        self.correctives = data["pose_correctives_regressor"].astype(np.float64)
        self.triangles = data["triangles"]
        self.triangle_uvs = data["triangle_uvs"].astype(np.float64)
        self.groups = {str(n): data["vertex_groups"][i] for i, n in enumerate(data["vertex_group_names"])}


def vertex_normals(vertices, triangles):
    a, b, c = (vertices[triangles[:, i]] for i in range(3))
    face = np.cross(b - a, c - a)
    normals = np.zeros_like(vertices)
    for i in range(3):
        np.add.at(normals, triangles[:, i], face)
    return normals / np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)


class Raycaster:
    def __init__(self, vertices, triangles):
        from embreex.mesh_construction import TriangleMesh
        from embreex.rtcore_scene import EmbreeScene

        self.vertices = np.asarray(vertices, np.float64)
        self.triangles = np.asarray(triangles, np.int64)
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, self.vertices[self.triangles].astype(np.float32))

    def hit(self, origins, directions):
        """First triangle on every ray (-1 for none), where in it, and how far away."""
        result = self.scene.run(origins.astype(np.float32), directions.astype(np.float32), output=True)
        u, v = result["u"].astype(np.float64), result["v"].astype(np.float64)
        return result["primID"].astype(np.int64), np.stack([1 - u - v, u, v], 1), result["tfar"].astype(np.float64)


def project(points, focal=FOCAL):
    """Where the photo's camera sees a point. It sits at the origin and looks along -z; rows count downwards."""
    depth = -points[:, 2]
    return np.stack([512 + focal * points[:, 0] / depth, 512 - focal * points[:, 1] / depth], 1)


def sight(pixels, unit=True):
    """Lines of sight through pixels of the photo."""
    pixels = np.asarray(pixels, np.float64)
    x, y = (pixels[..., 0] - 512) / FOCAL, (512 - pixels[..., 1]) / FOCAL
    rays = np.stack([x, y, -np.ones_like(x)], -1)
    return rays / np.linalg.norm(rays, axis=-1, keepdims=True) if unit else rays


def preview(
    vertices, triangles, views, size=(420, 520), centre=(0, 0.25, 0.02), span=0.42, colors=None, light=(-0.35, 0.5, 0.8)
):
    """Shaded pictures from several (yaw, pitch) angles in degrees, side by side."""
    caster = Raycaster(vertices, triangles)
    normals = vertex_normals(caster.vertices, caster.triangles)
    lamp = np.asarray(light) / np.linalg.norm(light)
    width, height = size
    panels = []
    for yaw, pitch in np.radians(views):
        back = np.array([np.sin(yaw) * np.cos(pitch), np.sin(pitch), np.cos(yaw) * np.cos(pitch)])
        right = np.array([np.cos(yaw), 0, -np.sin(yaw)])
        up = np.cross(back, right)
        x = (np.arange(width) + 0.5 - width / 2) / height * span
        y = (height / 2 - np.arange(height) - 0.5) / height * span
        gx, gy = np.meshgrid(x, y)
        direction = gx.ravel()[:, None] * right + gy.ravel()[:, None] * up - back * 1.2
        direction /= np.linalg.norm(direction, axis=1, keepdims=True)
        face, weights, _ = caster.hit(np.tile(np.asarray(centre) + back * 1.2, (len(direction), 1)), direction)
        inside = face >= 0
        corner = caster.triangles[face[inside]]
        n = (normals[corner] * weights[inside][:, :, None]).sum(1)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        base = 0.72 if colors is None else (colors[corner] * weights[inside][:, :, None]).sum(1)
        shade = np.full((len(face), 3), 0.92)
        shade[inside] = base * (0.25 + 0.8 * np.clip(n @ lamp, 0, 1))[:, None]
        panels.append((shade.reshape(height, width, 3).clip(0, 1) * 255).astype(np.uint8))
    return np.concatenate(panels, 1)
