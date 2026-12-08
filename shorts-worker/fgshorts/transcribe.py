"""Word-timed transcription. Uses mlx-whisper on Apple Silicon when installed, faster-whisper otherwise.
The script (if there is one) fixes the spelling of names the speech model gets wrong."""
from __future__ import annotations

import difflib
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path

from .media import extract_audio


@dataclass
class Word:
    t0: float
    t1: float
    text: str


def _vocabulary(script: str) -> dict[str, str]:
    """Distinctive script words (capitalised names, long words), keyed by their lower-case form."""
    words = re.findall(r"[A-Za-z][A-Za-z'’.-]*[A-Za-z]", script)
    vocab = {}
    for word in words:
        if word[0].isupper() or len(word) >= 8:
            vocab.setdefault(word.lower(), word)
    return vocab


def respell(words: list[Word], script: str) -> list[Word]:
    """Replace near-misses with the script's spelling ("Viton" -> "Vuitton"); punctuation is kept."""
    vocab = _vocabulary(script)
    if not vocab:
        return words
    keys = list(vocab)
    fixed = []
    for word in words:
        match = re.match(r"^(\W*)([\w'’.-]*\w)(\W*)$", word.text.strip())
        if not match:
            fixed.append(Word(word.t0, word.t1, word.text.strip()))
            continue
        lead, core, tail = match.groups()
        if core.lower() in vocab:
            replacement = vocab[core.lower()] if core[0].isupper() or vocab[core.lower()][0].isupper() else core
        else:
            close = [k for k in difflib.get_close_matches(core.lower(), keys, n=1, cutoff=0.8) if k[0] == core[0].lower()]
            replacement = vocab[close[0]] if close and len(core) >= 4 else core
        fixed.append(Word(word.t0, word.t1, f"{lead}{replacement}{tail}"))
    return fixed


def sentences(words: list[Word], max_gap: float = 0.8, max_words: int = 40) -> list[dict]:
    """Group words into sentence-sized segments for the transcript view and the script writer."""
    segments, current = [], []
    for word in words:
        if current and (word.t0 - current[-1].t1 > max_gap or len(current) >= max_words):
            segments.append(current)
            current = []
        current.append(word)
        if re.search(r"[.!?…]['\"”’)]*$", word.text.strip()):
            segments.append(current)
            current = []
    if current:
        segments.append(current)
    return [{"t0": round(s[0].t0, 2), "t1": round(s[-1].t1, 2), "text": " ".join(w.text.strip() for w in s)} for s in segments]


def _prompt(script: str) -> str:
    names = sorted(set(_vocabulary(script).values()))
    return ("Forevergreen. " + ", ".join(names))[:800] if names else "Forevergreen."


def transcribe(video: Path, script: str = "", model: str = "") -> tuple[list[Word], str]:
    with tempfile.TemporaryDirectory() as tmp:
        audio = extract_audio(video, Path(tmp) / "audio.wav")
        try:
            import mlx_whisper  # type: ignore[import-not-found]
        except ImportError:
            mlx_whisper = None
        if mlx_whisper is not None:
            repo = model or "mlx-community/whisper-large-v3-turbo"
            result = mlx_whisper.transcribe(str(audio), path_or_hf_repo=repo, word_timestamps=True, initial_prompt=_prompt(script))
            words = [Word(w["start"], w["end"], w["word"]) for seg in result["segments"] for w in seg.get("words", [])]
            engine = f"mlx-whisper {repo.split('/')[-1]}"
        else:
            from faster_whisper import WhisperModel

            name = model or "large-v3-turbo"
            segments, _ = WhisperModel(name, compute_type="int8").transcribe(
                str(audio), word_timestamps=True, initial_prompt=_prompt(script), vad_filter=True,
            )
            words = [Word(w.start, w.end, w.word) for seg in segments for w in (seg.words or [])]
            engine = f"faster-whisper {name}"
    return respell(words, script), engine
