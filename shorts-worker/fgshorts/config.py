"""Settings come from the environment, or from ~/.config/fgshorts/env (KEY=VALUE lines, chmod 600)."""
from __future__ import annotations

import os
import stat
from dataclasses import dataclass
from pathlib import Path

ENV_FILE = Path.home() / ".config" / "fgshorts" / "env"


def load_env_file(path: Path = ENV_FILE) -> None:
    if not path.exists():
        return
    if path.stat().st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        raise SystemExit(f"{path} holds secrets: run `chmod 600 {path}` first.")
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Config:
    studio_url: str
    token: str
    shorts_root: Path
    whisper_model: str
    poll_seconds: int

    @classmethod
    def from_env(cls, need_studio: bool = True) -> "Config":
        load_env_file()
        root = os.environ.get("FG_SHORTS_ROOT", "")
        token = os.environ.get("STUDIO_SHORTS_WORKER_TOKEN", "")
        if need_studio and len(token) < 32:
            raise SystemExit("Set STUDIO_SHORTS_WORKER_TOKEN (the same value as in Netlify).")
        if not root or not Path(root).expanduser().is_dir():
            raise SystemExit("Set FG_SHORTS_ROOT to the FG Shorts folder synced by Google Drive for Desktop.")
        return cls(
            studio_url=os.environ.get("STUDIO_URL", "https://www.forevergreen.earth").rstrip("/"),
            token=token,
            shorts_root=Path(root).expanduser(),
            whisper_model=os.environ.get("FG_WHISPER_MODEL", ""),
            poll_seconds=int(os.environ.get("FG_POLL_SECONDS", "30")),
        )
