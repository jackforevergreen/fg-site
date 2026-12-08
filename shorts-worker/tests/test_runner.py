from pathlib import Path

from fgshorts import runner
from fgshorts.config import Config

CONFIG = Config(studio_url="https://studio.example", token="t" * 40, shorts_root=Path("/videos"), whisper_model="", poll_seconds=1)
JOB = {"id": "job1", "claimId": "c1", "kind": "catalog", "input": {}, "project": {"name": "2026-12 Canal Street", "script": ""}}


class FakeStudio:
    def __init__(self, job):
        self.job, self.posts = job, []

    def post(self, action, payload):
        self.posts.append((action, payload))
        return {"job": self.job} if action == "shorts-claim" else {"ok": True}


def test_completed_job_is_reported(monkeypatch):
    studio = FakeStudio(JOB)
    monkeypatch.setattr(runner, "do_job", lambda job, config, beat: {"summary": {}})
    assert runner.run_once(studio, CONFIG) is True
    assert studio.posts[-1] == ("shorts-complete", {"jobId": "job1", "claimId": "c1", "result": {"summary": {}}})


def test_failures_are_reported_in_plain_words(monkeypatch):
    studio = FakeStudio(JOB)

    def boom(job, config, beat):
        raise FileNotFoundError("No long video found. Put the finished MP4 in the folder's master/ subfolder.")
    monkeypatch.setattr(runner, "do_job", boom)
    runner.run_once(studio, CONFIG)
    action, payload = studio.posts[-1]
    assert action == "shorts-fail" and payload["error"].startswith("No long video found")


def test_nothing_to_do():
    assert runner.run_once(FakeStudio(None), CONFIG) is False
