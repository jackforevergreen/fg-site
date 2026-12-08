# Studio Shorts

The **Shorts** tab in Content Studio (`/admin/content?tab=shorts`) turns one finished long video into 3–5 new vertical shorts. The website is where you start jobs and review results. A worker on the Mac mini does the heavy video work: see [`shorts-worker/README.md`](../../shorts-worker/README.md).

## How it works today (phase 1)

1. **One Drive folder per long video**, inside the FG Shorts folder:

   ```
   FG Shorts/
     2026-12 Canal Street/
       Script          Google Doc (or Script.txt): the long's script
       master/         the finished long video (MP4)
       clips/          the original camera clips, as shot
       output/         written by the Mac mini
       shorts/         one subfolder per short, for your recordings
   ```

2. **Catalog video.** The Mac mini transcribes the long with a time for every word (spelling names as the script does), finds every cut, and works out which raw clip, and which moment of it, each shot came from. The Studio shows the transcript, how many shots were traced back to clips, and which clips were never used in the long.
3. **Write shorts.** Claude writes 1–5 scripts from the script, transcript and footage. Each has a title, narration whose first sentence is the hook, the reason it works, and beats pointing at the footage that fits. Notes for Claude steer it ("one about the prices").
4. **Review.** Edit the title and narration, then approve or skip each one. Writing again replaces drafts but keeps approved scripts. The word count shows the expected length at 2.5 words a second.
5. **Record.** Approved scripts open in a full-screen teleprompter (space to scroll, Esc to close). Save each recording as `shorts/<n> <title>/narration.wav` in the video's folder.

Next phase: the Mac mini picks up each recording, transcribes it, picks clips for every line, crops to 9:16, adds captions and renders the short for review.

## Configure

Netlify **Functions** variables, in addition to the Studio ones in [README.md](README.md):

| Variable | Value |
| --- | --- |
| `STUDIO_SHORTS_DRIVE_FOLDER` | Drive ID of the FG Shorts folder (the last part of its URL). Share the folder with Studio's Drive service account as Viewer. |
| `STUDIO_SHORTS_WORKER_TOKEN` | Random token, at least 32 characters, different from the Dot and YouTube worker tokens. Generate with `openssl rand -hex 32` and put the same value in the Mac mini's `~/.config/fgshorts/env`. |

The Claude API key lives only on the Mac mini, not in Netlify.

## API

Admin actions (Studio sign-in): `GET shorts-folders`, `POST shorts-start {folderId}`, `GET shorts-project?id=`, `POST shorts-write {projectId, count, notes}`, `POST shorts-script {id, version, operation: save|approve|skip|reopen, title?, hook?, narration?}`.

Worker actions (bearer `STUDIO_SHORTS_WORKER_TOKEN`): `POST shorts-claim {claimId}`, `POST shorts-heartbeat {jobId, claimId, progress}`, `POST shorts-complete {jobId, claimId, result}`, `POST shorts-fail {jobId, claimId, error}`.

One job runs per video at a time. A claimed job whose worker stops sending heartbeats for 15 minutes goes back in the queue. After three such attempts it is marked failed. Data lives in the `studioShortProjects`, `studioShortJobs` and `studioShortScripts` Firestore collections, which deny client access.

## Tests

```bash
node --test tests/studio-shorts.test.mjs
```

The full job flow runs against the Firebase emulators, with Drive mocked:

```bash
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8089 node tests/studio-shorts-emulator.mjs
```
