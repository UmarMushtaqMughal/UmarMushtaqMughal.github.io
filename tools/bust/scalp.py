"""A flat map of the head around a point inside the skull.

The map is a disc: its middle is straight up, the distance from the middle is the angle away from up,
and the front of the head is at the bottom. Hair is stored on it as a distance from the skull's centre.
"""

import numpy as np

REACH = 142.0  # degrees from straight up at the edge of the disc


def directions(u, v):
    """Unit vectors for map coordinates in -1..1 (u to the photo's right, v up = back of the head)."""
    r = np.hypot(u, v)
    polar = np.radians(np.minimum(r, 1.35) * REACH)
    ring = np.where(r < 1e-9, 0, np.sin(polar) / np.maximum(r, 1e-9))
    return np.stack([u * ring, np.cos(polar), -v * ring], -1)


def chart(vectors):
    """Map coordinates of directions; the inverse of `directions`."""
    d = vectors / np.linalg.norm(vectors, axis=-1, keepdims=True)
    polar = np.degrees(np.arccos(np.clip(d[..., 1], -1, 1))) / REACH
    scale = polar / np.maximum(np.hypot(d[..., 0], d[..., 2]), 1e-9)
    return np.stack([d[..., 0] * scale, -d[..., 2] * scale], -1)


def polar_point(azimuth, angle):
    """Map coordinates from degrees: azimuth 0 = front, 90 = photo's right, 180 = back; angle from straight up."""
    a = np.radians(azimuth)
    return np.stack([np.sin(a) * angle / REACH, -np.cos(a) * angle / REACH], -1)
