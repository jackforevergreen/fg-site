# Shorts Builder — Plan (draft, not built yet)

Status: **phase 1 built** (2026-12-08): Shorts tab, job queue API, Mac mini worker (catalog + script writing), teleprompter. See `docs/studio/shorts.md` and `shorts-worker/README.md`. Not yet tested on real footage or the real Mac mini; first real run will download the Whisper model there.

Next (phase 2): worker picks up `shorts/<n> <title>/narration.wav`, transcribes it, assigns clips per line using `output/catalog.json`, 9:16 crop, captions, render a draft MP4 for review.

Source of truth for the workflow: the editing bot's write-up, "Shorts Workflow Spec: Canal Street hand-built cut" (18-page PDF, shared in chat 2026-12-08). It records how the vertical short "Canal Street intro" (v3) was built by hand from the scripts in the bot's workspace (`/workspace/fg-pipeline/shorts/canal-street-intro/`) and proposes how to automate each step. This plan turns that into something we can build.

## Decisions so far

- Lives as a **new "Shorts" tab in Content Studio** (`/admin/content`), reusing its Google sign-in (`studioAdmin` claim), Firestore, private Storage bucket and the `netlify/functions/studio.mjs` API.
- Output: **vertical 9:16 shorts** (1080x1920, 30 fps, H.264 + AAC).
- Jack's own description of the workflow: "upload the audio/video, it pulls the clips." The human stays in the loop at a few approval points.

## The real workflow (Jack, 2026-12-08) — this supersedes earlier assumptions

1. The long-form video is edited and finished (by people).
2. The raw clips used for it are uploaded to its Google Drive folder.
3. From that, **3–5 shorts** are made. Each short is a **new edit made by the AI from scratch**, reusing the long's raw clips and work — not a cut-down of the long's master.

So the tool is an **AI editor that builds several new vertical edits from one long's materials**, with Jack approving in the website.

### How the tool does it

1. **Index the project (once per long).** The Mac mini transcribes the long's voiceover with word timings and catalogs every raw clip: what's in it (AI vision description), usable stretches, where faces and on-screen text are, shaky or blurry parts. It also maps which clip was used under which line in the long — ideally from the editing app's timeline export (exact, free), otherwise by matching master frames to raw clips (the ORB method from the spec).
2. **Propose shorts.** An LLM reads the script + transcript and proposes 3–5 shorts: each a standalone 20–45 s story with its own hook, built from selected voiceover lines (can be reordered), plus title/on-screen text ideas. **Jack picks which ones to make and can edit them.**
3. **Build each edit.** For every line of the short's voiceover the AI picks clips (the long's choice first, alternatives from the clip index), sets cut points on the clip's best moments, picks the 9:16 crop/pan, adds captions, graphics and end card. Output is the edit file.
4. **Review in the website.** Live preview; swap a clip from suggestions, move a cut, nudge a crop, fix caption text, or ask the AI to redo a part ("make the hook punchier").
5. **Render on the Mac mini**, QA, contact sheet, write to the Drive `output/` folder, package caption/title/hashtags, send to the post queue.

### Inputs we'd add to the folder

- ~~Timeline export~~ Not available: the long is an MP4; use frame matching instead.
- **New narration for each short** as its own clean file (no music), after its script is approved.
- Script as before, with sources for facts and prices.

### Decided 2026-12-08

- **Shorts get new narration**, not the long's voiceover. So step 2 becomes: the AI **writes a short script** for each short (from the long's script and transcript), Jack approves/edits it, then the narration is recorded and dropped in the folder (`shorts/<n>/narration.wav`). The tool transcribes it with word timings and edits the clips to it. Decided: **Jack records each one** (teleprompter in the Studio).
- **The long arrives as an MP4 only** (no timeline export). The tool recovers "which raw clip, and which part of it, is at each moment of the long" by matching the MP4's frames against the raw clips (scene detection on the MP4, then feature matching per shot, as the bot did with ORB for Canal Street). Combined with the long's transcript, that gives each script line → clips used. This runs once per long on the Mac mini.

## Update 2026-12-08: Mac mini worker + Drive folder inputs

- **Worker runs on Jack's Mac mini.** Jack prefers working through the website; the Mac mini does the heavy lifting in the background. It polls the Studio API for jobs (outbound only, token auth like Dot), so no ports are opened on the home network. Apple Silicon handles this well: ffmpeg with hardware encoding, fast local Whisper (whisper.cpp / MLX), PyTorch on the Mac GPU (MPS) for face detection and upscaling.
- **Inputs stay in Google Drive.** Google Drive for Desktop on the Mac mini syncs the shorts folders, so the worker reads clips straight off disk (no uploads of big files through the website) and writes results back into the same folder. The website lists folders through the existing Drive integration (`netlify/studio/folders.mjs`).
- **Browser previews need proxies.** iPhone HEVC `.MOV` files don't play in every browser, so the worker makes small 720p H.264 preview copies and uploads those to the Studio bucket for the editor.
- Caveat: when the Mac mini is off or asleep, jobs wait. It should be set to never sleep and to restart after a power cut.

### Standard folder per video (proposed)

```
FG Shorts/
  2026-12 Canal Street/
    script            Google Doc: final script; facts and prices with their source
    audio/            the voiceover (WAV, 48 kHz) — one file
    clips/            original camera clips, as shot (don't re-export)
    master/           (optional) the finished long-form export, if there is one
    assets/           (optional) graphics, thumbnail, photos for cards
    brief             (optional) Google Doc: which shorts to make, hook ideas, notes
    output/           written by the tool: previews, drafts, contact sheets, finals, caption.txt
```

Open: is `audio/` the voiceover only or the final mix with music? Is there usually a finished long-form edit (the Canal Street short was cut from one), or does the short get assembled from raw clips over the voiceover? The second means the tool must also match clips to lines of the script (b-roll assignment).

## What the Canal Street build actually did (summary of the spec)

| Step | What happened | Manual or scripted |
|------|---------------|--------------------|
| Pick clip | First ~31 s of the long-form intro, hand-set end, 1.0 s audio fade-out, then a 3.8 s end card | Manual |
| Reframe | Every shot cropped 608x1080 out of 1920x1080, scaled to 1080x1920. Horizontal center `cx` (0–1) hand-picked per shot; a few linear pans; smoothstep-eased pan on the map shot | Values manual, render scripted |
| Re-source | 3 title shots swapped for cleaner raw phone footage, found by ORB feature matching + homography | Search scripted, choice manual |
| Upscale | Real-ESRGAN (`realesr-general-x4v3`) on CPU for crop shots; Lanczos + unsharp for the rest. The run was partial (5 + 38 frames silently fell back) | Scripted |
| Captions | 28 chunks, max 3 words, typed by hand with hand-typed times. Montserrat 800, 92 px (shrinks to fit 1000 px, min 60), white with ~8 px black stroke, drop shadow, 0.12 s pop-in. y = 1280 by default, moved to dodge graphics | Drawing scripted, text + timing manual |
| Graphics | Map pan, "CANAL STREET" animated title, 3 brand price cards (Rolex/LV/Prada with old → new prices), end card (title + thumbnail + "Watch the full video on our channel" + logo), corner tree watermark; source watermark inpainted | Scripted with hand-set values |
| Audio | Master audio, trimmed, quarter-sine fade-out, silence under end card. No loudness normalization (measured −17.4 LUFS) | Scripted |
| Export | libx264 CRF 16, bt709, faststart; extra `.mov` remux because Google Drive wouldn't play the `.mp4` | Scripted + manual remux |
| QA | Contact sheet per version, single-frame test renders, user feedback (caught "Manhattan" cut off by the crop) | Manual |
| Package | Post caption, hashtags, YouTube title written in chat; nothing posted | Manual |

**Problems the spec flags that the tool must fix:** v3 was rendered partly on top of the v2 encode (not reproducible, double-encoded); hard-coded paths; no single entry point; caption timings typed by hand; brand-card prices with no confirmed source; silent upscale fallbacks; caption text and post copy living only in chat.

Still open from Jack's v3 review: merge single-word captions, drop captions over the brand cards, sharpen the map and title shots.

## The core idea: one "edit file" per short

The spec ends with a JSON data contract (section 11). Make that the center of the tool:

```json
{
  "source": "canal.mov", "start": 0.0, "end": 31.0667, "fps": 30, "out": [1080, 1920],
  "shots":    [{"in": 272, "out": 356, "src": "canal.mov", "cx0": 0.22, "cx1": 0.22, "ease": "none", "sr": true}],
  "captions": [{"t0": 0.66, "t1": 1.50, "text": "Canal Street", "y": 1280}],
  "graphics": [{"type": "title", "t0": 18.03, "t1": 21.1, "text": ["CANAL", "STREET"], "sub": "NYC's Market for Fakes"}],
  "audio":    {"fade_start": 30.05, "fade_dur": 1.0, "pad_to": 34.867},
  "endcard":  {"dur": 3.8, "fade_in": 0.4, "cta": "Watch the full video on our channel"}
}
```

- **Automation fills it in** (transcribe, suggest clips, detect shots, suggest crops, chunk captions).
- **Jack edits it in the Studio** with a live preview. The preview is just the browser playing the source video with the crop, captions and overlays drawn on top, so adjusting it is instant and needs no render.
- **A render worker turns it into the MP4**, always from the original sources (never from a previous encode).
- Every version of the edit file is saved, so v1/v2/v3 are reproducible and comparable.

## Architecture

```
Studio "Shorts" tab (browser)          Netlify studio function            Render worker (Python + GPU)
- upload / pick source                 - auth (studioAdmin)               - polls for jobs (token auth,
- transcript + clip picker     <--->   - Firestore: studioShorts,  <--->    like the Dot / YouTube workers)
- crop / caption / graphics editor       studioShortVersions, jobs        - WhisperX, PySceneDetect,
  with live preview                    - signed upload/download URLs        face detect, OCR, Real-ESRGAN,
- approve render, QA sheet, package    - hands finished short to the        PIL/ffmpeg render, QA checks
                                         existing post queue              - reads/writes the Studio bucket
```

Why a worker: the masters are large (Canal Street was 1.74 GB, 7 minutes) and the steps need ffmpeg, OpenCV, PyTorch and fonts. None of that fits in a Netlify function (6 MB requests, short timeouts) or comfortably in the browser. The bot's existing Python scripts are the starting point for the worker; they need to be cleaned up into one entry point that takes an edit file.

Uploads go straight from the browser to the Studio bucket with a short-lived signed URL (resumable). The bucket stays private.

## Steps, and what the tool does at each

1. **Ingest.** Upload the long-form master (or pick it from the existing Drive folder integration), paste or link the script, optionally point to a raw-clips folder, plus title and thumbnail.
2. **Transcribe + align.** Worker runs WhisperX for word timestamps, then aligns to the script so names are spelled right ("Vuitton", "Manhattan").
3. **Pick clips.** LLM scores candidate segments of 15–45 s (strong opening line, concrete number, surprising promise) and returns 3 options per short on word boundaries. End snaps to a sentence end + 0.3–0.5 s, and the 1.0 s fade sits inside that. **Jack approves one.**
4. **Shots + reframing.** PySceneDetect makes the shot list. Per shot, suggest `cx` from face/person detection, and use OCR to make sure on-screen text (like "Manhattan") is fully inside the crop. **Jack drags `cx` (and pan start/end) per shot in the preview.**
5. **Captions.** Auto-chunk words into 1–3-word chunks (break at punctuation and after prepositions, avoid single-word chunks unless long or emphatic, min ~0.3 s), timed to real word times. Default y = 1280, moved automatically away from graphics. Style is a saved preset (Montserrat 800, 92 px, stroke 8, shadow, 0.12 s pop-in). **Jack edits text inline.**
6. **Graphics.** Templates with fields: title card, item/price cards, end card (title, thumbnail, CTA, logo), corner watermark. Prices must come from a field with a source note, not free typing.
7. **Quality (later phase).** Real-ESRGAN on GPU only where the upscale is > 1.5x or the frame is soft; re-source from raw clips by ORB matching when there's a strong match (≥ ~1000 inliers). Fail the job if any frame is missing instead of silently falling back.
8. **Render.** One from-source render: libx264 preset slow, CRF 15–16, bt709, faststart; also a `.mov` stream-copy remux for Drive; upload with the correct MIME types. Optional loudness normalization (target to decide).
9. **QA.** Automatic checks (1080x1920, 30 fps, duration, bt709, faststart; caption vs. graphic overlap; partly cut-off text via OCR; caption timing vs. word times, flag > 150 ms drift) plus an auto-built contact sheet. **Jack approves.**
10. **Package + post.** LLM drafts title, caption and hashtags from the script (hook-first, lowercase casual caption like the Canal Street one). Approved short goes into the existing Studio review → post flow.

## Build phases

1. **Foundation.** Shorts tab, upload to bucket, worker skeleton + job queue, transcription + script alignment, transcript viewer.
2. **Pick + caption.** Clip suggestions and approval; auto captions + editor; browser preview with a single fixed center crop.
3. **Reframe + render.** Shot detection, per-shot crop/pan editor, watermark, end card, audio fade, from-source render, contact sheet. **First real end-to-end short.**
4. **Graphics + package.** Title and price-card templates, LLM caption/title/hashtags, hand-off to the post queue (Studio posts are image-only today; needs video support).
5. **Smart extras.** Auto-reframe (face detection + OCR text safety), automated QA checks, Real-ESRGAN on GPU, raw-clip re-sourcing.

## Open questions

- ~~Where does the worker run?~~ Decided: Jack's Mac mini.
- **Where is the fg-pipeline code?** Is it in a Git repo we can use, or only on the bot's machine?
- ~~Masters~~ Decided: stay in Google Drive, synced to the Mac mini.
- **One short per video, or several?** The Canal Street short was a teaser of the intro, ending on "Watch the full video on our channel".
- **Loudness target** (e.g. −14 LUFS, common for social), or leave as-is.
- **Do brand/price cards recur** across videos, or was that Canal Street only? That decides whether the card template is phase 4 or later.
- Answers to the spec's "not confirmed" list, mainly how caption timings were made and where the card prices came from.
