"""The worker loop: claim a job, keep it alive with heartbeats, do it, report back."""
from __future__ import annotations

import logging
import threading
import time
import uuid
from pathlib import Path

from .catalog import load_catalog, run_catalog
from .config import Config
from .folder import open_folder
from .studio import Studio, StudioError
from .writer import write_shorts

log = logging.getLogger("fgshorts")
HEARTBEAT_SECONDS = 60


class Heartbeat:
    def __init__(self, studio: Studio, job: dict):
        self.studio, self.job = studio, job
        self.progress = "Starting…"
        self.lost = threading.Event()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def update(self, progress: str) -> None:
        log.info(progress)
        self.progress = progress[:200]
        if self.lost.is_set():
            raise RuntimeError("The Studio gave this job to another worker.")

    def _run(self) -> None:
        last = None
        while not self._stop.wait(5):
            if self.progress == last and time.monotonic() - self._sent < HEARTBEAT_SECONDS:
                continue
            try:
                self.studio.post("shorts-heartbeat", {"jobId": self.job["id"], "claimId": self.job["claimId"], "progress": self.progress})
                last, self._sent = self.progress, time.monotonic()
            except StudioError as error:
                if error.status == 409:
                    self.lost.set()
                    return
            except Exception:  # network blips: the lease is long enough to try again
                log.warning("Heartbeat failed; will retry.", exc_info=True)

    def __enter__(self):
        self._sent = 0.0
        self._thread.start()
        return self

    def __exit__(self, *_):
        self._stop.set()
        self._thread.join(timeout=10)


def do_job(job: dict, config: Config, beat: Heartbeat) -> dict:
    project = job["project"]
    folder = open_folder(config.shorts_root / project["name"])
    if job["kind"] == "catalog":
        return run_catalog(folder, project["script"], config.whisper_model, beat.update)
    if job["kind"] == "write":
        return write_shorts(load_catalog(folder), project["script"], job["input"]["count"], job["input"]["notes"], beat.update)
    raise RuntimeError(f"Unknown job kind: {job['kind']}")


def friendly(error: Exception) -> str:
    text = str(error) or error.__class__.__name__
    if error.__class__.__name__ == "AuthenticationError":
        text = "The Mac mini can't sign in to Claude. Run `ant auth login` or set ANTHROPIC_API_KEY in ~/.config/fgshorts/env."
    return text[:1000]


def run_once(studio: Studio, config: Config) -> bool:
    job = studio.post("shorts-claim", {"claimId": str(uuid.uuid4())}).get("job")
    if not job:
        return False
    log.info("Claimed %s job for %s", job["kind"], job["project"]["name"])
    ids = {"jobId": job["id"], "claimId": job["claimId"]}
    with Heartbeat(studio, job) as beat:
        try:
            result = do_job(job, config, beat)
        except Exception as error:  # report every failure to the Studio so it shows on the page
            log.exception("Job failed")
            if not beat.lost.is_set():
                studio.post("shorts-fail", {**ids, "error": friendly(error)})
            return True
    studio.post("shorts-complete", {**ids, "result": result})
    log.info("Finished %s job for %s", job["kind"], job["project"]["name"])
    return True


def run_forever(config: Config) -> None:
    studio = Studio(config.studio_url, config.token)
    log.info("Watching %s for shorts jobs; videos live in %s", config.studio_url, config.shorts_root)
    while True:
        try:
            if run_once(studio, config):
                continue
        except Exception:
            log.exception("Could not reach the Studio; trying again shortly.")
        time.sleep(config.poll_seconds)


def local(path: Path, kind: str, count: int = 3, notes: str = "", script_file: Path | None = None) -> dict:
    """Run a job on a folder without the Studio, for testing on the Mac mini."""
    script = script_file.read_text() if script_file else ""
    folder = open_folder(path)
    if kind == "catalog":
        return run_catalog(folder, script, progress=log.info)
    return write_shorts(load_catalog(folder), script, count, notes, log.info)
