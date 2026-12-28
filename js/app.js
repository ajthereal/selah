import { Listener, KEEP_SECONDS, OUT_RATE } from './listener.js';
import { Words } from './words.js';
import { keyName, keyShort, chordName } from './analysis.js';
import { encodeWav, peaks } from './wav.js';
import { db } from './db.js';
import { Sync } from './sync.js';
import { APP_VERSION, TEST } from './config.js';
import { LoopPlayer } from './player.js';
import { Recorder } from './recorder.js';
import { getCtx } from './audio-shared.js';
import { toMp3, typed, decodeAudio, extOf } from './codec.js';
import { initSongs } from './songs.js';
import { awake } from './awake.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (sec) => { sec = Math.max(0, Math.round(sec)); return Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0'); };
const BARS = 90;

const state = {
  seeds: [], view: 'spark', sel: null,
  lang: localStorage.getItem('selah.lang') || 'id-ID',
  paused: false, wantListen: true, banners: new Map(), lastKeep: 0, markT: null,
};

const listener = new Listener();
const words = new Words({
  onUpdate: () => renderWords(),
  onError: (m) => { $('wordsNote').textContent = m; $('wordsNote').classList.toggle('hidden', !m); },
  onCue: (kind) => handleCue(kind),
});
let packing = 0, packWarned = false;
// Keep the WAV at once (nothing is lost if the app closes), then swap in the MP3 when it's ready.
async function packAudio(id, pcm){
  packing++;
  try {
    const mp3 = await toMp3(pcm, OUT_RATE);
    if (mp3.size > 500 && await db.getAudio(id)) await db.putAudio(id, mp3);
  } catch (e) {
    console.warn(e);
    if (!packWarned) { packWarned = true; toast('Saved at full size this time: ' + (e.message || 'the smaller format did not work here') + '.'); }
  } finally { packing--; }
}
const sync = new Sync({
  hold: () => packing > 0,
  onStatus: (s) => renderSyncPill(s),
  // After our own upload only the "not synced" labels change; after a pull, new things arrived from the other device.
  onChange: (kind) => loadSeeds().then(async () => { if (state.view === 'garden') renderGarden(); if (kind === 'pull') { await songs.load(); if (state.view === 'songs') songs.render(); } }),
});
listener.onError = async () => {
  // The screen locked or Selah went to the background: iOS took the mic. Handled when the page comes back.
  if (document.visibilityState === 'hidden') { state.cutAt = state.cutAt || Date.now(); setListening(); return; }
  // iOS can stop the mic when speech recognition starts. If that just happened, keep chords and drop words.
  if (words.want && performance.now() - words.startedAt < 6000) {
    state.wordsBlocked = true; words.stop();
    $('wordsNote').textContent = 'This device stopped the microphone when speech recognition started, so Words are off. Key, tempo and chords keep running. Tap ID or EN to try Words again.';
    $('wordsNote').classList.remove('hidden');
    await startListening(false, true);
    return;
  }
  setListening(); banner('mic', 'err', 'The microphone stopped (another app may have taken it). Tap Start listening to continue.'); showStart();
};

/* ---------- banners & toast ---------- */
function banner(id, kind, text){
  if (!text) state.banners.delete(id); else state.banners.set(id, { kind, text });
  const host = $('banners'); host.innerHTML = '';
  for (const [bid, b] of state.banners) {
    const el = document.createElement('div'); el.className = 'banner ' + b.kind;
    el.innerHTML = `<span>${esc(b.text)}</span><button aria-label="Dismiss">✕</button>`;
    el.querySelector('button').onclick = () => banner(bid, null, null);
    host.appendChild(el);
  }
}
let toastT;
function toast(text){ const t = $('toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

/* ---------- listening ---------- */
function setListening(){
  const dot = $('dot'), txt = $('statusText');
  if (listener.running) { dot.className = 'dot live'; txt.textContent = 'Listening · keeping the last 2 minutes'; }
  else if (state.paused) { dot.className = 'dot'; txt.textContent = 'Paused · not listening'; }
  else if (state.starting) { dot.className = 'dot'; txt.textContent = 'Starting the microphone…'; }
  else { dot.className = 'dot'; txt.textContent = 'Not listening'; }
  $('pauseBtn').textContent = state.paused ? 'Resume listening' : 'Pause listening';
  setWake((listener.running || state.starting) && (state.view === 'spark' || state.view === 'stand'));
  $('keep').disabled = listener.filled < OUT_RATE; // at least 1 second heard
}
function micErrorText(e){
  const n = e && (e.name || e.message);
  if (n === 'NotAllowedError' || n === 'SecurityError') return "Selah can't hear you: microphone access is blocked. On iPhone/iPad: Settings > Safari > Microphone (or Settings > Selah if it's on your Home Screen), allow it, then reopen Selah.";
  if (n === 'NotFoundError' || n === 'nomic') return "Selah can't find a microphone on this device.";
  if (n === 'NotReadableError') return "The microphone is busy in another app (a call, a recorder). Close it, then tap Start listening.";
  return "The microphone couldn't start: " + (e && e.message || e);
}
// Back from a locked screen or another app. If iOS cut the mic, save what was heard before it stopped,
// say plainly when listening stopped, and start again.
let backBusy = false;
async function comeBack(){
  if (backBusy || document.visibilityState !== 'visible') return;
  backBusy = true;
  try {
    const live = state.view === 'spark' || state.view === 'stand';
    const went = state.cutAt || state.hiddenAt;
    if (live && state.wantListen && !state.paused && !listener.healthy) {
      let saved = false;
      if (listener.lastT && keepSeconds() >= 3) saved = !!(await keep('auto'));
      const at = new Date(went || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      listener.stop();
      await startListening(false);
      banner('mic', 'warn', `Listening stopped at ${at}, when the screen locked or Selah went to the background. ` +
        (saved ? 'What you played before that is saved in your Garden. ' : '') +
        (listener.running ? "It's listening again now." : 'Tap Start listening to go on.'));
    }
    if (live && listener.running) setWake(true);
    state.cutAt = null; state.hiddenAt = null;
    sync.run();
  } finally { backBusy = false; }
}
async function startListening(fromTap, noWords){
  state.wantListen = true; state.paused = false; state.starting = true; setListening();
  try {
    const r = fromTap ? await listener.resumeFromTap() : await listener.start();
    if (r === 'needs-tap') { state.starting = false; showStart(); setListening(); return; }
    hideStart(); banner('mic', null, null);
    if (!noWords && !state.wordsBlocked && (fromTap || !words.want)) startWords();
  } catch (e) {
    banner('mic', 'err', micErrorText(e)); showStart(true);
  }
  state.starting = false;
  setListening();
}
function stopListening(why){
  listener.stop(); words.stop(); setListening();
  if (why) toast(why);
}
function startWords(){
  $('wordsNote').classList.add('hidden');
  words.stop(); words.start(state.lang);
}
function showStart(err){ if (state.view === 'garden' || state.view === 'songs') return; $('startOverlay').classList.remove('hidden'); $('startWhy').textContent = err ? 'Fix the microphone message above, then tap to try again.' : "iPhone and iPad need one tap before the microphone can turn on. After that Selah keeps listening while it's open."; }
function hideStart(){ $('startOverlay').classList.add('hidden'); }

/* ---------- spark rendering ---------- */
function buildSpark(){
  $('bars').innerHTML = Array.from({length: BARS}, () => '<span></span>').join('');
  $('chordStrip').innerHTML = Array.from({length: 8}, () => '<span class="empty">·</span>').join('');
  renderLang();
}
function renderLang(){ $('langID').classList.toggle('on', state.lang === 'id-ID'); $('langEN').classList.toggle('on', state.lang === 'en-US'); }
function renderWords(){
  const recent = words.finals.slice(-3).map(f => f.text).join(' / ');
  const p = $('wordsLine');
  if (!recent && !words.interim) { p.textContent = words.want ? `Words you sing will show here (${state.lang === 'id-ID' ? 'Indonesian' : 'English'}).` : 'Words are off.'; return; }
  p.innerHTML = esc(recent) + (words.interim ? ` <span class="interim">${esc(words.interim)}</span>` : '');
}
function renderSpark(){
  const a = listener.analyzer;
  if (a) {
    const kn = $('keyName');
    if (a.key) { kn.textContent = keyName(a.key); kn.className = 'key'; $('keyConf').textContent = a.keyConf < 0.35 ? 'still guessing' : ''; }
    $('tempo').textContent = a.bpm && a.bpmConf >= 0.18 ? `${a.bpm} BPM` : (listener.seconds > 6 ? 'no steady beat yet' : '');
    // chord strip: last 8 changes
    const cs = chordsShown().slice(-8), spans = $('chordStrip').children;
    for (let i = 0; i < 8; i++) {
      const c = cs[cs.length - 8 + i];
      const el = spans[i];
      if (c) { el.textContent = chordName(c, a.key); el.className = (i === 7 && a.current && a.current.id === c.root + c.q) ? 'cur' : ''; }
      else { el.textContent = '·'; el.className = 'empty'; }
    }
  }
  const b = listener.bars(BARS), spans = $('bars').children;
  let max = 0.02; for (const v of b) if (v > max) max = v;
  for (let i = 0; i < BARS; i++) {
    const v = b[i], el = spans[i];
    if (v < 0) { el.style.height = '3px'; el.className = ''; }
    else { el.style.height = Math.max(4, Math.round(Math.sqrt(v / max) * 100)) + '%'; el.className = i >= BARS - 7 ? 'now' : 'heard'; }
  }
  $('keepSub').textContent = (state.markT ? 'saves the new idea, ' : 'saves the last ') + fmt(keepSeconds());
  $('keep').disabled = listener.filled < OUT_RATE;
  const chip = $('markChip');
  if (state.markT) { chip.classList.remove('hidden'); $('markText').textContent = 'New idea · ' + fmt(performance.now() / 1000 - state.markT) + ' so far'; }
  else chip.classList.add('hidden');
}
function renderStand(){
  const a = listener.analyzer;
  const kn = $('standKey');
  if (a && a.key) { kn.textContent = keyName(a.key); kn.className = 'key'; } else { kn.textContent = listener.running ? 'Listening…' : 'Not listening'; kn.className = 'key dim'; }
  $('standTempo').textContent = a && a.bpm && a.bpmConf >= 0.18 ? `${a.bpm} BPM` : '';
  const cs = chordsShown().slice(-24);
  const cells = cs.map((c, i) => {
    const cur = i === cs.length - 1 && a && a.current && a.current.id === c.root + c.q;
    return `<div class="cell${cur ? ' cur' : ''}">${esc(chordName(c, a && a.key))}</div>`;
  });
  while (cells.length < 8 || cells.length % 4) cells.push('<div class="cell ghost">·</div>');
  const html = cells.join('');
  if (html !== renderStand.last) { $('standChart').innerHTML = html; renderStand.last = html; }
  const recent = words.finals.slice(-2).map(f => f.text).join(' / ');
  $('standWords').innerHTML = esc(recent) + (words.interim ? ` <span style="color:var(--ink3)">${esc(words.interim)}</span>` : '');
  $('standKeepSub').textContent = fmt(keepSeconds());
  $('standKeep').disabled = listener.filled < OUT_RATE;
}
let lastFrame = 0;
function loop(ts){
  if (ts - lastFrame > 110) {
    lastFrame = ts;
    if (state.view === 'spark') renderSpark();
    else if (state.view === 'stand') renderStand();
    else if (state.view === 'garden' && sit && sit.player && sit.player.playing) paintSit();
    nightTick();
  }
  requestAnimationFrame(loop);
}

/* ---------- voice cues, new idea, again ---------- */
async function handleCue(kind){
  if (kind === 'keep') { if (Date.now() - state.lastKeep > 4000) keep('voice'); }
  else if (kind === 'new') newIdea(true);
  else if (kind === 'again') playBack(20);
  else if (kind === 'loop') {
    if (Date.now() - state.lastKeep < 4000) return;
    const id = await keep('voice');
    if (id) { state.autoSit = id; go('#/seed/' + id); }
  }
}
function newIdea(byVoice){
  state.markT = performance.now() / 1000;
  toast(byVoice ? 'New idea (heard you) · Keep that saves from here' : 'New idea · Keep that saves from here');
  renderSpark(); if (state.view === 'stand') renderStand();
}
function clearMark(){ state.markT = null; $('markChip').classList.add('hidden'); }
// "Now" for the keep buffer: the real now while listening, or when sound last came in if the mic was cut.
function soundNow(){ return listener.running || !listener.lastT ? performance.now() / 1000 : listener.lastT; }
function keepSeconds(){
  let secs = Math.min(KEEP_SECONDS, listener.seconds);
  const from = Math.max(state.markT || 0, state.keptT || 0);
  if (from) secs = Math.min(secs, soundNow() - from);
  return Math.max(0, secs);
}
function chordsShown(){
  const a = listener.analyzer; if (!a) return [];
  if (!state.markT) return a.chords;
  const after = a.chords.filter(c => c.t >= state.markT - 0.5);
  const before = a.chords.filter(c => c.t < state.markT - 0.5).pop();
  return before && (!after.length || after[0].t > state.markT + 0.5) ? [before, ...after] : after;
}
let againSrc = null;
async function playBack(sec){
  if (listener.filled < OUT_RATE) return;
  const pcm = listener.take(Math.min(sec, listener.seconds)), c = getCtx();
  const buf = c.createBuffer(1, pcm.length, OUT_RATE), ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  if (againSrc) try { againSrc.stop(); } catch {}
  againSrc = c.createBufferSource(); againSrc.buffer = buf; againSrc.connect(c.destination); againSrc.start();
  toast(`Playing back the last ${Math.round(pcm.length / OUT_RATE)} seconds`);
}
// Keep the screen on while Selah is listening (Wake Lock plus a silent video; see awake.js).
function setWake(on){ if (on && !awake.on) awake.start(); else if (on) awake.refresh(); else if (!on && awake.on) awake.stop(); }
awake.onChange = (how) => {
  clearTimeout(awake.t);
  if (!awake.on) { banner('awake', null, null); return; }
  // Give both ways a moment, then say so plainly if neither held.
  awake.t = setTimeout(() => {
    if (awake.on && awake.how === 'none') banner('awake', 'warn', "This device may still lock while you write, and a locked screen stops the mic. Tap the screen once, or set Auto-Lock to Never in Settings > Display & Brightness.");
    else banner('awake', null, null);
  }, 2500);
};

/* ---------- night screen: dark, dim, stays on while listening ---------- */
let lastTouch = Date.now(), nightShift = 0;
const NIGHT_AFTER = 60000;
function nightOn(){ return !$('night').classList.contains('hidden'); }
function showNight(){ if (nightOn()) return; $('night').classList.remove('hidden'); renderNight(); }
function hideNight(){ $('night').classList.add('hidden'); lastTouch = Date.now(); }
function renderNight(){
  if (!nightOn()) return;
  $('nightText').textContent = listener.running ? 'Listening' : state.paused ? 'Paused' : 'Not listening';
  $('nightSub').textContent = 'saves the last ' + fmt(keepSeconds());
  // Drift a little each minute so nothing sits on one spot of the screen all night.
  const m = Math.floor(Date.now() / 60000);
  if (m !== nightShift) { nightShift = m; $('nightIn').style.transform = `translate(${(m * 37 % 41) - 20}px, ${(m * 53 % 61) - 30}px)`; }
}
function nightTick(){
  const live = (state.view === 'spark' || state.view === 'stand') && listener.running;
  if (!live) { if (nightOn()) hideNight(); return; }
  if (!nightOn() && Date.now() - lastTouch > NIGHT_AFTER && !$('sheetHost').innerHTML && $('startOverlay').classList.contains('hidden')) showNight();
  renderNight();
}

/* ---------- keep ---------- */
function deviceName(){ return /iPad|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : 'browser'; }
function defaultTitle(text, d){
  const w = (text || '').split(/\s+|\//).filter(Boolean).slice(0, 5).join(' ');
  if (w) return w.charAt(0).toUpperCase() + w.slice(1);
  return 'Spark · ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
// Start and end sample of the part that has sound in it, or null if it's all silence.
function soundSpan(pcm, rate){
  const W = Math.round(rate * 0.05), n = Math.floor(pcm.length / W); if (n < 2) return null;
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) { let e = 0; for (let j = i * W, k = j + W; j < k; j++) e += pcm[j] * pcm[j]; rms[i] = Math.sqrt(e / W); }
  const floor = Array.from(rms).sort((x, y) => x - y)[Math.floor(n * 0.1)];
  const thr = Math.max(floor * 3, 180); // about -45 dBFS, and well above the room's own hiss
  let first = -1, last = -1;
  for (let i = 0; i < n; i++) if (rms[i] > thr) { if (first < 0) first = i; last = i; }
  if (first < 0) return null;
  const pad = Math.round(rate * 0.5);
  let a = Math.max(0, first * W - pad), b = Math.min(pcm.length, (last + 1) * W + pad);
  if (b - a < rate) { const mid = (a + b) >> 1; a = Math.max(0, mid - (rate >> 1)); b = Math.min(pcm.length, a + rate); }
  return [a, b];
}
async function keep(how){
  if (listener.filled < OUT_RATE) { toast('Nothing heard yet.'); return null; }
  if (keepSeconds() < 1) { toast(state.markT && state.markT > (state.keptT || 0) ? 'Nothing heard since "new idea" yet.' : 'Nothing new since your last keep.'); return null; }
  state.lastKeep = Date.now();
  const btn = $('keep'); btn.classList.remove('flash'); void btn.offsetWidth; btn.classList.add('flash');
  const secs = keepSeconds();
  const raw = listener.take(secs);
  const nowT = soundNow(), rawT0 = nowT - raw.length / OUT_RATE;
  // Keep only the part with sound in it, plus half a second of air on each side.
  const span = soundSpan(raw, OUT_RATE);
  if (!span) { if (how !== 'auto') toast('Only silence in the last ' + fmt(secs) + ', so nothing was kept.'); return null; }
  const pcm = raw.subarray(span[0], span[1]);
  const t0 = rawT0 + span[0] / OUT_RATE, t1 = rawT0 + span[1] / OUT_RATE;
  const a = listener.analyzer;
  const chords = a ? a.chordsSince(t0).filter(c => c.t <= t1).map(c => ({ root: c.root, q: c.q, t: +Math.max(0, c.t - t0).toFixed(1) })) : [];
  const text = words.since(t0) + (words.interim ? (words.since(t0) ? ' / ' : '') + words.interim : '');
  const d = new Date();
  const seed = {
    id: (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10)),
    title: how === 'auto' ? 'Saved when the mic stopped · ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : defaultTitle(text, d), createdAt: d.getTime(), updatedAt: d.getTime(),
    duration: +(pcm.length / OUT_RATE).toFixed(1), sampleRate: OUT_RATE, samples: pcm.length,
    key: a && a.key ? { ...a.key, conf: +a.keyConf.toFixed(2) } : null,
    bpm: a && a.bpm && a.bpmConf >= 0.18 ? a.bpm : null,
    chords, words: text, lang: state.lang, peaks: peaks(pcm, 100), device: deviceName(), how,
    dirty: true, audioDirty: true, audioLocal: true, audioRemote: false,
  };
  try {
    await db.putAudio(seed.id, encodeWav(pcm, OUT_RATE));
    await db.putSeed(seed);
  } catch (e) {
    banner('save', 'err', "Couldn't save that seed on this device: " + (e.message || e) + '. Free some space and try again.');
    return null;
  }
  words.clearInterim();
  state.keptT = nowT; // the next Keep starts from here, so the same humming isn't kept twice
  await loadSeeds();
  if (how !== 'auto') toast(`Kept ${fmt(seed.duration)}${how === 'voice' ? ' (heard you)' : ''} · in your Garden`);
  if (navigator.vibrate) navigator.vibrate(30);
  packAudio(seed.id, pcm);
  sync.run();
  return seed.id;
}

/* ---------- seeds & garden ---------- */
async function loadSeeds(){
  try {
    const all = await db.allSeeds();
    state.seeds = all.filter(s => !s.deleted).sort((a, b) => b.createdAt - a.createdAt);
  } catch (e) { banner('db', 'err', "Selah can't open its storage on this device: " + (e.message || e)); }
  $('seedCount').textContent = state.seeds.length;
}
function when(ts){
  const d = new Date(ts), now = new Date(), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = 864e5, startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return 'Today ' + t;
  if (ts >= startToday - day) return 'Yesterday ' + t;
  if (ts >= startToday - 6 * day) return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + t;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
function seedMeta(s){
  return [when(s.createdAt), s.key ? keyShort(s.key) : null, s.bpm ? s.bpm + ' BPM' : null, fmt(s.duration)].filter(Boolean).join(' · ');
}
function chordLine(s){
  if (!s.chords || !s.chords.length) return '';
  const names = []; for (const c of s.chords) { const n = chordName(c, s.key); if (names[names.length - 1] !== n) names.push(n); }
  const groups = []; for (let i = 0; i < names.length; i += 4) groups.push(names.slice(i, i + 4).join(' · '));
  return groups.join('  |  ');
}
function renderGarden(){
  const list = $('list');
  if (!state.seeds.length) {
    list.innerHTML = `<p class="eyebrow">Garden</p><div class="empty">No seeds yet.<br>Play or hum something on the Spark screen and tap <b>Keep that</b>.</div>`;
  } else {
    const sug = songs.suggestion(state.seeds);
    const sugHTML = sug ? `<div class="suggest"><p>${sug.length} seeds in ${esc(keyName(sug[0].key))} share a key: ${sug.map(x => '"' + esc(x.title) + '"').join(', ')}. Verse, chorus and bridge?</p><button class="pill small" id="sugGo">Start a song with them</button></div>` : '';
    list.innerHTML = '<p class="eyebrow">Garden</p>' + sugHTML + state.seeds.map(s => `
      <button class="seedcard ${s.id === state.sel ? 'sel' : ''}" data-id="${esc(s.id)}">
        <h3>${esc(s.title)}</h3>
        <p class="meta">${esc(seedMeta(s))}${s.dirty || s.audioDirty ? ' · not synced' : ''}</p>
        ${s.words ? `<p class="snip">${esc(s.words)}</p>` : (chordLine(s) ? `<p class="snip">${esc(chordLine(s))}</p>` : '')}
      </button>`).join('');
    list.querySelectorAll('.seedcard').forEach(b => b.onclick = () => go('#/seed/' + b.dataset.id));
    if (sug) $('sugGo').onclick = () => songs.newSong(sug);
  }
  const wide = matchMedia('(min-width:900px)').matches;
  let sel = state.seeds.find(s => s.id === state.sel);
  if (!sel && wide && state.seeds.length && state.sel === null) sel = state.seeds[0];
  $('garden').classList.toggle('has-detail', !!(sel && state.sel));
  renderDetail(sel);
}

let audioEl = null, audioUrl = null, playingId = null;
function stopAudio(){ if (audioEl) { audioEl.pause(); } }
function renderDetail(s){
  const box = $('detail');
  // Don't wipe what he is typing, or a try being recorded, when a sync refresh arrives.
  if (s && box.dataset.id === s.id && (box.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) || (sit && sit.recording))) return;
  if (!s || box.dataset.id !== s.id) { stopAudio(); playingId = null; if (sit && (!s || sit.seedId !== s.id)) closeSit(); }
  box.dataset.id = s ? s.id : '';
  if (!s) { box.innerHTML = state.seeds.length ? '<div class="empty">Pick a seed to sit with it.</div>' : ''; return; }
  const wide = matchMedia('(min-width:900px)').matches;
  box.innerHTML = `
    <div class="row">${wide ? '' : '<button class="pill small back" id="dBack">‹ Garden</button>'}</div>
    <div class="dhead">
      <div style="flex:1;min-width:0">
        <input class="title-input" id="dTitle" value="${esc(s.title)}" aria-label="Seed title" enterkeyhint="done">
        <p class="sub">Kept ${esc(when(s.createdAt))} · ${fmt(s.duration)} long${s.device && s.device !== 'browser' ? ' · on ' + esc(s.device) : ''}${s.layers && s.layers.length ? ' · ' + s.layers.length + (s.layers.length === 1 ? ' try' : ' tries') : ''}</p>
      </div>
      <button class="cta" id="dSit">${sit && sit.seedId === s.id ? 'Close' : 'Sit with it'}</button>
    </div>
    <div id="dSitBox"></div>
    <div class="panel" style="gap:10px">
      <div class="player">
        <button class="play" id="dPlay" aria-label="Play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg></button>
        <div class="scrub" id="dScrub">${(s.peaks || new Array(100).fill(.2)).map(v => `<span style="height:${Math.max(6, Math.round(v * 100))}%"></span>`).join('')}</div>
        <span class="ptime" id="dTime">0:00 / ${fmt(s.duration)}</span>
      </div>
      <p class="note" id="dAudioNote"></p>
    </div>
    <div class="grid4">
      <div class="stat"><p>Key</p><b>${s.key ? esc(keyName(s.key)) : '—'}</b></div>
      <div class="stat"><p>Tempo</p><b>${s.bpm ? s.bpm + ' BPM' : '—'}</b></div>
      <div class="stat"><p>Length</p><b>${fmt(s.duration)}</b></div>
      <div class="stat teal"><p>Sync</p><b>${s.dirty || s.audioDirty ? 'Only on this device' : 'On iPhone and iPad'}</b></div>
    </div>
    <div class="panel">
      <p class="eyebrow">Chords it heard</p>
      <p class="chordline">${esc(chordLine(s)) || '<span class="note">No clear chords heard (voice only, or too quiet).</span>'}</p>
      <p class="note">Rough guesses from the mic, in the order they came.</p>
    </div>
    <div class="panel">
      <p class="eyebrow">Words you sang ${s.lang ? '· ' + (s.lang === 'en-US' ? 'English' : 'Indonesian') : ''}</p>
      <textarea class="words-edit" id="dWords" placeholder="No words caught. Type what you sang, if you like.">${esc(s.words || '')}</textarea>
      <p class="note">Speech recognition is rough on singing, so fix anything it misheard. Saved as you type.</p>
    </div>
    <div class="row">
      <button class="pill" id="dSong">Add to a song</button>
      <button class="pill" id="dShare">Share audio</button>
      <button class="pill danger" id="dDelete">Delete seed</button>
    </div>`;
  if ($('dBack')) $('dBack').onclick = () => go('#/garden');
  const title = $('dTitle');
  title.onchange = () => update(s.id, { title: title.value.trim() || s.title });
  title.onkeydown = (e) => { if (e.key === 'Enter') title.blur(); };
  let wt; $('dWords').oninput = (e) => { clearTimeout(wt); const v = e.target.value; wt = setTimeout(() => update(s.id, { words: v }, true), 700); };
  $('dPlay').onclick = () => { if (sit) sit.player.stop(); togglePlay(s); };
  $('dSit').onclick = () => { if (sit && sit.seedId === s.id) { closeSit(); $('dSit').textContent = 'Sit with it'; } else openSit(s); };
  if (sit && sit.seedId === s.id) renderSit(); else if (state.autoSit === s.id) { state.autoSit = null; openSit(s, true); }
  setupScrub(s);
  $('dShare').onclick = () => shareAudio(s);
  $('dSong').onclick = () => { closeSit(); songs.pickSong(state.seeds.find(x => x.id === s.id) || s); };
  $('dDelete').onclick = async () => {
    if (!confirm(`Delete "${s.title}"? This removes it from iPhone and iPad.`)) return;
    stopAudio();
    const cur = await db.getSeed(s.id); if (!cur) return;
    closeSit();
    Object.assign(cur, { deleted: true, dirty: true, updatedAt: Date.now() });
    await db.putSeed(cur); await db.delAudio(s.id);
    for (const l of cur.layers || []) await db.delAudio(l.id);
    state.sel = null; await loadSeeds(); go('#/garden'); toast('Seed deleted'); sync.run();
  };
}
/* ---------- Sit with it: loop a seed, record tries on top, flip between them ---------- */
let sit = null; // { seedId, player, seedBuf, bufs: Map(layerId -> AudioBuffer), sel, recorder, recording }
async function openSit(s, autoLoop){
  stopAudio(); playingId = null;
  closeSit();
  sit = { seedId: s.id, player: new LoopPlayer(), bufs: new Map(), sel: s.selLayer || null, vol: 0.6, loading: true };
  $('dSit').textContent = 'Close';
  renderSit('Loading the seed…');
  try {
    sit.seedBuf = await decodeAudio(await audioFor(s), s.samples, s.sampleRate || OUT_RATE);
    sit.player.setSeedVolume(sit.vol);
    sit.loading = false;
    if (sit.sel) await loadLayer(sit.sel).catch(() => { sit.sel = null; });
    renderSit();
    if (autoLoop) sitPlay();
  } catch (e) { if (sit) { sit.loading = false; renderSit(e.message || String(e)); } }
}
function closeSit(){
  if (!sit) return;
  if (sit.recording) stopTry(true);
  sit.player.stop(); sit = null;
  const box = $('dSitBox'); if (box) box.innerHTML = '';
}
function curSeed(){ return sit && state.seeds.find(x => x.id === sit.seedId); }
async function loadLayer(id){
  if (sit.bufs.has(id)) return sit.bufs.get(id);
  const s = curSeed(), l = s && (s.layers || []).find(x => x.id === id);
  if (!l) throw new Error('That try is gone.');
  let blob = await db.getAudio(id);
  if (!blob) {
    if (!sync.key) throw new Error("This try is on your other device. Turn on Sync to get it.");
    blob = await sync.fetchAudio(id);
  }
  const buf = await decodeAudio(blob, l.samples, OUT_RATE);
  sit.bufs.set(id, buf); return buf;
}
function renderSit(msg){
  const box = $('dSitBox'), s = curSeed(); if (!box || !sit || !s) return;
  const layers = s.layers || [];
  box.innerHTML = `
  <div class="sit">
    <p class="eyebrow">Sit with it</p>
    <div class="sit-row">
      <button class="play" id="sPlay" aria-label="Loop" ${sit.loading ? 'disabled' : ''}>${sit.player.playing ? PAUSE_ICON : PLAY_ICON}</button>
      <button class="rec${sit.recording ? ' on' : ''}" id="sRec" ${sit.loading ? 'disabled' : ''}>${sit.recording ? '■ Stop this try' : '● Record a try'}</button>
      <label class="slider">Seed volume <input type="range" id="sVol" min="0" max="100" value="${Math.round(sit.vol * 100)}"></label>
      <span class="ptime" id="sTime"></span>
    </div>
    <p class="note" id="sNote">${esc(msg || (sit.recording ? 'Recording your try over one pass of the seed. Tap Stop any time.' : 'Loop it quietly and hum or sing on top. Use headphones so the loop is not recorded into your try. Every try is kept, so flip between them below.'))}</p>
    <div class="layers" id="sLayers">
      <label class="layer ${!sit.sel ? 'on' : ''}"><input type="radio" name="lay" value="" ${!sit.sel ? 'checked' : ''}><span class="lname" style="pointer-events:none">Seed only</span><span class="lmeta">${fmt(s.duration)}</span></label>
      ${layers.map(l => `<div class="layer ${sit.sel === l.id ? 'on' : ''}"><input type="radio" name="lay" value="${esc(l.id)}" ${sit.sel === l.id ? 'checked' : ''} aria-label="Play with ${esc(l.name)}"><input class="lname" data-id="${esc(l.id)}" value="${esc(l.name)}" aria-label="Try name"><span class="lmeta">${fmt(l.duration)} · ${esc(when(l.createdAt))}</span><button class="x" data-del="${esc(l.id)}" aria-label="Delete this try">✕</button></div>`).join('')}
    </div>
  </div>`;
  $('sPlay').onclick = () => sit.player.playing ? (sit.player.stop(), renderSit()) : sitPlay();
  $('sRec').onclick = () => sit.recording ? stopTry() : startTry();
  $('sVol').oninput = (e) => { sit.vol = e.target.value / 100; sit.player.setSeedVolume(sit.vol); };
  box.querySelectorAll('input[name=lay]').forEach(r => r.onchange = () => pickLayer(r.value || null));
  box.querySelectorAll('.lname[data-id]').forEach(inp => inp.onchange = () => renameLayer(inp.dataset.id, inp.value.trim()));
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => deleteLayer(b.dataset.del));
}
const PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';
function paintSit(){ const t = $('sTime'); if (t && sit) t.textContent = fmt(sit.player.position()) + ' / ' + fmt(sit.player.duration); }
async function sitPlay(offset){
  if (!sit || !sit.seedBuf) return;
  try {
    sit.player.set(sit.seedBuf, sit.sel ? await loadLayer(sit.sel) : null);
    await sit.player.play(true, true, offset || 0);
    renderSit();
  } catch (e) { renderSit(e.message || String(e)); }
}
async function pickLayer(id){
  const pos = sit.player.playing ? sit.player.position() : null;
  sit.sel = id;
  try { if (id) await loadLayer(id); } catch (e) { sit.sel = null; renderSit(e.message); return; }
  const s = curSeed(); if (s) update(s.id, { selLayer: id }, true);
  if (pos !== null) sitPlay(pos); else renderSit();
}
async function startTry(){
  if (listener.running) { stopListening(); state.paused = true; setListening(); }
  sit.player.stop();
  try {
    sit.recorder = new Recorder();
    await sit.recorder.start();
  } catch (e) { sit.recorder = null; renderSit(micErrorText(e)); return; }
  sit.recording = true;
  sit.player.set(sit.seedBuf, null);
  sit.player.onEnd = () => { if (sit && sit.recording) stopTry(); };
  await sit.player.play(false, false);
  renderSit();
}
async function stopTry(discard){
  if (!sit || !sit.recording) return;
  sit.recording = false; sit.player.onEnd = null; sit.player.stop();
  let pcm = sit.recorder.stop(); sit.recorder = null;
  if (discard) return;
  // Line the try up with the seed: skip the time sound takes to go out and come back in.
  const c = getCtx(), lag = Math.round(((c.outputLatency || 0) + (c.baseLatency || 0) + 0.04) * OUT_RATE);
  pcm = pcm.subarray(Math.min(lag, pcm.length));
  if (pcm.length < OUT_RATE) { renderSit('That try was under a second, so it was not kept.'); return; }
  const s = curSeed(); if (!s) return;
  const layers = (s.layers || []).slice();
  const n = layers.reduce((m, l) => Math.max(m, +(l.id.split('-l').pop()) || 0), 0) + 1;
  const layer = { id: `${s.id}-l${n}`, name: `Try ${n}`, createdAt: Date.now(), duration: +(pcm.length / OUT_RATE).toFixed(1), samples: pcm.length };
  try { await db.putAudio(layer.id, encodeWav(pcm, OUT_RATE)); }
  catch (e) { renderSit("Couldn't save that try on this device: " + e.message); return; }
  layers.push(layer);
  const buf = c.createBuffer(1, pcm.length, OUT_RATE), ch = buf.getChannelData(0); for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  sit.bufs.set(layer.id, buf); sit.sel = layer.id;
  packAudio(layer.id, pcm);
  await update(s.id, { layers, selLayer: layer.id, layerDirty: [...(s.layerDirty || []), layer.id] }, true);
  renderSit(`Kept as "${layer.name}". Tap play to hear it with the seed.`);
  const sub = document.querySelector('#detail .sub'); if (sub) sub.textContent = sub.textContent.replace(/ · \d+ tr(y|ies)$/, '') + ` · ${layers.length} ${layers.length === 1 ? 'try' : 'tries'}`;
}
function renameLayer(id, name){
  const s = curSeed(); if (!s || !name) return;
  update(s.id, { layers: (s.layers || []).map(l => l.id === id ? { ...l, name } : l) }, true);
}
async function deleteLayer(id){
  const s = curSeed(); if (!s) return;
  const l = (s.layers || []).find(x => x.id === id); if (!l) return;
  if (!confirm(`Delete "${l.name}"? The seed itself stays.`)) return;
  if (sit.sel === id) { sit.sel = null; if (sit.player.playing) sit.player.stop(); }
  sit.bufs.delete(id); await db.delAudio(id);
  await update(s.id, { layers: s.layers.filter(x => x.id !== id), selLayer: sit.sel, layerDirty: (s.layerDirty || []).filter(x => x !== id), layerGone: [...(s.layerGone || []), id] }, true);
  renderSit('Try deleted.');
}

async function update(id, patch, quiet){
  const cur = await db.getSeed(id); if (!cur) return;
  Object.assign(cur, patch, { updatedAt: Date.now(), dirty: true });
  try { await db.putSeed(cur); } catch (e) { banner('save', 'err', "Couldn't save your change: " + e.message); return; }
  const i = state.seeds.findIndex(s => s.id === id); if (i >= 0) state.seeds[i] = cur;
  if (!quiet) renderGarden(); else if ('words' in patch) { const card = document.querySelector(`.seedcard[data-id="${CSS.escape(id)}"] .snip`); if (card) card.textContent = cur.words || chordLine(cur); }
  clearTimeout(update.t); update.t = setTimeout(() => sync.run(), 1500);
}
async function audioFor(s){
  let blob = await db.getAudio(s.id);
  if (!blob) {
    if (!s.audioRemote) throw new Error("This seed's audio isn't on this device and hasn't synced from the other one yet.");
    if (!sync.key) throw new Error("This seed's audio is on your other device. Turn on Sync with the same passphrase to get it.");
    $('dAudioNote') && ($('dAudioNote').textContent = 'Downloading audio from your other device…');
    blob = await sync.fetchAudio(s.id);
  }
  return typed(blob);
}
async function togglePlay(s){
  const note = $('dAudioNote');
  if (audioEl && playingId === s.id) { if (audioEl.paused) audioEl.play(); else audioEl.pause(); return; }
  try {
    const blob = await audioFor(s);
    if (note) note.textContent = '';
    if (listener.running) { stopListening(); state.paused = true; setListening(); note && (note.textContent = 'Listening is paused while you play, so the sound comes out of the speaker. It starts again when you go back to Spark.'); }
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(blob);
    if (!audioEl) {
      audioEl = new Audio(); audioEl.preload = 'auto';
      audioEl.ontimeupdate = () => paintPlayhead();
      audioEl.onplay = audioEl.onpause = audioEl.onended = () => paintPlayIcon();
      audioEl.onerror = () => { const n = $('dAudioNote'); if (n) n.textContent = "This audio couldn't play on this device."; };
    }
    audioEl.src = audioUrl; playingId = s.id;
    await audioEl.play();
  } catch (e) { if (note) note.textContent = e.message || String(e); }
}
function paintPlayIcon(){ const b = $('dPlay'); if (!b) return; const playing = audioEl && !audioEl.paused; b.innerHTML = playing ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>'; }
function paintPlayhead(){
  const sc = $('dScrub'), t = $('dTime'); if (!sc || !audioEl) return;
  const d = audioEl.duration || 1, frac = audioEl.currentTime / d, spans = sc.children;
  for (let i = 0; i < spans.length; i++) spans[i].classList.toggle('past', i / spans.length < frac);
  t.textContent = fmt(audioEl.currentTime) + ' / ' + fmt(d);
}
function setupScrub(s){
  const sc = $('dScrub');
  const seek = (e) => {
    if (!audioEl || playingId !== s.id || !audioEl.duration) return;
    const r = sc.getBoundingClientRect(), x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    audioEl.currentTime = Math.max(0, Math.min(1, x / r.width)) * audioEl.duration; paintPlayhead();
  };
  sc.onpointerdown = (e) => { seek(e); sc.setPointerCapture(e.pointerId); sc.onpointermove = seek; };
  sc.onpointerup = sc.onpointercancel = () => { sc.onpointermove = null; };
}
async function shareAudio(s){
  try {
    const blob = await audioFor(s);
    const name = (s.title || 'seed').replace(/[^\w\- ]+/g, '').trim().slice(0, 40) || 'seed';
    const file = new File([blob], name + '.' + extOf(blob.type), { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: s.title }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  } catch (e) { if (e.name !== 'AbortError') toast(e.message || 'Sharing did not work.'); }
}

/* ---------- sync UI ---------- */
function renderSyncPill(s){
  const b = $('btnSync');
  b.textContent = s.text; b.className = 'pill' + (s.kind === 'ok' ? ' ok' : s.kind === 'err' ? ' err' : s.kind === 'offline' ? ' warn' : '');
  if (s.kind === 'err') banner('sync', 'err', s.detail); else banner('sync', null, null);
  if (state.view === 'garden') { /* refresh sync labels */ }
}
function openSettings(){
  const host = $('sheetHost');
  const s = sync.state;
  host.innerHTML = `
  <div class="sheet-bg" id="sheetBg"><div class="sheet" role="dialog" aria-label="Sync">
    <h2>Sync your Garden</h2>
    <p class="msg">One private passphrase links your iPhone and iPad. Type the same one on each device, once. The first device to use it creates your Garden; after that only that passphrase opens it.</p>
    <label for="pass">Passphrase</label>
    <input id="pass" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="At least 6 characters" value="${sync.key ? '••••••••' : (TEST ? 'test-garden-123' : '')}">
    <p class="msg ${s.kind === 'err' ? 'err' : s.kind === 'ok' ? 'ok' : ''}" id="syncMsg">${esc(s.detail || s.text)}</p>
    <div class="row">
      <button class="cta" id="passSave">${sync.key ? 'Change passphrase' : 'Turn on sync'}</button>
      ${sync.key ? '<button class="ghost" id="syncNow">Sync now</button><button class="ghost" id="syncOff">Turn off here</button>' : ''}
      <button class="ghost" id="sheetClose">Close</button>
    </div>
    <p class="msg" id="storeMsg"></p>
    <p class="msg" style="color:var(--ink3)">Selah ${APP_VERSION}. Seeds are saved on this device first, so nothing is lost offline.</p>
  </div></div>`;
  const close = () => { host.innerHTML = ''; };
  $('sheetClose').onclick = close;
  $('sheetBg').onclick = (e) => { if (e.target.id === 'sheetBg') close(); };
  const pass = $('pass'); pass.onfocus = () => { if (pass.value === '••••••••') pass.value = ''; };
  $('passSave').onclick = async () => {
    const v = pass.value.trim(), msg = $('syncMsg');
    if (v.length < 6 || v === '••••••••') { msg.className = 'msg err'; msg.textContent = 'Type a passphrase with at least 6 characters.'; return; }
    if (!navigator.onLine) { msg.className = 'msg err'; msg.textContent = "You're offline. Sync can be turned on when you're connected."; return; }
    msg.className = 'msg'; msg.textContent = 'Checking…';
    try {
      const r = await sync.connect(v);
      msg.className = 'msg ok';
      msg.textContent = r.created ? 'Your Garden is created and locked with this passphrase. Type the same one on your other device.' : 'Connected to your Garden.';
      $('passSave').textContent = 'Change passphrase';
      await markAllDirtyIfFirst(r.created);
      sync.run();
    } catch (e) { msg.className = 'msg err'; msg.textContent = e.code === 'net' ? "Couldn't reach the sync server. Check your connection and try again." : e.message; }
  };
  if ($('syncNow')) $('syncNow').onclick = () => { sync.run(); close(); };
  if ($('syncOff')) $('syncOff').onclick = () => { sync.forget(); close(); };
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => { $('storeMsg') && ($('storeMsg').textContent = `${state.seeds.length} seeds · about ${(e.usage / 1048576).toFixed(0)} MB used on this device.`); }).catch(() => {});
}
// Seeds made before sync was turned on still need to go up.
async function markAllDirtyIfFirst(){
  for (const s of await db.allSeeds()) {
    if (!s.audioRemote && s.audioLocal) { s.audioDirty = true; s.dirty = true; await db.putSeed(s); }
    else if (!s.audioRemote && !s.dirty) { s.dirty = true; await db.putSeed(s); }
  }
}

/* ---------- routing ---------- */
function go(hash){ if (location.hash === hash) route(); else location.hash = hash; }
function route(){
  const h = location.hash || '#/';
  const m = h.match(/^#\/seed\/(.+)$/);
  const sm = h.match(/^#\/song\/(.+)$/);
  const view = h.startsWith('#/garden') || m ? 'garden' : h.startsWith('#/stand') ? 'stand' : (h.startsWith('#/songs') || sm) ? 'songs' : 'spark';
  if (state.view === 'songs' && view !== 'songs') songs.stopPlay();
  if (state.view === 'garden' && view !== 'garden') closeSit();
  if (state.view !== view || view === 'songs') window.scrollTo(0, 0);
  state.view = view;
  $('spark').classList.toggle('hidden', view !== 'spark');
  $('stand').classList.toggle('hidden', view !== 'stand');
  $('garden').classList.toggle('hidden', view !== 'garden');
  $('songsView').classList.toggle('hidden', view !== 'songs');
  $('btnSongs').classList.toggle('hidden', view === 'songs');
  $('btnSpark').classList.toggle('hidden', view === 'spark');
  $('btnGarden').classList.toggle('hidden', view === 'garden');
  $('btnStand').classList.toggle('hidden', view !== 'spark');
  setWake((view === 'spark' || view === 'stand') && listener.running);
  if (view === 'songs') { hideStart(); songs.show(sm ? decodeURIComponent(sm[1]) : null); }
  if (view === 'garden') {
    hideStart();
    state.sel = m ? decodeURIComponent(m[1]) : (matchMedia('(min-width:900px)').matches ? null : '');
    renderGarden();
  } else if (view !== 'songs') {
    stopAudio();
    if (state.wantListen && !listener.running) { state.paused = false; startListening(false); }
    if (view === 'stand') renderStand();
  }
  setListening();
}

/* ---------- wire up ---------- */
function wire(){
  $('btnGarden').onclick = () => go('#/garden');
  $('btnSpark').onclick = () => go('#/');
  $('btnSync').onclick = openSettings;
  $('keep').onclick = () => keep('tap');
  $('standKeep').onclick = () => keep('tap');
  $('btnStand').onclick = () => go('#/stand');
  $('btnSongs').onclick = () => go('#/songs');
  $('newIdeaBtn').onclick = () => newIdea(false);
  $('standClear').onclick = () => newIdea(false);
  $('markClear').onclick = () => clearMark();
  $('startBtn').onclick = () => { awake.start(); startListening(true); };
  $('startGarden').onclick = () => { hideStart(); go('#/garden'); };
  $('pauseBtn').onclick = () => {
    if (state.paused || !listener.running) startListening(true);
    else { state.paused = true; state.wantListen = false; stopListening('Listening paused'); }
  };
  for (const id of ['langID', 'langEN']) $(id).onclick = (e) => {
    state.lang = e.currentTarget.dataset.lang; localStorage.setItem('selah.lang', state.lang); renderLang();
    state.wordsBlocked = false;
    if (listener.running) startWords(); renderWords();
  };
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { if (listener.running) state.hiddenAt = Date.now(); return; }
    comeBack();
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) comeBack(); });
  // Any touch wakes the night screen and resets its timer.
  document.addEventListener('pointerdown', (e) => { lastTouch = Date.now(); if (nightOn() && !e.target.closest('#nightKeep')) { e.preventDefault(); hideNight(); } }, true);
  $('nightKeep').onclick = () => { keep('button'); renderNight(); };
  $('nightBtn').onclick = () => { if (!listener.running) { toast('Start listening first, then the night screen keeps it going.'); return; } showNight(); };
  window.addEventListener('resize', () => { if (state.view === 'garden') renderGarden(); });
  setInterval(() => { if (document.visibilityState === 'visible') sync.run(); }, 90000);
}

const songs = initSongs({
  $, esc, fmt, when, toast, go, banner,
  getSeeds: () => state.seeds,
  audioFor: (s) => audioFor(s),
  fetchAudio: (id) => { if (!sync.key) throw new Error("This try is on your other device. Turn on Sync to get it."); return sync.fetchAudio(id); },
  syncRun: () => sync.run(),
  stopListeningForPlay: () => { if (listener.running) { stopListening(); state.paused = true; setListening(); } },
});

async function init(){
  buildSpark(); wire();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (!window.indexedDB) banner('db', 'err', "This browser can't store seeds (private browsing?). Open Selah in normal Safari or from the Home Screen.");
  await loadSeeds();
  await songs.load();
  requestAnimationFrame(loop);
  route();
  sync.run();
}
init();
