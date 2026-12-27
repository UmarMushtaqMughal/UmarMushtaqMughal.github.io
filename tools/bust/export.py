"""Packs everything into the three files that the site loads."""

import base64
import gzip
import json

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

from baking import encoded, spread
from common import ASSETS, FOCAL, STEPS, Head, sight
from packing import pack, varint, zigzag
from scalp import REACH

SCALE = 15.0  # units of the site per metre
PIVOT = np.array([0.0035, -0.2965, -1.400])  # becomes the origin
STEP = 1 / 2048  # positions are stored in steps of half a thousandth of a unit
UV_STEPS = 4096
COLUMNS = 35  # of the back of the clothes

low = np.load(STEPS / "lowpoly.npz")
torso = np.load(STEPS / "torso.npz")
hair = np.load(STEPS / "hair.npz")
flow = np.load(STEPS / "flow.npz")["flow"]
open_ = np.load(STEPS / "occlusion.npz")
head_bake = np.load(STEPS / "bake-head.npz")
hair_bake = np.load(STEPS / "bake-hair.npz")
cloth_bake = np.load(STEPS / "bake-cloth.npz")
masks = np.load(STEPS / "masks.npz")
joints = np.load(STEPS / "joints.npz")
centre = np.load(STEPS / "scalp-centre.npy")
full = np.load(STEPS / "head.npz")["vertices"]
head = Head()


def place(p):
    return (np.asarray(p) - PIVOT) * SCALE


def number(p):
    return np.round(place(p) / STEP).astype(int)


def text(data):
    return base64.b64encode(data).decode()


def grid_text(table):
    """A table of whole numbers, each one predicted from its left, upper and upper left neighbours."""
    rest = table.copy()
    rest[..., :, 1:] -= table[..., :, :-1]
    rest[..., 1:, :] -= table[..., :-1, :]
    rest[..., 1:, 1:] += table[..., :-1, :-1]
    return text(varint(zigzag(rest)))


def changes(values):
    return np.diff(np.concatenate([[0], np.ravel(values)]))


# --- pictures: all textures on one sheet ----------------------------------------------------------
height, width = head_bake["colour"].shape[:2]
W, H = 1536, height + 352
SPOTS = {
    "head": (0, 0, width, height),
    "hair": (1024, 0, 512, 512),
    "front": (0, height, 768, 352),
    "back": (784, height + 16, 256, 128),
}
PICTURES = {
    "head": (head_bake["colour"], head_bake["slope"]),
    "hair": (hair_bake["colour"], hair_bake["slope"]),
    "front": (cloth_bake["front"], cloth_bake["front_slope"]),
    "back": (cloth_bake["back"], 0),
}
atlas, known, slopes = np.zeros((H, W, 3)), np.zeros((H, W)), np.zeros((H, W, 2))
for name, (colour, slope) in PICTURES.items():
    x, y, w, h = SPOTS[name]
    atlas[y : y + h, x : x + w] = colour
    slopes[y : y + h, x : x + w] = slope
    known[y : y + h, x : x + w] = 1
sheet = (encoded(spread(atlas, known)) * 255).round().astype(np.uint8)
Image.fromarray(sheet).save(ASSETS / "bust.webp", quality=78, method=6)
# The relief is soft: a little more than half the size is enough. Its left half holds the slope to the right,
# its right half the slope upwards.
small = (round(W * 0.55), round(H * 0.55))
halves = [ndimage.gaussian_filter(cv2.resize(slopes[..., k], small, interpolation=cv2.INTER_AREA), 0.5) for k in (0, 1)]
relief = (np.concatenate(halves, 1).clip(-1, 1) * 127 + 128).round().clip(0, 255).astype(np.uint8)
Image.fromarray(np.repeat(relief[..., None], 3, 2)).save(ASSETS / "bust-relief.webp", quality=86, method=6)


def spot(name):
    x, y, w, h = SPOTS[name]
    return {"left": x / W, "top": 1 - y / H, "width": w / W, "height": h / H}


mesh = {}

# --- skin -----------------------------------------------------------------------------------------
on_sheet = spot("head")
uv = head_bake["uv"] * [on_sheet["width"], on_sheet["height"]] + [
    on_sheet["left"],
    on_sheet["top"] - on_sheet["height"],
]
# How dense the beard is at every vertex, for the hairs that grow out of it.
at = [(1 - head_bake["uv"][:, 1]) * height - 0.5, head_bake["uv"][:, 0] * width - 0.5]
density = ndimage.gaussian_filter(head_bake["density"].astype(np.float64), 3)
beard = ndimage.map_coordinates(density, at, order=1, mode="nearest").clip(0, 1)
beard[low["groups_lip"] > 0.05] = 0
table = np.column_stack([number(low["vertices"]), np.round(uv * UV_STEPS).astype(int)])
extra = np.column_stack([open_["skin"] * 63, low["turning"].clip(0, 1) * 63, beard * 15]).round().astype(int)
mesh["skin"], order = pack(low["triangles"], table, extra)
# Eyelids: only the few vertices that move when the eyes close.
closing = (low["shape_eyes_closed_l"] + low["shape_eyes_closed_r"])[order] * SCALE
moving = np.where(np.linalg.norm(closing, axis=1) > 0.0025)[0]
mesh["lids"] = {
    "count": len(moving),
    "at": text(varint(changes(moving))),
    "move": text(varint(zigzag(np.round(closing[moving] / (STEP * 8)).astype(int).T))),
}

# --- clothes --------------------------------------------------------------------------------------
mesh["front"], _ = pack(
    torso["small_triangles"], number(torso["small"]), np.round(open_["front"][:, None] * 63).astype(int)
)
rows = len(torso["back"]) // COLUMNS
back = number(torso["back"]).reshape(rows, COLUMNS, 3).transpose(2, 0, 1)
mesh["back"] = {"rows": rows, "columns": COLUMNS, "grid": grid_text(back)}

# --- hair: distance from the middle of the skull on a disc, and the direction of growth -----------
size = int(hair["size"])
u, v = np.meshgrid(np.linspace(-1, 1, size), np.linspace(1, -1, size))
use = (hair["distance"] > -0.0075) & (np.hypot(u, v) <= 1.0)
radius = np.round(hair["radius"] * SCALE / STEP).astype(int)
near = ndimage.distance_transform_edt(~use, return_distances=False, return_indices=True)
# How deep a place lies inside the hair, in 15 steps over 19.5 mm. Zero means no hair.
edge = np.where(use, np.clip(np.round((hair["distance"] + 0.0075) / 0.0195 * 14) + 1, 1, 15), 0).astype(int)
FLOW = 48
small_flow = [cv2.resize(flow[..., k], (FLOW, FLOW), interpolation=cv2.INTER_AREA) for k in (0, 1)]
angles = np.round(np.degrees(np.arctan2(small_flow[1], small_flow[0])) / 360 * 256).astype(int) % 256
mesh["hair"] = {
    "size": size,
    "reach": REACH,
    "centre": place(centre).round(4).tolist(),
    "radius": grid_text(radius[near[0], near[1]]),
    "edge": text(varint(zigzag(changes(edge)))),
    "flow": text(varint(zigzag((changes(angles) + 128) % 256 - 128))),
    "flowSize": FLOW,
}

# --- eyes: balls through the model's eyes, turned to where the pupils are in the photo ------------
mesh["eyes"] = []
for side, pupil in (("right_eye", (455.1, 451.6)), ("left_eye", (570.1, 451.4))):
    ball = full[(head.groups[side] > 0.5) & (head.groups["scleras"] > 0.5)]
    solution = np.linalg.lstsq(np.c_[2 * ball, np.ones(len(ball))], (ball**2).sum(1), rcond=None)[0]
    middle = solution[:3]
    r = np.sqrt(solution[3] + middle @ middle)
    ray = sight(pupil)
    along = ray @ middle
    gaze = ray * (along - np.sqrt(max(r**2 - (middle @ middle - along**2), 0))) - middle
    gaze /= np.linalg.norm(gaze)
    mesh["eyes"].append(
        {"centre": place(middle).round(4).tolist(), "radius": round(r * SCALE, 4), "gaze": gaze.round(4).tolist()}
    )


# --- glasses: the traced lines, set into a gently curved plane in front of the eyes ---------------
def in_space(curve, forward=0.0):
    x, y = (curve[:, 0] - 512) / 105, (curve[:, 1] - 455) / 41
    return sight(curve, unit=False) * (1.2885 + 0.0062 * x**2 + 0.0026 * y + forward)[:, None]


def evenly(curve, count, closed):
    """The same line with fewer, evenly spaced points."""
    if closed:
        curve = np.vstack([curve, curve[:1]])
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(curve, axis=0), axis=1))])
    t = np.linspace(0, length[-1], count, endpoint=not closed)
    return np.stack([np.interp(t, length, curve[:, i]) for i in (0, 1)], 1)


def flat(points):
    return place(points).round(3).ravel().tolist()


ears = head.groups["ears"] > 0.5
arms = []
for sign, hinge in ((-1, (406.0, 450.4)), (1, (618.4, 447.0))):
    ear = full[ears & (np.sign(full[:, 0] - 0.001) == sign)]
    top, back_of = np.quantile(ear[:, 1], 0.90), np.median(ear[:, 2])
    beside = (np.abs(full[:, 1] - top) < 0.006) & (np.abs(full[:, 2] - (back_of + 0.012)) < 0.006)
    skull = full[beside & ~ears & (head.groups["skin"] > 0.5) & (np.sign(full[:, 0]) == sign)]
    out = sign * (np.abs(skull[:, 0]).max() + 0.0022)
    h = in_space(np.array([hinge]))[0]
    arms.append(
        [
            h,
            h + [sign * 0.0050, 0.0002, -0.0022],
            [sign * (abs(h[0]) + 0.0125), h[1] + 0.0002, h[2] - 0.0130],
            [out + sign * 0.0015, (h[1] + top) / 2 + 0.001, (h[2] + back_of) / 2 + 0.012],
            [out, top + 0.0005, back_of + 0.020],
            [out - sign * 0.0005, top + 0.0005, back_of + 0.004],
            [out - sign * 0.002, top - 0.008, back_of - 0.012],
            [out - sign * 0.004, top - 0.026, back_of - 0.021],
        ]
    )
mesh["glasses"] = {
    "rims": [flat(in_space(evenly(masks[rim], 28, True))) for rim in ("left_rim", "right_rim")],
    "bar": flat(in_space(evenly(masks["bar"], 9, False), -0.0008)),
    "bridge": flat(in_space(evenly(masks["bridge"], 9, False), 0.0012)),
    "arms": [flat(np.array(arm)) for arm in arms],
    "pads": [flat(in_space(np.array([pad]), 0.0042)) for pad in ((492.6, 459.0), (531.6, 459.0))],
}

mesh["step"] = STEP
mesh["uvStep"] = 1 / UV_STEPS
mesh["photo"] = {"focal": FOCAL, "scale": SCALE, "pivot": PIVOT.tolist()}
mesh["frontMap"] = {"x0": 108, "y0": 640, "x1": 952, "y1": 1024, **spot("front")}
mesh["hairMap"] = spot("hair")
mesh["backMap"] = spot("back")
mesh["joint"] = place(joints["neck"] * 0.45 + joints["head"] * 0.55).round(4).tolist()
(ASSETS / "bust.json").write_text(json.dumps(mesh, separators=(",", ":")), encoding="utf-8")

packed = len(gzip.compress((ASSETS / "bust.json").read_bytes(), 9))
pictures = [(ASSETS / name).stat().st_size for name in ("bust.webp", "bust-relief.webp")]
print("download: mesh {:.0f} KB, texture {:.0f} KB, relief {:.0f} KB".format(*(n / 1024 for n in (packed, *pictures))))
