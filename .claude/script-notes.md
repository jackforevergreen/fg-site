# Script Notes (/admin/script-notes)

Admin-only tool for reviewing video scripts: paste a script, dictate a comment under any line, then
"Copy script + comments" (text for an AI rewrite) or "Save as PDF" (browser print).

- Gate: rendered inside `ContentStudio` with the `scriptNotes` prop, so it uses the Studio sign-in
  (Google, `studioAdmin` custom claim). Route is in `src/App.tsx`.
- Files: `src/pages/studio/ScriptNotes.tsx` (UI, dictation, print view) and
  `src/pages/studio/scriptLines.ts` (pure helpers: tidy, export text, .docx/.fdx/.rtf readers).
  Don't name the helper `scriptNotes.ts`: macOS treats it as the same file as `ScriptNotes.tsx`.
- Storage: browser `localStorage` key `scriptnotes.v1` only. Nothing goes to Firestore, so scripts
  don't sync between computers.
- Dictation: one Web Speech recognizer stays open while dictating; clicking another line's mic (or
  ↑/↓ while live) only changes the target line. This avoids the browser re-asking for the mic on every
  comment. Esc or clicking the live mic stops it.
- Excluded from Microsoft Clarity recording in `index.html`, alongside `/admin/shorts`.
- Tests: `node --experimental-strip-types --test tests/scriptNotes.test.mjs`.
