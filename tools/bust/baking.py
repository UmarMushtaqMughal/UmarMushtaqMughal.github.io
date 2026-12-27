"""Turns the photo into textures: finds the point of the surface behind every texel and looks it up in the photo."""

import cv2
import numpy as np
from scipy import ndimage

from common import STEPS, Raycaster

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def linear(c):
    c = np.asarray(c, np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0) + 0.055) / 1.055) ** 2.4)


def encoded(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


class Sharp:
    """The enlarged photo, looked up in pixels of the original, in linear light."""

    def __init__(self, label):
        data = np.load(STEPS / f"upscaled-{label}.npz")
        big = linear(data["image"].astype(np.float32) / 255).astype(np.float32)
        self.image = cv2.resize(big, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
        self.scale = 2
        self.x0, self.y0, _, _ = data["region"]

    def look(self, points, image=None):
        source = self.image if image is None else image
        x, y = ((points - [self.x0, self.y0]) * self.scale).T
        at = [y - 0.5, x - 0.5]
        return np.stack([ndimage.map_coordinates(source[..., c], at, order=1, mode="nearest") for c in range(3)], 1)

    def pixels(self):
        """Position of every pixel of this image in the original photo."""
        h, w = self.image.shape[:2]
        x = (np.arange(w) + 0.5) / self.scale + self.x0
        y = (np.arange(h) + 0.5) / self.scale + self.y0
        return np.stack(np.meshgrid(x, y), -1)


def texels(uv, triangles, width, height):
    """For every texel of a chart: which triangle covers it and where in it. uv in 0..1, v up."""
    caster = Raycaster(np.column_stack([uv, np.zeros(len(uv))]), triangles)
    gx, gy = np.meshgrid((np.arange(width) + 0.5) / width, 1 - (np.arange(height) + 0.5) / height)
    above = np.column_stack([gx.ravel(), gy.ravel(), np.ones(gx.size)])
    face, weights, _ = caster.hit(above, np.tile([0.0, 0.0, -1.0], (gx.size, 1)))
    below, from_below, _ = caster.hit(above * [1, 1, -1], np.tile([0.0, 0.0, 1.0], (gx.size, 1)))
    weights = np.where((face < 0)[:, None], from_below, weights)
    face = np.where(face < 0, below, face)
    return face.reshape(height, width), weights.reshape(height, width, 3)


def spread(colour, known, rounds=9):
    """Fill unknown texels smoothly from the known ones (pull-push)."""
    if colour.ndim == 2:
        return spread(colour[..., None], known, rounds)[..., 0]

    def resized(picture, size, method):
        out = cv2.resize(picture, size, interpolation=method)
        return out[..., None] if out.ndim < picture.ndim else out

    levels = [(colour * known[..., None], known.astype(np.float64))]
    for _ in range(rounds):
        c, w = levels[-1]
        if min(c.shape[:2]) <= 2:
            break
        half = ((c.shape[1] + 1) // 2, (c.shape[0] + 1) // 2)
        small, weight = resized(c, half, cv2.INTER_AREA), cv2.resize(w, half, interpolation=cv2.INTER_AREA)
        gain = np.minimum(1, weight * 4) / np.maximum(weight, 1e-9)
        levels.append((small * gain[..., None], weight * gain))
    c, w = levels[-1]
    result = c / np.maximum(w, 1e-9)[..., None]
    for c, w in reversed(levels[:-1]):
        result = c + resized(result, (c.shape[1], c.shape[0]), cv2.INTER_LINEAR) * (1 - np.clip(w, 0, 1))[..., None]
    return result


def harmonics(n):
    """The nine spherical functions that describe soft light."""
    x, y, z = n[..., 0], n[..., 1], n[..., 2]
    return np.stack([np.ones_like(x), y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y], -1)
