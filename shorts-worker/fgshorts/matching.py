"""Work out which raw clip (and where in it) each shot of the long video came from.

Every raw clip is sampled twice a second and described with ORB features. For each shot, the middle frame's
features vote for the clip frames they resemble most; the best candidates are checked with a RANSAC homography,
which also accepts the editor's punch-ins, reframes and colour grades.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

from .media import fit, frame_at, gray_frames, probe

CLIP_FPS = 2.0
SIZE = 320
MIN_INLIERS = 15


@dataclass
class ClipFrame:
    clip: int
    t: float
    keypoints: np.ndarray  # (n, 2) float32
    descriptors: np.ndarray  # (n, 32) uint8
    thumb: np.ndarray | None = None  # half-size grayscale, for pixel comparison


@dataclass
class ClipIndex:
    clips: list[Path]
    durations: list[float]
    frames: list[ClipFrame] = field(default_factory=list)
    owner: np.ndarray | None = None  # descriptor row -> frame index
    stacked: np.ndarray | None = None


def _features(orb: cv2.ORB, image: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    keypoints, descriptors = orb.detectAndCompute(image, None)
    if descriptors is None or len(keypoints) < 8:
        return None
    return np.float32([k.pt for k in keypoints]), descriptors


def build_index(clips: list[Path], progress: Callable[[str], None] = lambda _: None) -> ClipIndex:
    orb = cv2.ORB_create(nfeatures=400)
    index = ClipIndex(clips=clips, durations=[])
    for n, path in enumerate(clips):
        progress(f"Indexing clip {n + 1} of {len(clips)}: {path.name}")
        info = probe(path)
        index.durations.append(info.duration)
        for k, frame in enumerate(gray_frames(path, CLIP_FPS, fit(info.display_size, SIZE))):
            found = _features(orb, frame)
            if found:
                index.frames.append(ClipFrame(n, round(k / CLIP_FPS, 3), *found, thumb=_half(frame)))
    if index.frames:
        index.stacked = np.vstack([f.descriptors for f in index.frames])
        index.owner = np.concatenate([np.full(len(f.descriptors), i) for i, f in enumerate(index.frames)])
    return index


@dataclass(frozen=True)
class Match:
    clip: int
    clip_time: float
    inliers: int


def _align(query: tuple[np.ndarray, np.ndarray], frame: ClipFrame, matcher: cv2.BFMatcher) -> tuple[int, np.ndarray | None]:
    """Inlier count and homography (query -> clip frame), or (0, None) when the two pictures don't line up."""
    points, descriptors = query
    pairs = matcher.knnMatch(descriptors, frame.descriptors, k=2)
    good = [m for m, *rest in pairs if rest and m.distance < 0.75 * rest[0].distance]
    if len(good) < MIN_INLIERS:
        return 0, None
    src = points[[m.queryIdx for m in good]]
    dst = frame.keypoints[[m.trainIdx for m in good]]
    homography, mask = cv2.findHomography(src, dst, cv2.RANSAC, 4.0)
    if homography is None or mask is None:
        return 0, None
    det = np.linalg.det(homography[:2, :2])
    if not 0.2 < det < 5 or np.abs(homography[2, :2]).max() > 0.002:
        return 0, None  # an implausible warp: a coincidence, not the same picture
    return int(mask.sum()), homography


def _half(image: np.ndarray) -> np.ndarray:
    return cv2.resize(image, (image.shape[1] // 2, image.shape[0] // 2), interpolation=cv2.INTER_AREA)


HALF = np.diag([0.5, 0.5, 1.0])


def _warp_error(image: np.ndarray, frame: np.ndarray, homography: np.ndarray, scale: np.ndarray | None = None) -> float | None:
    """Mean pixel difference after warping `frame` onto `image` (homography maps image -> frame coordinates)."""
    if scale is not None:
        homography = scale @ homography @ np.linalg.inv(scale)
    inverse = np.linalg.inv(homography)
    size = (image.shape[1], image.shape[0])
    warped = cv2.warpPerspective(frame, inverse, size)
    covered = cv2.warpPerspective(np.full_like(frame, 255), inverse, size) > 0
    if covered.mean() < 0.3:
        return None
    return float(np.abs(warped[covered].astype(np.int16) - image[covered]).mean())


def _verify(query: tuple[np.ndarray, np.ndarray], frame: ClipFrame, matcher: cv2.BFMatcher) -> int:
    return _align(query, frame, matcher)[0]


def refine(index: ClipIndex, image: np.ndarray, match: Match, window: float = 0.5, fps: float = 10.0) -> Match:
    """Pin down the time inside the clip: check frames around the match and keep the one that,
    once warped onto the shot's frame, looks most like it."""
    path = index.clips[match.clip]
    size = fit(probe(path).display_size, SIZE)
    orb = cv2.ORB_create(nfeatures=400)
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    query = _features(orb, image)
    if query is None:
        return match
    start = max(0.0, match.clip_time - window)
    best, best_error = match, float("inf")
    for k, frame in enumerate(gray_frames(path, fps, size, start=start, duration=2 * window)):
        found = _features(orb, frame)
        if not found:
            continue
        inliers, homography = _align(query, ClipFrame(match.clip, 0, *found), matcher)
        if homography is None:
            continue
        error = _warp_error(image, frame, homography)
        if error is not None and error < best_error:
            best, best_error = Match(match.clip, round(start + k / fps, 3), inliers), error
    return best


def match_frame(index: ClipIndex, image: np.ndarray, candidates: int = 6) -> Match | None:
    if index.stacked is None or index.owner is None:
        return None
    orb = cv2.ORB_create(nfeatures=400)
    query = _features(orb, image)
    if query is None:
        return None
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    nearest = matcher.match(query[1], index.stacked)
    votes = np.bincount(index.owner[[m.trainIdx for m in nearest if m.distance < 48]], minlength=len(index.frames))
    # 1. Which clip: the best-verified of the most-voted frames.
    best: Match | None = None
    for frame_index in np.argsort(votes)[::-1][:candidates]:
        if votes[frame_index] == 0:
            break
        frame = index.frames[frame_index]
        inliers = _verify(query, frame, matcher)
        if inliers >= MIN_INLIERS and (best is None or inliers > best.inliers):
            best = Match(frame.clip, frame.t, inliers)
    if best is None:
        return None
    # 2. When in that clip: every sampled frame that lines up, judged by how alike the pixels are once aligned.
    # (Many frames of a slow pan line up; the moving people and objects decide which moment it is.)
    thumb = _half(image)
    best_error = float("inf")
    for frame in (f for f in index.frames if f.clip == best.clip and f.thumb is not None):
        inliers, homography = _align(query, frame, matcher)
        if homography is None:
            continue
        error = _warp_error(thumb, frame.thumb, homography, HALF)
        if error is not None and error < best_error:
            best, best_error = Match(frame.clip, frame.t, inliers), error
    return best


def match_shots(long: Path, shots, index: ClipIndex, progress: Callable[[str], None] = lambda _: None) -> list[Match | None]:
    size = fit(probe(long).display_size, SIZE)
    results: list[Match | None] = []
    for shot in shots:
        if shot.index % 10 == 0:
            progress(f"Matching shot {shot.index + 1} of {len(shots)} to the raw clips")
        image = frame_at(long, shot.middle, size)
        match = match_frame(index, image) if image is not None else None
        results.append(refine(index, image, match) if match else None)
    return results
