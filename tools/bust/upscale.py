"""Enlarges the head and the clothes four times (Real-ESRGAN)."""

import cv2
import numpy as np
import onnxruntime as ort

from common import MODELS, STEPS, save

PAD = 12
net = ort.InferenceSession(str(MODELS / "realesrgan_x4.onnx"), providers=["CPUExecutionProvider"])
name, shape = net.get_inputs()[0].name, net.get_inputs()[0].shape
TILE = shape[2] if isinstance(shape[2], int) else 128
image = np.load(STEPS / "retouched.npz")["image"]
wide = cv2.copyMakeBorder(image, 64, 64, 64, 64, cv2.BORDER_REPLICATE)

for label, (x0, y0, x1, y1) in (("head", (332, 240, 692, 780)), ("cloth", (108, 640, 952, 1024))):
    out = np.zeros(((y1 - y0) * 4, (x1 - x0) * 4, 3), np.float32)
    step = TILE - 2 * PAD
    for y in range(y0, y1, step):
        for x in range(x0, x1, step):
            piece = wide[y - PAD + 64 : y - PAD + 64 + TILE, x - PAD + 64 : x - PAD + 64 + TILE]
            piece = cv2.copyMakeBorder(piece, 0, TILE - piece.shape[0], 0, TILE - piece.shape[1], cv2.BORDER_REPLICATE)
            result = net.run(None, {name: piece.transpose(2, 0, 1)[None].astype(np.float32)})[0]
            result = np.squeeze(result).transpose(1, 2, 0)[PAD * 4 : (PAD + step) * 4, PAD * 4 : (PAD + step) * 4]
            oy, ox = (y - y0) * 4, (x - x0) * 4
            h, w = min(result.shape[0], out.shape[0] - oy), min(result.shape[1], out.shape[1] - ox)
            out[oy : oy + h, ox : ox + w] = result[:h, :w]
    big = (out.clip(0, 1) * 255).round().astype(np.uint8)
    np.savez_compressed(STEPS / f"upscaled-{label}.npz", image=big, region=np.array((x0, y0, x1, y1)))
    save(f"upscaled-{label}.png", big)
