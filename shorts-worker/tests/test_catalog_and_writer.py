import json
from types import SimpleNamespace

from fgshorts.catalog import load_catalog, run_catalog
from fgshorts.folder import open_folder
from fgshorts.transcribe import Word
from fgshorts.writer import Shorts, build_prompt, check, write_shorts


def fake_transcriber(video, script, model):
    words = [Word(0.2, 0.6, "This"), Word(0.6, 0.9, "is"), Word(0.9, 1.4, "Canal"), Word(1.4, 1.9, "Street."),
             Word(2.2, 2.6, "Fake"), Word(2.6, 3.2, "Rolex."), Word(3.8, 4.3, "Busy"), Word(4.3, 4.9, "sidewalks.")]
    return words, "fake"


def test_catalog_writes_json_and_summary(project):
    folder = open_folder(project)
    progress = []
    result = run_catalog(folder, "", progress=progress.append, transcriber=fake_transcriber)
    assert result["summary"] == {"duration": 5.5, "clipCount": 3, "shotCount": 3, "matchedShots": 3, "wordCount": 8, "transcriber": "fake"}
    assert [s["text"] for s in result["segments"]] == ["This is Canal Street.", "Fake Rolex.", "Busy sidewalks."]
    catalog = load_catalog(folder)
    assert [s["clip"] for s in catalog["shots"]] == ["clips/IMG_0.mov", "clips/IMG_1.mov", "clips/IMG_2.mov"]
    assert abs(catalog["shots"][0]["clipT0"] - 1.0) <= 0.15
    assert (folder.output / "transcript.txt").read_text().startswith("[0.2] This is Canal Street.")
    assert any("Transcribing" in p for p in progress)
    prompt = build_prompt(catalog, "This is Canal Street.", 3, "Lead with prices.")
    assert "[2.2-3.2] Fake Rolex. (footage: IMG_1.mov)" in prompt
    assert "<editor_notes>\nLead with prices.\n</editor_notes>" in prompt


SHORT = {"title": "The $100 Rolex", "hook": "You can buy a Rolex for $100.",
         "narration": "You can buy a Rolex for $100. " + "word " * 70, "targetSeconds": 30, "why": "Number first.",
         "beats": [{"text": "Rolex", "sourceStart": 2.2, "sourceEnd": 3.2}]}


def test_check_flags_scripts_that_dont_fit():
    good = Shorts.model_validate({"scripts": [SHORT]})
    assert check(good, 5.5) == []
    bad = Shorts.model_validate({"scripts": [{**SHORT, "hook": "Different opening.", "targetSeconds": 60,
                                              "beats": [{"text": "x", "sourceStart": 1, "sourceEnd": 99}]}]})
    assert len(check(bad, 5.5)) == 3


class FakeClient:
    def __init__(self, replies):
        self.replies, self.calls = list(replies), []
        self.beta = SimpleNamespace(messages=SimpleNamespace(stream=self.stream))

    def stream(self, **kwargs):
        self.calls.append(kwargs)
        text = self.replies.pop(0)
        message = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=text)])
        return _Stream(message)


class _Stream:
    def __init__(self, message):
        self.message = message

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def get_final_message(self):
        return self.message


def test_writer_retries_once_with_the_problems(project):
    catalog = load_catalog(open_folder(project))
    client = FakeClient([json.dumps({"scripts": [{**SHORT, "hook": "Wrong."}]}), json.dumps({"scripts": [SHORT]})])
    result = write_shorts(catalog, "", 1, "", client=client)
    assert result["scripts"][0]["title"] == "The $100 Rolex"
    assert client.calls[0]["model"] == "claude-opus-5-5" and client.calls[0]["fallbacks"] == "default"
    assert "must start with the hook" in client.calls[1]["messages"][-1]["content"]
