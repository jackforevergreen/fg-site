"""Catalog a long video once: transcript, shots, and which raw clip each shot came from.
Writes output/catalog.json in the video's Drive folder and returns the summary the Studio shows."""
from __future__ import annotations

import json
import time
from dataclasses import asdict
from pathlib import Path
from typing import Callable

from .folder import VideoFolder
from .matching import build_index, match_shots
from .media import probe
from .shots import detect_shots
from .transcribe import Word, sentences, transcribe

CATALOG = "catalog.json"


def coverage(shots, matches, folder: VideoFolder, durations: list[float]) -> list[dict]:
    """Each shot of the long, with the stretch of raw clip it shows (None when no clip matched)."""
    rows = []
    for shot, match in zip(shots, matches):
        row = {"index": shot.index, "t0": shot.t0, "t1": shot.t1, "clip": None}
        if match:
            start = max(0.0, match.clip_time - (shot.middle - shot.t0))
            end = min(durations[match.clip], match.clip_time + (shot.t1 - shot.middle))
            row.update(clip=folder.clips[match.clip].relative_to(folder.root).as_posix(),
                       clipT0=round(start, 2), clipT1=round(end, 2), inliers=match.inliers)
        rows.append(row)
    return rows


def run_catalog(folder: VideoFolder, script: str, whisper_model: str = "",
                progress: Callable[[str], None] = lambda _: None,
                transcriber: Callable[..., tuple[list[Word], str]] = transcribe) -> dict:
    info = probe(folder.long)
    progress("Transcribing the long video")
    words, engine = transcriber(folder.long, script, whisper_model)
    segments = sentences(words)
    progress("Finding the cuts in the long video")
    shots = detect_shots(folder.long, info.duration)
    index = build_index(folder.clips, progress)
    matches = match_shots(folder.long, shots, index, progress)
    rows = coverage(shots, matches, folder, index.durations)
    used = {}
    for row in rows:
        if row["clip"]:
            used.setdefault(row["clip"], []).append([row["clipT0"], row["clipT1"]])
    clips = [{"file": p.relative_to(folder.root).as_posix(), "duration": round(d, 2),
              "used": used.get(p.relative_to(folder.root).as_posix(), [])}
             for p, d in zip(folder.clips, index.durations)]
    matched = sum(1 for m in matches if m)
    warnings = []
    if shots and matched < len(shots):
        warnings.append(f"{len(shots) - matched} of {len(shots)} shots didn't match a raw clip "
                        "(graphics, title cards, stock footage or clips missing from clips/).")
    unused = sum(1 for c in clips if not c["used"])
    if unused:
        warnings.append(f"{unused} raw clips were not used in the long. They're available as fresh footage for the shorts.")
    if not words:
        warnings.append("No speech was found in the long video.")
    catalog = {
        "version": 1, "createdAt": int(time.time()), "transcriber": engine,
        "long": {"file": folder.long.relative_to(folder.root).as_posix(), "duration": round(info.duration, 2)},
        "words": [asdict(w) for w in words], "segments": segments, "shots": rows, "clips": clips,
    }
    (folder.output / CATALOG).write_text(json.dumps(catalog, indent=1))
    (folder.output / "transcript.txt").write_text("\n".join(f"[{s['t0']:.1f}] {s['text']}" for s in segments) + "\n")
    return {
        "summary": {"duration": round(info.duration, 2), "clipCount": len(clips), "shotCount": len(shots),
                    "matchedShots": matched, "wordCount": len(words), "transcriber": engine[:100]},
        "segments": [{**s, "text": s["text"][:2000]} for s in segments[:5000]],
        "warnings": warnings,
    }


def load_catalog(folder: VideoFolder) -> dict:
    path = folder.output / CATALOG
    if not path.exists():
        raise FileNotFoundError("This video hasn't been cataloged on this Mac yet. Catalog it again from the Studio.")
    return json.loads(path.read_text())
