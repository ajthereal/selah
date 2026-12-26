// Share a song: the chart for the Worship app, a ChordPro file, a lead sheet to print, MIDI of the chords, and a Suno prompt.
// Everything here is built only from what AJ wrote and what Selah measured. Nothing is made up: no lines, no chords.
import { keyName, keyShort } from './analysis.js';

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const WORSHIP_NAME = { 'Pre-chorus': 'Pre-Chorus' };
const QUALITY = [ // longest suffix first
  ['maj7', [0, 4, 7, 11]], ['M7', [0, 4, 7, 11]], ['Δ', [0, 4, 7, 11]], ['m7b5', [0, 3, 6, 10]], ['ø', [0, 3, 6, 10]],
  ['dim7', [0, 3, 6, 9]], ['7sus4', [0, 5, 7, 10]], ['madd9', [0, 3, 7, 14]], ['add9', [0, 4, 7, 14]], ['add2', [0, 2, 4, 7]],
  ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]], ['sus', [0, 5, 7]], ['min7', [0, 3, 7, 10]], ['m7', [0, 3, 7, 10]], ['-7', [0, 3, 7, 10]],
  ['m9', [0, 3, 7, 10, 14]], ['m6', [0, 3, 7, 9]], ['min', [0, 3, 7]], ['dim', [0, 3, 6]], ['°', [0, 3, 6]], ['aug', [0, 4, 8]], ['+', [0, 4, 8]],
  ['9', [0, 4, 7, 10, 14]], ['7', [0, 4, 7, 10]], ['6', [0, 4, 7, 9]], ['5', [0, 7]], ['2', [0, 2, 4, 7]], ['m', [0, 3, 7]], ['-', [0, 3, 7]], ['', [0, 4, 7]],
];
const pcOf = (l, acc) => (PC[l] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0) + 12) % 12;

export function parseChord(sym){
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(String(sym || '').trim());
  if (!m) return null;
  const root = pcOf(m[1], m[2]), q = m[3];
  let iv = (QUALITY.find(([s]) => s === q) || [])[1];
  if (!iv) iv = /^m(?!aj)/.test(q) ? [0, 3, 7] : [0, 4, 7]; // unknown extension: keep the triad it starts with
  return { root, iv, bass: m[4] ? pcOf(m[4], m[5]) : root, name: m[0] };
}

// One chord = one bar. "G,A" = two chords sharing a bar. "|" is only for the eye.
export function sectionBars(sec){
  return String(sec.chords || '').split(/[\s|·]+/).filter(Boolean)
    .map(tok => tok.split(',').filter(Boolean).filter(c => parseChord(c)))
    .filter(bar => bar.length);
}
export function unknownChords(song){
  const bad = new Set();
  for (const sec of song.sections) for (const tok of String(sec.chords || '').split(/[\s|·,]+/).filter(Boolean)) if (!parseChord(tok)) bad.add(tok);
  return [...bad];
}
// Beats each chord gets in a 4/4 bar.
const SPLIT = { 1: [4], 2: [2, 2], 3: [2, 1, 1], 4: [1, 1, 1, 1] };
function beatsOf(n){ return SPLIT[Math.min(n, 4)]; }

function labels(song){
  const count = {}, total = {};
  for (const s of song.sections) total[s.kind] = (total[s.kind] || 0) + 1;
  return song.sections.map(s => { count[s.kind] = (count[s.kind] || 0) + 1; const base = WORSHIP_NAME[s.kind] || s.kind; return total[s.kind] > 1 && /Verse|Pre-chorus/.test(s.kind) ? `${base} ${count[s.kind]}` : base; });
}

/* Worship app: its typed bar format, chords and roadmap only (Worship keeps no lyrics). */
export function worshipText(song){
  const names = labels(song), out = [];
  song.sections.forEach((sec, i) => {
    const bars = sectionBars(sec); if (!bars.length) return;
    const mark = String.fromCharCode(65 + (out.length % 26));
    const body = bars.map(bar => { const b = beatsOf(bar.length), toks = []; bar.slice(0, 4).forEach((c, j) => { toks.push(c); for (let k = 1; k < b[j]; k++) toks.push('.'); }); return toks.join(' '); }).join(' | ');
    out.push(`[${mark} ${names[i]}] ${body} |`);
  });
  return out.join('\n');
}

/* ChordPro, with his own words. Chords sit on their own line above each section's lines. */
export function chordPro(song){
  const names = labels(song), L = [];
  L.push(`{title: ${song.title || 'Untitled'}}`);
  if (song.key) L.push(`{key: ${keyShort(song.key)}}`);
  if (song.bpm) L.push(`{tempo: ${song.bpm}}`);
  L.push('{time: 4/4}');
  const sc = song.scripture || {};
  if (sc.ref) L.push(`{comment: ${sc.ref}}`);
  song.sections.forEach((sec, i) => {
    L.push('');
    const env = sec.kind === 'Chorus' ? 'chorus' : sec.kind === 'Verse' ? 'verse' : sec.kind === 'Bridge' ? 'bridge' : null;
    if (env) L.push(`{start_of_${env}: ${names[i]}}`); else L.push(`{comment: ${names[i]}}`);
    const bars = sectionBars(sec);
    if (bars.length) L.push(bars.map(b => b.map(c => `[${c}]`).join(' ')).join(' | '));
    const a = sec.lines.map(l => (l.a || '').trim()).filter(Boolean), b = sec.lines.map(l => (l.b || '').trim()).filter(Boolean);
    a.forEach(x => L.push(x));
    if (b.length) { if (a.length) L.push('{comment_italic: English}'); b.forEach(x => L.push(x)); }
    if (env) L.push(`{end_of_${env}}`);
  });
  return L.join('\n') + '\n';
}

/* MIDI: piano chords plus a bass note, one bar per chord, section names as markers. */
const SHARPS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]; // pc for 0..11 sharps
function keySig(key){
  if (!key) return [0, 0];
  const majRoot = key.mode === 'maj' ? key.root : (key.root + 3) % 12;
  let sf = SHARPS.indexOf(majRoot); if (sf > 6) sf -= 12; // Db, Ab, Eb, Bb, F as flats
  return [(sf + 256) % 256, key.mode === 'maj' ? 0 : 1];
}
function vlq(n){ const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; }
const str = (s) => [...new TextEncoder().encode(s)];
export function midiFile(song){
  const PPQ = 480, bpm = song.bpm || 80, ev = []; // [tick, bytes]
  const meta = (t, type, data) => ev.push([t, [0xFF, type, ...vlq(data.length), ...data]]);
  meta(0, 0x03, str(song.title || 'Selah song'));
  const us = Math.round(60000000 / bpm); meta(0, 0x51, [us >> 16 & 255, us >> 8 & 255, us & 255]);
  meta(0, 0x58, [4, 2, 24, 8]); meta(0, 0x59, keySig(song.key));
  ev.push([0, [0xC0, 0]], [0, [0xC1, 32]]); // piano, acoustic bass
  const names = labels(song); let t = 0;
  song.sections.forEach((sec, i) => {
    const bars = sectionBars(sec); if (!bars.length) return;
    meta(t, 0x06, str(names[i]));
    for (const bar of bars) {
      const b = beatsOf(bar.length);
      bar.slice(0, 4).forEach((sym, j) => {
        const c = parseChord(sym), len = b[j] * PPQ, end = t + len - 10;
        let r = 48 + c.root; if (r < 53) r += 12; // root between F3 and E4
        for (const iv of c.iv) { const n = r + iv; ev.push([t, [0x90, n, 70]], [end, [0x80, n, 0]]); }
        const bn = 36 + c.bass; ev.push([t, [0x91, bn, 88]], [end, [0x81, bn, 0]]);
        t += len;
      });
    }
  });
  meta(t, 0x2F, []);
  ev.sort((a, b) => a[0] - b[0] || ((a[1][0] & 0xF0) === 0x80 ? -1 : 0) - ((b[1][0] & 0xF0) === 0x80 ? -1 : 0));
  const end = ev.findIndex(e => e[1][0] === 0xFF && e[1][1] === 0x2F); if (end >= 0) ev.push(ev.splice(end, 1)[0]);
  const trk = []; let last = 0;
  for (const [tick, bytes] of ev) { trk.push(...vlq(tick - last), ...bytes); last = tick; }
  const u32 = (n) => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  return new Uint8Array([...str('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255, ...str('MTrk'), ...u32(trk.length), ...trk]);
}

/* Suno: the style line comes from facts about the song (and the feel he types); the lyrics box from his own lines. */
export function sunoStyle(song){
  const has = (k) => song.sections.some(s => s.lines.some(l => (l[k] || '').trim()));
  const lang = has('a') && has('b') ? 'Indonesian and English lyrics' : has('a') ? 'Indonesian lyrics' : has('b') ? 'English lyrics' : null;
  const bpm = song.bpm, pace = !bpm ? null : bpm < 76 ? 'slow' : bpm <= 100 ? 'mid-tempo' : 'upbeat';
  return ['congregational worship', (song.feel || '').trim() || null, pace && `${pace} ${bpm} BPM`, song.key && keyName(song.key), lang]
    .filter(Boolean).join(', ');
}
export function sunoLyrics(song, which){ // which: 'a' | 'b' | 'both'
  const names = labels(song), L = [];
  song.sections.forEach((sec, i) => {
    L.push(`[${names[i]}]`);
    for (const l of sec.lines) {
      const a = (l.a || '').trim(), b = (l.b || '').trim();
      if ((which === 'a' || which === 'both') && a) L.push(a);
      if ((which === 'b' || which === 'both') && b) L.push(b);
    }
    L.push('');
  });
  return L.join('\n').trim() + '\n';
}

/* Lead sheet: a clean page to print or save as PDF. */
export function leadSheetHTML(song, esc){
  const names = labels(song), sc = song.scripture || {};
  const head = [song.key ? keyName(song.key) : null, song.bpm ? song.bpm + ' BPM' : null, '4/4'].filter(Boolean).join(' · ');
  return `<article class="lead">
    <header><h1>${esc(song.title || 'Untitled')}</h1><p>${esc(head)}${sc.ref ? ' · ' + esc(sc.ref) : ''}</p></header>
    ${song.sections.map((sec, i) => {
      const bars = sectionBars(sec);
      const lines = sec.lines.filter(l => (l.a || '').trim() || (l.b || '').trim());
      return `<section><h2>${esc(names[i])}</h2>
        ${bars.length ? `<div class="lbars">${bars.map(b => `<span>${b.map(esc).join('&nbsp;&nbsp;')}</span>`).join('')}</div>` : ''}
        ${lines.map(l => `<p class="ly">${esc((l.a || '').trim())}${(l.b || '').trim() ? `<span class="en">${esc(l.b.trim())}</span>` : ''}</p>`).join('')}
      </section>`;
    }).join('')}
    <footer>Written in Selah</footer>
  </article>`;
}

export const fileName = (song, ext) => ((song.title || 'song').replace(/[^\w\- ]+/g, '').trim().slice(0, 40) || 'song') + '.' + ext;
