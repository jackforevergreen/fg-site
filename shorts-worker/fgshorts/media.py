"""ffmpeg/ffprobe helpers. Frames are decoded straight into numpy arrays."""
from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

import numpy as np


@dataclass(frozen=True)
class Probe:
    duration: float
    width: int
    height: int
    fps: float
    rotation: int

    @property
    def display_size(self) -> tuple[int, int]:
        return (self.height, self.width) if self.rotation in (90, 270) else (self.width, self.height)


def probe(path: Path) -> Probe:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout
    info = json.loads(out)
    video = next((s for s in info["streams"] if s.get("codec_type") == "video"), None)
    if video is None:
        raise ValueError(f"{path.name} has no video stream.")
    num, _, den = video.get("avg_frame_rate", "0/1").partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 0.0
    rotation = 0
    for side in video.get("side_data_list", []):
        if "rotation" in side:
            rotation = abs(int(side["rotation"])) % 360
    rotation = rotation or abs(int(video.get("tags", {}).get("rotate", 0))) % 360
    duration = float(info["format"].get("duration") or video.get("duration") or 0)
    return Probe(duration=duration, width=int(video["width"]), height=int(video["height"]), fps=fps, rotation=rotation)


def fit(size: tuple[int, int], longest: int) -> tuple[int, int]:
    """Scale (w, h) so the longer side is `longest`, keeping even dimensions."""
    w, h = size
    scale = longest / max(w, h)
    return max(2, round(w * scale / 2) * 2), max(2, round(h * scale / 2) * 2)


def gray_frames(path: Path, fps: float, size: tuple[int, int], start: float = 0.0, duration: float | None = None) -> Iterator[np.ndarray]:
    """Yield grayscale frames sampled at `fps`, scaled to `size` (w, h). ffmpeg applies phone rotation itself."""
    w, h = size
    cmd = ["ffmpeg", "-v", "error", "-nostdin"]
    if start > 0:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", str(path)]
    if duration is not None:
        cmd += ["-t", f"{duration:.3f}"]
    cmd += ["-an", "-vf", f"fps={fps},scale={w}:{h}:flags=area,format=gray", "-f", "rawvideo", "-"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    frame_bytes = w * h
    assert proc.stdout is not None
    try:
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(h, w)
    finally:
        proc.stdout.close()
        proc.kill()
        proc.wait()


def frame_at(path: Path, t: float, size: tuple[int, int]) -> np.ndarray | None:
    return next(gray_frames(path, fps=30, size=size, start=max(0.0, t), duration=0.2), None)


def extract_audio(path: Path, out: Path) -> Path:
    subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", str(out)],
        check=True,
    )
    return out
