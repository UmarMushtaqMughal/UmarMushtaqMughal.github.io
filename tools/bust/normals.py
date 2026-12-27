"""Measures which way the surface faces in every pixel of the photo (DAViD), in close-ups that become one map."""

import cv2
import numpy as np
import onnxruntime as ort

from common import MODELS, STEPS, photo, save

# Left, top and side of the squares the photo is looked at in, and how much each of them counts.
CLOSE_UPS = {
    "full": ((0, 0, 1024), 0.02),
    "bust": ((140, 220, 760), 0.2),
    "chest": ((200, 600, 640), 1.0),
    "head": ((290, 230, 450), 2.0),
    "face": ((345, 330, 330), 6.0),
}

session = ort.InferenceSession(str(MODELS / "david_normal_b.onnx"), providers=["CPUExecutionProvider"])
image = cv2.copyMakeBorder(photo(), 0, 400, 0, 0, cv2.BORDER_REPLICATE)


def unit(n):
    return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)


def measured(x0, y0, side, mirrored):
    region = image[y0 : y0 + side, x0 : x0 + side]
    small = cv2.resize(region, (512, 512), interpolation=cv2.INTER_AREA if side > 512 else cv2.INTER_CUBIC)
    tensor = small[..., ::-1].astype(np.float32) / 255
    if mirrored:
        tensor = tensor[:, ::-1]
    out = session.run(None, {session.get_inputs()[0].name: tensor.transpose(2, 0, 1)[None].copy()})[0]
    n = np.squeeze(out).transpose(1, 2, 0).astype(np.float64)
    if mirrored:
        n = n[:, ::-1] * [-1, 1, 1]
    return unit(n)


total = np.zeros((1024, 1024, 3))
weight = np.zeros((1024, 1024, 1))
for name, ((x0, y0, side), strength) in CLOSE_UPS.items():
    n = unit(measured(x0, y0, side, False) + measured(x0, y0, side, True))
    n = cv2.resize(n, (side, side), interpolation=cv2.INTER_AREA if side < 512 else cv2.INTER_CUBIC)
    yy, xx = np.mgrid[0:side, 0:side]
    edge = np.minimum(np.minimum(xx, side - 1 - xx), np.minimum(yy, side - 1 - yy)) / (side * 0.12)
    if name == "chest":
        edge = np.minimum(edge, (1024 - 6 - y0 - yy) / 20 + 1)  # the photo ends there
    w = (np.clip(edge, 0, 1) ** 2 * strength + 1e-6)[..., None]
    rows, columns = min(side, 1024 - y0), min(side, 1024 - x0)
    total[y0 : y0 + rows, x0 : x0 + columns] += (n * w)[:rows, :columns]
    weight[y0 : y0 + rows, x0 : x0 + columns] += w[:rows, :columns]
normals = unit(total / weight)
np.savez_compressed(STEPS / "photo-normals.npz", normals=normals)
save("normals.png", ((normals * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8))
