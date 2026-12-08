"""Talks to the Studio API at /api/studio with the shorts worker token. Outbound requests only."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request


class StudioError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(f"{status}: {message}")
        self.status = status


class Studio:
    def __init__(self, base_url: str, token: str):
        self.base_url = base_url
        self.token = token

    def post(self, action: str, payload: dict, retries: int = 4) -> dict:
        url = f"{self.base_url}/api/studio?{urllib.parse.urlencode({'action': action})}"
        data = json.dumps(payload).encode()
        for attempt in range(retries + 1):
            request = urllib.request.Request(url, data=data, method="POST", headers={
                "Authorization": f"Bearer {self.token}", "Content-Type": "application/json",
                "User-Agent": "fgshorts-worker/1",
            })
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    return json.loads(response.read() or b"{}")
            except urllib.error.HTTPError as error:
                message = (json.loads(error.read() or b"{}") or {}).get("error", error.reason)
                if error.code < 500 or attempt == retries:
                    raise StudioError(error.code, message) from None
            except (urllib.error.URLError, TimeoutError):
                if attempt == retries:
                    raise
            time.sleep(2 ** attempt)
        raise AssertionError("unreachable")
