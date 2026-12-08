# Shorts worker (Mac mini)

The Studio website is where you start jobs and review results. This worker is the part that does the heavy video work. It runs on the Mac mini, asks the Studio for jobs every 30 seconds, reads the video folders that Google Drive for Desktop syncs, and writes its results back into each folder's `output/` subfolder. It only makes outgoing requests, so nothing on the home network is opened up.

What it does today:

- **Catalog** a long video: transcribes it with a time for every word (spelling names the way the script does), finds every cut, and works out which raw clip, and which moment of it, each shot came from. Results: `output/catalog.json` and `output/transcript.txt`, plus a summary on the Studio page.
- **Write** 3–5 short scripts from the catalog with Claude (`claude-opus-5-5`). Each has a hook, the narration to record, and beats pointing at the footage that fits.

## One-time setup

1. **Tools.** Install [Homebrew](https://brew.sh), then:

   ```bash
   brew install ffmpeg python@3.12
   ```

2. **Google Drive for Desktop.** Sign in with the account that can see the **FG Shorts** folder. In its preferences choose **Mirror files** (or right-click FG Shorts → *Available offline*) so videos are on disk rather than downloaded on demand.

3. **Code.**

   ```bash
   git clone https://github.com/jackforevergreen/fg-site.git ~/fg-site
   ```

   ```bash
   cd ~/fg-site/shorts-worker && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt mlx-whisper
   ```

4. **Claude access.** Sign in once with `ant auth login` (Claude Console account), or put an `ANTHROPIC_API_KEY` in the settings file below.

5. **Settings.** Create `~/.config/fgshorts/env`:

   ```
   STUDIO_URL=https://www.forevergreen.earth
   STUDIO_SHORTS_WORKER_TOKEN=<same value as the Netlify variable>
   FG_SHORTS_ROOT=/Users/<you>/Library/CloudStorage/GoogleDrive-<account>/Shared drives/<drive>/FG Shorts
   # ANTHROPIC_API_KEY=sk-ant-...   (only if you didn't use ant auth login)
   ```

   ```bash
   chmod 600 ~/.config/fgshorts/env
   ```

6. **Keep it running.** Edit `launchd/earth.forevergreen.shorts-worker.plist` (replace `USERNAME`), then:

   ```bash
   cp launchd/earth.forevergreen.shorts-worker.plist ~/Library/LaunchAgents/
   ```

   ```bash
   launchctl load ~/Library/LaunchAgents/earth.forevergreen.shorts-worker.plist
   ```

   In System Settings → Energy, turn on **Prevent automatic sleeping** and **Start up automatically after a power failure**. Logs go to `~/Library/Logs/fgshorts.log`.

## Trying it without the website

```bash
.venv/bin/python -m fgshorts catalog "$FG_SHORTS_ROOT/2026-12 Canal Street" --script script.txt
```

```bash
.venv/bin/python -m fgshorts write "$FG_SHORTS_ROOT/2026-12 Canal Street" --count 3 --notes "Lead with the prices"
```

The first transcription downloads the Whisper model (about 1.5 GB). Set `FG_WHISPER_MODEL` to use a different one.

## Tests

```bash
.venv/bin/pip install pytest && .venv/bin/python -m pytest -q tests
```

The tests build tiny synthetic videos with ffmpeg, cut a "long" from them (one shot zoomed in, as editors do), and check that every shot is traced back to the right clip and moment.
