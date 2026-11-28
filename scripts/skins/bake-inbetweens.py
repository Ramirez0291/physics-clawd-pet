"""Bake motion-compensated sprite inbetweens. Requires OpenCV and NumPy."""

import argparse
from functools import lru_cache
import json
from pathlib import Path
import subprocess

import cv2 as cv
import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SKINS = ["miss-claude", "gemini", "codex"]
SAMPLES = 4
STRETCH_SAMPLES = 10
PIXELS_PER_UNIT = 12
CANVAS = (424, 416)
ORIGIN = (212, 332)
ATLAS = "inbetweens.webp"
WALK = {"walk", "walkRight", "cling", "clingRight"}
# Expressions and desk activities play their drawn cels directly.
DRAWN_ONLY = {"blink", "love", "read", "write", "think", "laptop", "celebrate", "zap", "shove", "pout", "highFive", "gossip", "carry"}
Y, X = np.indices((CANVAS[1], CANVAS[0]), dtype=np.float32)
GRID = np.stack((X, Y), axis=-1)


@lru_cache
def load(path):
    image = cv.imread(str(path), cv.IMREAD_UNCHANGED)
    if image is None or image.shape[2] != 4:
        raise ValueError(f"Expected a transparent PNG: {path}")
    return image


def registration_matrix(frame):
    x, y, w, h = frame["crop"]
    center, contact, scale = frame["registration"]
    step = frame.get("sampleStep", 1)
    scale_x = scale * PIXELS_PER_UNIT * round(w / step) / w
    scale_y = scale * PIXELS_PER_UNIT * round(h / step) / h
    return np.array([
        [scale_x, 0, ORIGIN[0] - (center - x) * scale_x],
        [0, scale_y, ORIGIN[1] - (contact - y) * scale_y],
    ], dtype=np.float32)


def registered_image(directory, frame, atlas):
    x, y, w, h = frame["crop"]
    source = load(directory / frame.get("src", atlas))[y:y + h, x:x + w].astype(np.float32) / 255
    if source.shape != (h, w, 4) or frame.get("polygon") or frame.get("matte"):
        raise ValueError(f"Unsupported keyframe region: {frame}")
    cutoff = frame.get("alphaCutoff", 7) / 255
    source[:, :, 3] = np.clip((source[:, :, 3] - cutoff) / (1 - cutoff), 0, 1)
    source[:, :, :3] *= source[:, :, 3:]
    return cv.warpAffine(source, registration_matrix(frame), CANVAS)


def grayscale(sprite):
    # Include the silhouette along with interior details when estimating movement.
    tone = cv.cvtColor(sprite[:, :, :3], cv.COLOR_BGR2GRAY)
    return np.round(255 * (tone * 0.8 + sprite[:, :, 3] * 0.2)).astype(np.uint8)


def remap(image, points):
    return cv.remap(image, points, None, cv.INTER_LINEAR)


def confidence(flow, reverse):
    residual = np.linalg.norm(flow + remap(reverse, GRID + flow), axis=2)
    return 1 / (1 + residual * 0.071)


def warp(sprite, flow, quality, fraction):
    # Invert the forward map at the requested time, then sample premultiplied RGBA.
    fraction = np.float32(fraction)
    points = GRID - fraction * flow
    for _ in range(2):
        points = GRID - fraction * remap(flow, points)
    return remap(sprite, points), remap(quality, points)[:, :, None]


def silhouette_distance(alpha):
    inside = (alpha >= 0.45).astype(np.uint8)
    to_outer = cv.distanceTransform(inside, cv.DIST_L2, 3)
    to_inner = cv.distanceTransform(1 - inside, cv.DIST_L2, 3)
    return np.clip(to_outer - to_inner, -12, 12)


def blend_shapes(a, b, weight_a, weight_b, fraction):
    opacity_a, opacity_b = a[:, :, 3:], b[:, :, 3:]
    rgb_a = a[:, :, :3] / np.maximum(opacity_a, 0.0001)
    rgb_b = b[:, :, :3] / np.maximum(opacity_b, 0.0001)
    visible_a, visible_b = weight_a * opacity_a, weight_b * opacity_b
    toward_b = visible_b / np.maximum(visible_a + visible_b, 0.0001)

    # Prefer the nearer confident drawing when colors disagree (e.g. an arm covering hair).
    # Blending the signed boundaries separately keeps a single silhouette.
    difference = np.max(np.abs(rgb_a - rgb_b), axis=2, keepdims=True)
    disagreement = np.clip((difference - 0.13) / 0.18, 0, 1)
    dominant_b = np.clip((toward_b - 0.42) / 0.16, 0, 1)
    toward_b += (dominant_b - toward_b) * disagreement
    color = rgb_a + (rgb_b - rgb_a) * toward_b
    s_a = silhouette_distance(opacity_a[:, :, 0])
    s_b = silhouette_distance(opacity_b[:, :, 0])
    boundary = (1 - fraction) * s_a + fraction * s_b
    alpha = np.clip(0.5 + boundary * 0.68, 0, 1)
    return np.round(np.dstack((np.clip(color, 0, 1), alpha)) * 255).astype(np.uint8)


def interpolate(first, second, times):
    tracker = cv.DISOpticalFlow_create(cv.DISOPTICAL_FLOW_PRESET_MEDIUM)
    grey_a, grey_b = grayscale(first), grayscale(second)
    forward = tracker.calc(grey_a, grey_b, None)
    backward = tracker.calc(grey_b, grey_a, None)
    conf_a, conf_b = confidence(forward, backward), confidence(backward, forward)
    for fraction in times:
        a, weight_a = warp(first, forward, conf_a, fraction)
        b, weight_b = warp(second, backward, conf_b, 1 - fraction)
        weight_a *= 1 - fraction
        weight_b *= fraction
        yield blend_shapes(a, b, weight_a, weight_b, fraction)


def straight(sprite):
    color = sprite[:, :, :3] / np.maximum(sprite[:, :, 3:], 0.0001)
    return np.round(np.dstack((np.clip(color, 0, 1), sprite[:, :, 3:])) * 255).astype(np.uint8)


def midframes(path, samples):
    segments = len(path) - 1
    if samples % segments:
        raise ValueError("Guide poses must align with the sample grid")
    count = samples // segments
    times = np.arange(1, count) / count
    for i in range(segments):
        if i:
            yield straight(path[i])
        yield from interpolate(path[i], path[i + 1], times)


class Atlas:
    def __init__(self):
        self.images = []
        self.width = 2048
        self.next_x = self.next_y = self.row_h = 0

    def add(self, image, plant_feet):
        alpha = image[:, :, 3]
        x, y, w, h = cv.boundingRect(cv.findNonZero((alpha > 9).astype(np.uint8)))
        contact = ORIGIN[1]
        if plant_feet:
            _, foot_y, _, foot_h = cv.boundingRect(cv.findNonZero((alpha > 125).astype(np.uint8)))
            contact = foot_y + foot_h
        if self.next_x + w > self.width:
            self.next_x = 0
            self.next_y += self.row_h
            self.row_h = 0
        self.images.append((self.next_x, self.next_y, image[y:y + h, x:x + w]))
        region = {
            "src": ATLAS,
            "crop": [self.next_x, self.next_y, w, h],
            "registration": [self.next_x + ORIGIN[0] - x, self.next_y + contact - y, 1 / PIXELS_PER_UNIT],
        }
        self.next_x += w + 2
        self.row_h = max(self.row_h, h + 2)
        return region

    def save(self, target):
        output = np.zeros((self.next_y + self.row_h, self.width, 4), dtype=np.uint8)
        for x, y, frame in self.images:
            h, w = frame.shape[:2]
            output[y:y + h, x:x + w] = frame
        ok, png = cv.imencode(".webp", output, [cv.IMWRITE_WEBP_QUALITY, 101])
        if not ok:
            raise IOError(f"Failed to encode {target}")
        target.write_bytes(png.tobytes())


def bake(skin):
    script = ROOT / "scripts" / "skins" / f"{skin}.mjs"
    directory = ROOT / "skins" / skin
    source = json.loads(subprocess.check_output(["node", script, "--keyframes"]))
    atlas = Atlas()
    motions = {}
    baked = {}
    for name, motion in source["motions"].items():
        regions = motion["frames"]
        if name in DRAWN_ONLY or len(regions) < 2:
            continue
        count = len(regions) - (motion.get("loop") is False)
        samples = STRETCH_SAMPLES if name == "stretch" else SAMPLES
        groups = []
        for i in range(count):
            end = regions[(i + 1) % len(regions)]
            if regions[i] == end:
                groups.append([regions[i]] * (samples - 1))
                continue
            guides = []
            if name == "stretch" and i in (0, 2):
                guides = source["stretchGuides"]
                if i == 2:
                    # Miss Claude goes back through the existing bent-elbow pose.
                    guides = guides[::-1] or [regions[1]]
            path = [{"src": motion["src"], **frame} for frame in [regions[i], *guides, end]]
            frames_key = tuple(json.dumps(frame, sort_keys=True) for frame in path)
            key = (samples, name in WALK, frames_key)
            reverse = (samples, name in WALK, frames_key[::-1])
            if key not in baked:
                if reverse in baked:
                    baked[key] = baked[reverse][::-1]
                else:
                    frames = [registered_image(directory, frame, motion["src"]) for frame in path]
                    images = midframes(frames, samples)
                    baked[key] = [atlas.add(image, name in WALK) for image in images]
            groups.append(baked[key])
        motions[name] = {"samplesPerFrame": samples, "transitions": groups}
    atlas.save(directory / ATLAS)
    manifest = {"motions": motions}
    (directory / "inbetweens.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")
    subprocess.run(["node", script], check=True)
    print(f"{skin}: {len(atlas.images)} inbetweens across {len(motions)} motions", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("skins", nargs="*", choices=SKINS, metavar="SKIN", default=SKINS)
    cv.setNumThreads(1)
    for name in parser.parse_args().skins or SKINS:
        bake(name)
