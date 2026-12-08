"""Write new short scripts from a cataloged long video with Claude."""
from __future__ import annotations

import json
from typing import Callable

import anthropic
from pydantic import BaseModel, Field, ValidationError, model_validator

MODEL = "claude-opus-5-5"
WORDS_PER_SECOND = 2.5


class Beat(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    sourceStart: float = Field(ge=0)
    sourceEnd: float = Field(ge=0)

    @model_validator(mode="after")
    def ordered(self):
        if self.sourceEnd <= self.sourceStart:
            raise ValueError("sourceEnd must be after sourceStart")
        return self


class Short(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    hook: str = Field(min_length=1, max_length=300)
    narration: str = Field(min_length=1, max_length=2500)
    targetSeconds: int = Field(ge=10, le=90)
    why: str = Field(max_length=1000)
    beats: list[Beat] = Field(max_length=40)


class Shorts(BaseModel):
    scripts: list[Short] = Field(min_length=1, max_length=8)


SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["scripts"],
    "properties": {"scripts": {"type": "array", "items": {
        "type": "object", "additionalProperties": False,
        "required": ["title", "hook", "narration", "targetSeconds", "why", "beats"],
        "properties": {
            "title": {"type": "string", "description": "Working title, also a candidate YouTube Shorts title."},
            "hook": {"type": "string", "description": "The first spoken sentence, exactly as it opens the narration."},
            "narration": {"type": "string", "description": "The full voiceover to record, plain spoken English."},
            "targetSeconds": {"type": "integer", "description": "Expected length when read aloud."},
            "why": {"type": "string", "description": "One or two sentences: why this works as a standalone short."},
            "beats": {"type": "array", "description": "The narration split into beats, each with the stretch of the long "
                      "video (seconds) whose footage fits it.", "items": {
                "type": "object", "additionalProperties": False, "required": ["text", "sourceStart", "sourceEnd"],
                "properties": {"text": {"type": "string"}, "sourceStart": {"type": "number"}, "sourceEnd": {"type": "number"}},
            }},
        },
    }}},
}

SYSTEM = """You write narration for vertical short videos (TikTok, Instagram Reels, YouTube Shorts) for Forevergreen, a channel about nature, climate, cities, geography and history. Each short is cut from the footage of one finished long video, but it is a new edit with new narration that the host records.

What makes a Forevergreen short work:
- The first sentence is the hook and carries the whole short: a concrete number, a surprising fact, or a clear promise. No greetings, no "in this video".
- It stands alone: someone who never saw the long video understands it.
- One idea per short, told in order, ending on a complete thought. It can close by pointing to the full video on the channel, but doesn't have to.
- Plain spoken English the host can read naturally: short sentences, no em dashes, no hype words, no engagement bait.
- Facts come only from the script and transcript you're given. Don't add numbers, prices, names or claims that aren't in them, and keep any uncertainty they express.
- About 2.5 spoken words per second. A 30-second short is about 75 words.

Each beat points at the stretch of the long video whose footage suits it, so the editor can find the shots. Use the transcript timings and the footage notes; a beat can reuse footage from anywhere in the long, not only where that topic was narrated. Each short should cover a different angle so they don't repeat each other."""


def _footage(catalog: dict) -> str:
    lines = []
    for seg in catalog["segments"]:
        shots = [s for s in catalog["shots"] if s["t1"] > seg["t0"] and s["t0"] < seg["t1"]]
        clips = sorted({s["clip"].split("/")[-1] for s in shots if s["clip"]})
        note = f" (footage: {', '.join(clips)})" if clips else ""
        lines.append(f"[{seg['t0']:.1f}-{seg['t1']:.1f}] {seg['text']}{note}")
    return "\n".join(lines)


def build_prompt(catalog: dict, script: str, count: int, notes: str) -> str:
    unused = [c for c in catalog["clips"] if not c["used"]]
    parts = [
        f"Write {count} different shorts from this long video ({catalog['long']['duration']:.0f} seconds long).",
        f"<editor_notes>\n{notes.strip()}\n</editor_notes>" if notes.strip() else "",
        f"<script>\n{script.strip()}\n</script>" if script.strip() else "There is no written script; rely on the transcript.",
        "<transcript>\nEach line: [start-end seconds in the long video] what was said (which raw clips are on screen).\n"
        f"{_footage(catalog)}\n</transcript>",
        ("<unused_footage>\nRaw clips that never made it into the long, so they're fresh for the shorts:\n"
         + "\n".join(f"- {c['file']} ({c['duration']:.0f} s)" for c in unused) + "\n</unused_footage>") if unused else "",
    ]
    return "\n\n".join(p for p in parts if p)


def check(shorts: Shorts, duration: float) -> list[str]:
    problems = []
    for n, short in enumerate(shorts.scripts, 1):
        if not short.narration.strip().startswith(short.hook.strip()[:20]):
            problems.append(f"Short {n}: the narration must start with the hook.")
        for beat in short.beats:
            if beat.sourceEnd > duration + 1:
                problems.append(f"Short {n}: a beat points past the end of the long video ({duration:.0f} s).")
        words = len(short.narration.split())
        if abs(words / WORDS_PER_SECOND - short.targetSeconds) > max(8, short.targetSeconds * 0.35):
            problems.append(f"Short {n}: {words} words doesn't fit {short.targetSeconds} seconds at 2.5 words a second.")
    return problems


def write_shorts(catalog: dict, script: str, count: int, notes: str,
                 progress: Callable[[str], None] = lambda _: None, client: anthropic.Anthropic | None = None) -> dict:
    client = client or anthropic.Anthropic()
    messages = [{"role": "user", "content": build_prompt(catalog, script, count, notes)}]
    for attempt in range(2):
        progress("Writing short scripts with Claude" if attempt == 0 else "Fixing the scripts Claude wrote")
        with client.beta.messages.stream(
            model=MODEL, max_tokens=32000, system=SYSTEM, messages=messages,
            thinking={"type": "adaptive"}, output_config={"effort": "high", "format": {"type": "json_schema", "schema": SCHEMA}},
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        ) as stream:
            response = stream.get_final_message()
        if response.stop_reason == "refusal":
            raise RuntimeError("Claude declined to write these scripts. Try different editor notes.")
        if response.stop_reason == "max_tokens":
            raise RuntimeError("Claude ran out of room writing the scripts. Ask for fewer shorts.")
        text = next((b.text for b in response.content if b.type == "text"), "")
        try:
            shorts = Shorts.model_validate(json.loads(text))
            problems = check(shorts, catalog["long"]["duration"])
        except (json.JSONDecodeError, ValidationError) as error:
            shorts, problems = None, [f"The reply didn't match the format: {error}"[:2000]]
        if not problems and shorts is not None:
            return shorts.model_dump()
        messages += [{"role": "assistant", "content": response.content},
                     {"role": "user", "content": "Please fix these problems and return all the scripts again:\n- " + "\n- ".join(problems)}]
    raise RuntimeError("Claude's scripts still had problems after a retry: " + "; ".join(problems)[:800])
