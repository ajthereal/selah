# Selah

AJ's songwriting companion for iPhone and iPad. A web app on the Home Screen. Not a DAW: a notebook that listens, remembers, and helps finish worship songs. It never writes lines or chords.

## Rooms
- **Spark** (`#/`): listens while open and always holds the last 2 minutes. Live key, tempo, chord strip and sung words (Safari speech recognition, ID/EN). **Keep that** saves it as a seed. **New idea** starts a fresh take. Voice cues: "keep that"/"simpan" (end of a phrase), "new idea"/"ide baru", "loop that"/"ulangi", "again"/"lagi" (said on their own).
- **Music stand** (`#/stand`): a chord chart that writes itself as you play, big enough to read from the piano. Screen stays on.
- **Garden** (`#/garden`): seed cards with key, tempo, chords heard, words heard (editable), audio, share. Nudges when seeds share a key.
- **Sit with it** (in a seed): loop the seed quietly, record tries on top, flip between them at the same spot.
- **Song room** (`#/songs`): sections as cards (seed or try, chords, lines in Indonesian and English), syllables and strong beats read from a sung try, fit badges per line, worship lens (congregation range with a key suggestion, leaps, chords in key, repetition, line length), Scripture anchor, co-writer questions.

## Data
- Offline first: IndexedDB (`seeds`, `audio`, `songs`). Audio is 22.05 kHz 16-bit WAV.
- Sync (optional): Supabase project hq-aj, Edge Function `selah-sync` (source in `supabase/functions/selah-sync`), private storage bucket `selah`, locked by one passphrase typed once per device. No database tables.

## Develop
Static site, no build step. GitHub Pages from `main` (root). When files change, bump `VERSION` in `sw.js` and the `?v=` tags in `index.html`.
`?test=1` swaps the mic for a test chord loop (automated checks only; its test sync space is closed).
