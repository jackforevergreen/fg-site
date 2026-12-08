"""Find hard cuts in the long video from frame-to-frame differences on tiny grayscale frames."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .media import gray_frames

SAMPLE_FPS = 10
TINY = (64, 36)


@dataclass(frozen=True)
class Shot:
    index: int
    t0: float
    t1: float

    @property
    def middle(self) -> float:
        return (self.t0 + self.t1) / 2


def find_cuts(frames: np.ndarray, fps: float = SAMPLE_FPS, min_shot: float = 0.4,
              floor: float = 8.0, ratio: float = 3.0) -> list[float]:
    """Cut times (seconds) where a frame differs sharply from the last one and from its neighbours' typical change."""
    if len(frames) < 2:
        return []
    f = frames.astype(np.float32)
    diff = np.abs(f[1:] - f[:-1]).mean(axis=(1, 2))  # diff[i] = change from frame i to i+1
    cuts: list[float] = []
    radius = 5
    for i, value in enumerate(diff):
        if value < floor:
            continue
        lo, hi = max(0, i - radius), min(len(diff), i + radius + 1)
        neighbours = np.concatenate([diff[lo:i], diff[i + 1:hi]])
        if value != diff[lo:hi].max():
            continue
        if neighbours.size and value < ratio * (np.median(neighbours) + 1.0):
            continue
        t = (i + 1) / fps
        if cuts and t - cuts[-1] < min_shot:
            continue
        cuts.append(t)
    return cuts


def detect_shots(path: Path, duration: float) -> list[Shot]:
    frames = np.stack(list(gray_frames(path, SAMPLE_FPS, TINY))) if duration > 0 else np.zeros((0, 36, 64), np.uint8)
    bounds = [0.0, *find_cuts(frames), duration]
    return [Shot(i, round(a, 3), round(b, 3)) for i, (a, b) in enumerate(zip(bounds, bounds[1:])) if b - a > 0.05]
