# Voiceover storyboards

Branch feature for the Studio Shorts tab. Keep the existing long-form catalog and script tools accessible from “Open long-form script tools”. Do not deploy or point a worker at the live site until the staging checks below pass.

## Editor flow

1. In /admin/content?tab=shorts, upload the final MP3, WAV or M4A or paste an approved Google Drive file link. Give it a title and choose Create storyboard. Only this action or an explicit retry queues preparation.
2. The Mac uses the existing Forevergreen engine's local ingest, transcription, normalization, captions and visual planning commands. No separate approvals between stages. The worker sends only the display fields and audio checksum back to Studio.
3. Review one continuous vertical list. Each shot shows a visual requirement, narration, framing, motion and all cues that start in it. A cue crossing a cut appears once. Click a time or caption to hear the original voiceover. Text descriptions are unresolved requests. A JPEG still is optional and must come from a real time-aligned draft. There is no asset search or synthetic preview.
4. Add typed notes or use device keyboard dictation. Choose a shot, caption or playback moment. Unsent notes live in page memory. Send changes once, or approve the entire version with no pending notes. Approval records the reviewed snapshot only. It never publishes or launches rendering.
5. The Mac editor retrieves changes by the project ID shown under the title. Each decision is archived in Firestore history. A returned revision needs a new approval. Refresh a changes-requested board to see the new version. Revising a storyboard does not edit the audio, change the renderer or automatically apply changes to a source timeline.

## Staging prerequisites

Use isolated staging Firebase/Storage, a private bucket with no client or public read/write of private-storyboards/, and the existing Studio administrator auth. Firestore stores studioStoryboards documents and history subcollections. Retain the existing default-deny client rules. Add lifecycle cleanup for abandoned chunks and agree on retention for completed recordings before enabling real projects. Storage chunks are private, 3 MiB each, up to 24 MiB total, maximum 10 minutes. Large or slow Drive imports can time out. For Drive set STUDIO_VOICEOVER_FOLDER to the folder ID, share only that folder with the Studio Drive service account as Viewer, and put the file directly inside it. Studio checks the parent ID before importing a private copy. It never writes to Drive.

Use the existing Studio setup including STUDIO_STORAGE_BUCKET and the dedicated STUDIO_SHORTS_WORKER_TOKEN. Keep that token separate from Dot and YouTube, set it securely on both sides, and do not put it in client variables or Git. Set STUDIO_URL to the trusted HTTPS staging origin on the Mac and FG_ENGINE_ROOT to the local Phase 3 checkout. The engine, weights, credentials and media stay outside the website repository. The bridge uses only the Python standard library and launches the engine's .venv-planning/bin/python.

From shorts-worker/ with the above environment loaded:

    python3 -m fgshorts.storyboards once
    python3 -m fgshorts.storyboards listen

Use once for a single claim. Optional listen mode checks the queue every 30 seconds and never calls AI while idle. No launchd service is installed. Do not use the long-form runner for these jobs. A stuck job can be manually retried after 15 minutes. A new claim fences off old results. Stage errors show in Studio and detailed logs stay in the engine's ignored work/phase3/studio/UUID/ folder.

## Revisions

    python3 -m fgshorts.storyboards feedback UUID
    python3 -m fgshorts.storyboards return UUID
    python3 -m fgshorts.storyboards return UUID --preview /path/to/time-aligned-draft.mp4

Read feedback.json, edit the generated revision-N.json, then use one return command. This is a manual editorial handoff. Preserve the audio hash, duration and shot continuity. Remove stale preview fields if replacing a visual. The optional preview flag embeds a small JPEG from each shot midpoint. Verify that the draft is accurate, pre-cleared and free of identifying details before sending. Duration alone cannot verify correspondence. Maximum board size is 650,000 JSON bytes. Use fewer or smaller previews if necessary.

## Checks

    node --test tests/storyboards.test.mjs
    npx tsc -p tsconfig.app.json

The route tests use local doubles. Before merging, verify admin access, reject non-admin requests, test private file permissions, exercise direct upload and a scoped Drive link, run the worker, try a stale decision in a second session and review one returned revision. Verify staging has no production publication credentials. Do not merge this branch independently of its parent Shorts changes without reviewing that diff.
