# Video Clipper — Plan (draft, not built yet)

Status: **planning only**. Nothing in this file is implemented. Decisions so far:

- Lives as a **new tab in Content Studio** (`/admin/content`), reusing its Google sign-in (`studioAdmin` claim), Firebase Storage bucket, Firestore, and the single `netlify/functions/studio.mjs` API.
- Output for v1: **vertical shorts (9:16)** for TikTok, Instagram Reels and YouTube Shorts.
- The user's **editing bot** is a separate GPT/assistant (not Dot). Its steps are still to be collected; see "Questions for the editing bot" below. Its answers should be folded into the step details before building.

## Simplified workflow (Jack, latest)

The real workflow is: **upload an audio file → the tool pulls the clips.** So v1 is:

1. Upload audio (optionally a script).
2. Transcribe with word timestamps.
3. AI picks the best clips from the transcript; Jack approves or adjusts start/end on the transcript.
4. Export each approved clip as an audio file plus its transcript text (and an SRT caption file).

Cropping, burned-in captions and visual edits (steps 3–5 below) become a later phase, needed only if clips are turned into vertical videos (e.g. an audiogram: waveform + captions on a branded 9:16 background). Audio-only v1 removes the render-server question: cutting audio is light enough to do in the browser.

## The full pipeline (later phases)

One long video goes in, several finished vertical clips come out. Every step saves its result, so a person can stop, check, and correct before the next step runs.

| # | Step | Input | Output | Who does it |
|---|------|-------|--------|-------------|
| 1 | Upload + transcribe | Video file, optional script | Transcript with a timestamp for every word | Transcription API |
| 2 | Pick clips | Transcript | 5–15 candidate clips (start/end, hook, title, score, reason) | LLM proposes, person approves |
| 3 | Format | Approved clip | 9:16 crop plan (where to frame the speaker over time), trimmed start/end | Auto-suggest, person adjusts |
| 4 | Captions | Clip's words | Caption lines (2–4 words each), styled | Auto from transcript, person edits text |
| 5 | Edits + render | All of the above | Finished MP4 + caption file, ready to post | Render step, person reviews |

### 1. Upload and transcription

- **Upload path.** Netlify functions can't carry video (about 6 MB request limit, short timeouts). The function should hand the browser a short-lived **signed upload URL** for the Studio bucket (`studio/videos/{videoId}/source.mp4`) and the browser uploads straight to Storage. This keeps the current rule that the bucket is never publicly readable.
- **Audio only for transcription.** Extract audio (mono, 16 kHz) so the file sent for transcription is small.
- **Provider options** (confirm current limits and pricing before choosing):
  - OpenAI Whisper API: word timestamps, but a ~25 MB file cap, so long videos need chunking.
  - AssemblyAI or Deepgram: accept a URL (we pass a short-lived signed URL), no practical size cap, word timestamps, speaker labels, filler-word detection. **Likely the better fit.**
- **Script upload (optional).** If there's a script, use it to fix the spelling of names and terms in the transcript (e.g. "Forevergreen", project names) and to mark which lines were planned vs ad-libbed. The transcript stays the source of timing.
- **Stored as:** `studioVideos/{videoId}` (title, duration, status, source path) and the word list in Storage as JSON (too big for one Firestore doc on long videos).

### 2. Clip selection from the transcript

- Send the transcript to an LLM with numbered words or sentences. It returns clips by **word index** (not free-typed timestamps, which drift), plus a hook line, a suggested title/caption, a 1–10 score and why.
- Rules to give it (to be refined with the editing bot's criteria): 20–60 s length, starts on a strong first sentence, ends on a complete thought, no clip that needs context from earlier in the video, prefer climate facts / Forevergreen projects / calls to action.
- UI: the transcript on one side, candidate clips highlighted on it, approve / reject / drag the start and end to other words, or select text to make your own clip.
- **Stored as:** `studioClips/{clipId}` with `videoId`, `startWord`, `endWord`, status (`suggested` → `approved` → `rendered` → `posted`).

### 3. Formatting and cropping (9:16)

- Most source footage is 16:9, so a 9:16 window has to choose what to keep.
- v1: a **crop position track** — a horizontal position per shot, with keyframes the person can drag on a preview. Default to center.
- v2: auto-reframe with face/person detection (e.g. MediaPipe in the browser) to suggest keyframes; person still reviews.
- Also here: trim padding (a few frames before the first word and after the last), optional split-screen or blurred background fill for wide shots.

### 4. Captions from the transcript

- Built directly from the clip's word timings, so no second transcription.
- Group into short lines (2–4 words, or up to ~1.2 s), highlight the current word (the common "karaoke" short-form style).
- Editable text that keeps the timing; brand style presets (font, Forevergreen green highlight, position kept clear of the TikTok/Reels UI areas).
- Export both **burned-in** (in the video) and an **SRT/VTT file** (for platforms that take caption files).

### 5. Edits and render

- Edits that can come cheaply from the transcript: cut silences and filler words ("um", "uh", "like"), remove a stumbled sentence by deleting its words.
- Brand extras: intro hook text, logo/watermark, end card, optional music bed with ducking.
- **Render.** ffmpeg does the actual cut + crop + captions + overlays. Where it runs is the main open decision:
  - In the browser (ffmpeg.wasm / WebCodecs): nothing to host, but slow and memory-limited on long or 4K sources.
  - A small render worker (e.g. a Google Cloud Run job, since the project is already on Google Cloud through Firebase) that reads from and writes to the Studio bucket: reliable, handles any size, costs a little to run. **Recommended** once real footage sizes are known.
- Finished clip goes to `studio/clips/{clipId}/final.mp4`, then into the existing review → approve → post flow as a video post. (Check that PostOnce and each platform route in `studio.mjs` accept video; today the model only allows images.)

## Suggested build order

For the audio-only v1: upload → transcript → clip picks → audio + text export (items 1–2 below plus export).

Full order:

1. Upload + transcription + transcript viewer (useful on its own: searchable transcripts).
2. Clip suggestions + approve/adjust on the transcript.
3. Captions (editable) with an SRT export.
4. 9:16 crop with manual keyframes + render → downloadable MP4.
5. Silence/filler cuts, brand presets, auto-reframe.
6. Hand finished clips into the posting queue.

## Open questions for Jack

- Typical source: length (5 min? 1 hr?), resolution, camera setup (one speaker facing camera, interviews, screen recordings)?
- How many clips per video, and how many videos a week?
- Transcription and render providers and budget (and whether new API keys are OK as Netlify Functions variables).
- Is the script usually written before filming?

## Questions for the editing bot

Ask the bot to answer each with its exact steps, settings and examples:

1. **Transcription:** Which tool or model does it use? Does it use the script? How does it fix names and terms?
2. **Clip selection:** What makes a good clip? Target length? How many per video? How does it score or rank them? Any topics or phrases it always looks for or avoids? Can it share its prompt?
3. **Formatting:** How does it decide the crop/framing? What about two-person or wide shots? Does it add a hook title on screen, a progress bar, an end card?
4. **Captions:** Words per line, font, size, colors, highlight style, position, emoji, all caps? Does it fix the transcript wording in captions?
5. **Edits:** Does it cut silences/fillers (and at what threshold)? Jump cuts, zooms, b-roll, music, sound effects? Export settings (resolution, frame rate, bitrate)?
6. **Hand-off:** What does it output (files, captions, post copy, hashtags), and where does it send them?
