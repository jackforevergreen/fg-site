import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", *args], check=True)


@pytest.fixture(scope="session")
def project(tmp_path_factory):
    """A tiny video folder: three raw clips, and a 'long' edited from parts of them (one shot punched in)."""
    root = tmp_path_factory.mktemp("2026-12 Test Video")
    (root / "clips").mkdir()
    (root / "master").mkdir()
    # Each raw clip: a slow camera pan across its own textured scene, with an object moving through it.
    clips = []
    for n in range(3):
        rng = np.random.default_rng(n)
        scene = sum(cv2.resize(rng.random((9 * k, 16 * k)), (1920, 1080)) * (1 / k) for k in (2, 6, 20, 60))
        scene = cv2.normalize(scene, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
        patch = cv2.normalize(rng.random((24, 32)), None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
        cv2.imwrite(str(root / f"scene{n}.png"), cv2.applyColorMap(scene, n * 4 + 1))
        cv2.imwrite(str(root / f"patch{n}.png"), cv2.resize(patch, (256, 192), interpolation=cv2.INTER_NEAREST))
        path = root / "clips" / f"IMG_{n}.mov"
        ffmpeg("-loop", "1", "-framerate", "30", "-i", str(root / f"scene{n}.png"), "-loop", "1", "-framerate", "30", "-i", str(root / f"patch{n}.png"),
               "-filter_complex", "[0:v]crop=1280:720:x='40+t*60':y=180[bg];[bg][1:v]overlay=x='60+t*170':y=300",
               "-t", "6", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", str(path))
        clips.append(path)
    # long = clip0 1.0–3.0 s, clip1 0.5–2.0 s punched in 120 %, clip2 2.0–4.0 s; plus a sine tone for audio.
    graph = (
        "[0:v]trim=1:3,setpts=PTS-STARTPTS,setsar=1[a];"
        "[1:v]trim=0.5:2,setpts=PTS-STARTPTS,crop=iw/1.2:ih/1.2,scale=1280:720,setsar=1[b];"
        "[2:v]trim=2:4,setpts=PTS-STARTPTS,setsar=1[c];"
        "[a][b][c]concat=n=3:v=1:a=0[v]"
    )
    long = root / "master" / "Long.mp4"
    ffmpeg("-i", str(clips[0]), "-i", str(clips[1]), "-i", str(clips[2]),
           "-f", "lavfi", "-i", "sine=frequency=440:duration=5.5",
           "-filter_complex", graph, "-map", "[v]", "-map", "3:a", "-pix_fmt", "yuv420p",
           "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", str(long))
    return root
