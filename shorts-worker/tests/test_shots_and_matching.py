import numpy as np

from fgshorts.folder import open_folder
from fgshorts.matching import build_index, match_shots
from fgshorts.media import probe
from fgshorts.shots import detect_shots, find_cuts


def test_find_cuts_ignores_steady_motion():
    x = np.linspace(0, 4 * np.pi, 64)
    a = np.tile(127 + 100 * np.sin(x), (36, 1))  # smooth stripes that pan, then a different picture
    b = np.tile(np.linspace(0, 255, 36)[:, None], (1, 64))
    frames = np.stack([np.roll(a, i, axis=1) if i < 15 else np.roll(b, i, axis=1) for i in range(30)]).astype(np.uint8)
    assert find_cuts(frames) == [1.5]
    assert find_cuts(np.zeros((20, 36, 64), np.uint8)) == []


def test_shots_are_traced_back_to_their_raw_clips(project):
    folder = open_folder(project)
    assert folder.long.name == "Long.mp4" and len(folder.clips) == 3
    shots = detect_shots(folder.long, probe(folder.long).duration)
    assert [round(s.t0, 1) for s in shots] == [0.0, 2.0, 3.5]
    matches = match_shots(folder.long, shots, build_index(folder.clips))
    names = [folder.clips[m.clip].name if m else None for m in matches]
    assert names == ["IMG_0.mov", "IMG_1.mov", "IMG_2.mov"]
    # Middle of each shot, in clip time: 1.0+1.0, 0.5+0.75, 2.0+1.0, refined to a tenth of a second.
    for match, expected in zip(matches, [2.0, 1.25, 3.0]):
        assert abs(match.clip_time - expected) <= 0.15, (match, expected)
