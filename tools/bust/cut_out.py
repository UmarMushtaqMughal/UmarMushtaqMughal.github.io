"""Separates the person from the wall (MODNet), with the same code that makes the flat portrait."""

import sys

import numpy as np

from common import HERE, MODELS, STEPS, photo, save

sys.path.insert(0, str(HERE.parent))
import portrait

portrait.MODELS = MODELS
soft = portrait.matte(photo().astype(np.float32) / 255)
np.savez_compressed(STEPS / "cutout.npz", soft=soft)
save("cutout.png", np.repeat((soft * 255).astype(np.uint8)[..., None], 3, 2))
