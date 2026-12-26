# Selah

AJ's songwriting companion for iPhone and iPad. A web app on the Home Screen. Not a DAW: a notebook that listens, remembers, and helps finish worship songs. It never writes lines or chords.

## Rooms
- **Spark** (`#/`): listens while open and always holds the last 2 minutes. Keep saves only the part with sound (0.5 s of air each side); the next Keep starts after the last one. Live key, tempo, chord strip and sung words (Safari speech recognition, ID/EN). **Keep that** saves it as a seed. **New idea** starts a fresh take. Voice cues: "keep that"/"simpan" (end of a phrase), "new idea"/"ide baru", "loop that"/"ulangi", "again"/"lagi" (said on their own).
- **Music stand** (`#/stand`): a chord chart that writes itself as you play, big enough to read from the piano. Screen stays on.
- **Garden** (`#/garden`): seed cards with key, tempo, chords heard, words heard (editable), audio, share. Nudges when seeds share a key.
- **Sit with it** (in a seed): loop the seed quietly, record tries on top, flip between them at the same spot.
- **Song room** (`#/songs`): sections as cards (seed or try, chords, lines in Indonesian and English), syllables and strong beats read from a sung try, fit badges per line, worship lens (congregation range with a key suggestion, leaps, chords in key, repetition, line length), Scripture anchor, co-writer questions.
- **Share** (on a song): chart for the Worship app (its typed bar format, chords and map only, no lyrics), ChordPro file with both languages, printable lead sheet, MIDI of the chords (piano plus bass, section markers), and a Suno style line plus lyrics box built only from the song's facts and his own lines. One chord = one bar; `G,A` shares a bar.

## Data
- Offline first: IndexedDB (`seeds`, `audio`, `songs`). Audio is 22.05 kHz mono. New seeds and tries are MP3 at 64 kbps (lamejs in a worker, `vendor/lame.min.js`, LGPL-3.0), about 1 MB per 2 minutes; the WAV is saved first and swapped for the MP3 when it's ready, and sync waits for that. Older seeds stay WAV. The format is read from the file, so storage paths keep their `.wav` names.
- Sync (optional): Supabase project hq-aj, Edge Function `selah-sync` (source in `supabase/functions/selah-sync`), private storage bucket `selah`, locked by one passphrase typed once per device. No database tables.

## Develop
Static site, no build step. GitHub Pages from `main` (root). When files change, bump `VERSION` in `sw.js` and the `?v=` tags in `index.html`.
`?test=1` swaps the mic for a test chord loop (automated checks only; its test sync space is closed).
