"""Looking up pictures at points, and the neighbourhood of vertices."""

import numpy as np
import scipy.sparse as sp
from scipy import ndimage

from common import Raycaster


def sample(field, points):
    """Bilinear lookup of a photo-sized field at pixel positions (pixel centres at +0.5)."""
    at = [points[:, 1] - 0.5, points[:, 0] - 0.5]
    if field.ndim == 2:
        return ndimage.map_coordinates(field, at, order=1, mode="nearest")
    channels = [ndimage.map_coordinates(field[..., c], at, order=1, mode="nearest") for c in range(field.shape[2])]
    return np.stack(channels, 1)


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def visible_vertices(vertices, triangles, tolerance=0.0012):
    """Vertices that the photo's camera can see."""
    distance = np.linalg.norm(vertices, axis=1)
    face, _, reach = Raycaster(vertices, triangles).hit(np.zeros_like(vertices), vertices / distance[:, None])
    return (face < 0) | (reach > distance - tolerance)


def edges_of(triangles):
    pairs = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]])
    return np.unique(np.sort(pairs, 1), axis=0)


def laplacian(edges, count):
    """For every vertex: the mean of its neighbours minus itself."""
    i, j = edges.T
    one = np.ones(len(edges))
    pairs = (np.concatenate([i, j]), np.concatenate([j, i]))
    linked = sp.coo_matrix((np.concatenate([one, one]), pairs), (count, count)).tocsr()
    degree = np.asarray(linked.sum(1)).ravel()
    return sp.diags(1 / np.maximum(degree, 1)) @ linked - sp.identity(count)
