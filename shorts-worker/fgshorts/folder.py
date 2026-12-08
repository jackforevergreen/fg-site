"""Find the long video, raw clips and output folder inside one video's Drive folder."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

VIDEO = {".mp4", ".mov", ".m4v"}


@dataclass(frozen=True)
class VideoFolder:
    root: Path
    long: Path
    clips: list[Path]

    @property
    def output(self) -> Path:
        path = self.root / "output"
        path.mkdir(exist_ok=True)
        return path


def _videos(path: Path) -> list[Path]:
    return sorted(p for p in path.rglob("*") if p.is_file() and p.suffix.lower() in VIDEO and not p.name.startswith("."))


def open_folder(root: Path) -> VideoFolder:
    if not root.is_dir():
        raise FileNotFoundError(f"Folder not found on the Mac mini: {root}. Is Google Drive for Desktop syncing it?")
    master = root / "master"
    candidates = _videos(master) if master.is_dir() else [p for p in root.iterdir() if p.is_file() and p.suffix.lower() == ".mp4"]
    if not candidates:
        raise FileNotFoundError("No long video found. Put the finished MP4 in the folder's master/ subfolder.")
    long = max(candidates, key=lambda p: p.stat().st_size)
    clips_dir = root / "clips"
    clips = _videos(clips_dir) if clips_dir.is_dir() else []
    if not clips:
        raise FileNotFoundError("No raw clips found. Put the original camera clips in the folder's clips/ subfolder.")
    return VideoFolder(root=root, long=long, clips=clips)
