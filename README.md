# Selah

AJ's songwriting catch tool (Phase 1). A web app for iPhone and iPad that always holds the last 2 minutes of what it hears.

- **Spark**: listens while open, shows a live key, tempo, chord strip and sung words (Safari speech recognition, ID/EN). Tap **Keep that** (or say "keep that" / "simpan") to save the last 2 minutes as a seed.
- **Garden**: every seed with title, date, key, tempo, chords heard, words heard (editable) and audio.
- **Offline first**: seeds live in IndexedDB on the device. Sync is optional.
- **Sync**: Supabase Edge Function `selah-sync` in the hq-aj project, private storage bucket `selah`, locked by one passphrase typed once per device. No database tables.

Static site, no build step. Served by GitHub Pages from `main` (root).

When you change any file, bump `VERSION` in `sw.js` (and the `?v=` tags in `index.html`) so phones pick up the update.

`?test=1` is for automated checks only (fake chord audio, separate test sync space).
