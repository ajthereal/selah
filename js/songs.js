// Song room: sections as cards, words beside the melody's syllables, and the worship lens.
// Selah never writes lines or chords. It counts, measures and asks; the song stays his.
import { db } from './db.js';
import { countLine } from './syllables.js';
import { keyName, keyShort, chordName } from './analysis.js';
import { decodeAudio } from './codec.js';
import { LoopPlayer } from './player.js';
import * as share from './share.js';

const KINDS = ['Intro', 'Verse', 'Pre-chorus', 'Chorus', 'Bridge', 'Tag', 'Outro'];
const QUESTIONS = [
  "What's the one line you want a church to sing back to God?",
  'Who is singing this, and to whom: to God, about God, or to each other?',
  'What did God actually do, in this song? Can you name it in one plain sentence?',
  'Which word in the chorus carries the most weight? Does it land on a strong beat?',
  'Is there a picture in this song people could see with their eyes closed?',
  'Where does the song turn, from need to trust, or from night to morning?',
  "Could a congregation sing the chorus after hearing it twice? What makes it hard?",
  'Which line is true but too general? What would the specific version be?',
  "What's the Scripture behind this? Do the words stay close to it?",
  'Is the bridge saying something new, or repeating the chorus louder?',
  'If this song is a prayer, what is the request, and what is the thanks?',
  'Which line would you cut if the song had to be shorter?',
  'Does the verse earn the chorus? What does the chorus answer?',
  'Where would the band drop out so the room can hear itself sing?',
  'Is there a line in Indonesian that says it better than the English, or the other way round?',
  'What would someone who is hurting hear in this song?',
  'Which melody note feels like the high point? Is it on the most important word?',
  'Can the chorus stand alone in a set, without the verses?',
];
const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const noteName = (m) => m == null ? '—' : NOTE[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const CONG_LOW = 57, CONG_HIGH = 74; // A3 to D5: where most congregations sing comfortably

export function initSongs(h){
  // h: { $, esc, fmt, when, toast, go, getSeeds, audioFor, syncRun, banner, stopListeningForPlay }
  const { $, esc, fmt, when, toast, go } = h;
  let songs = [], player = null, playingSec = null, worker = null, jobs = new Map(), qIndex = Math.floor(Math.random() * QUESTIONS.length);

  async function load(){ try { songs = (await db.allSongs()).filter(s => !s.deleted).sort((a, b) => b.updatedAt - a.updatedAt); } catch (e) { h.banner('db', 'err', "Selah can't open songs on this device: " + e.message); } return songs; }
  const find = (id) => songs.find(s => s.id === id);
  async function save(song, quiet){
    song.updatedAt = Date.now(); song.dirty = true;
    try { await db.putSong(song); } catch (e) { h.banner('save', 'err', "Couldn't save the song: " + e.message); return; }
    const i = songs.findIndex(s => s.id === song.id); if (i >= 0) songs[i] = song; else songs.unshift(song);
    clearTimeout(save.t); save.t = setTimeout(() => h.syncRun(), 1500);
    if (!quiet) render();
  }

  function sectionFromSeed(seed, kind){
    const lines = (seed.words || '').split(' / ').map(t => t.trim()).filter(Boolean)
      .map(t => seed.lang === 'en-US' ? { id: uid(), a: '', b: t } : { id: uid(), a: t, b: '' });
    return { id: uid(), kind: kind || 'Verse', seedId: seed.id, layerId: seed.selLayer || null, chords: chordText(seed), lines: lines.length ? lines : [{ id: uid(), a: '', b: '' }], melody: null };
  }
  function chordText(seed){
    const names = []; for (const c of seed.chords || []) { const n = chordName(c, seed.key); if (names[names.length - 1] !== n) names.push(n); }
    const g = []; for (let i = 0; i < names.length; i += 4) g.push(names.slice(i, i + 4).join(' '));
    return g.join(' | ');
  }
  async function newSong(seeds){
    seeds = seeds || [];
    const first = seeds[0];
    const order = ['Verse', 'Chorus', 'Bridge', 'Verse', 'Chorus'];
    const song = { id: 'song-' + uid(), type: 'song', title: first ? first.title : 'New song', key: first && first.key ? { root: first.key.root, mode: first.key.mode } : null, bpm: first ? first.bpm : null,
      sections: seeds.map((s, i) => sectionFromSeed(s, order[i] || 'Verse')), scripture: { ref: '', notes: '' }, createdAt: Date.now(), updatedAt: Date.now() };
    if (!song.sections.length) song.sections.push({ id: uid(), kind: 'Verse', seedId: null, layerId: null, chords: '', lines: [{ id: uid(), a: '', b: '' }], melody: null });
    await save(song, true);
    go('#/song/' + song.id);
    return song;
  }
  async function addSeedTo(songId, seed){
    const song = find(songId); if (!song) return;
    const has = new Set(song.sections.map(x => x.kind));
    const kind = !has.has('Chorus') && song.sections.length ? 'Chorus' : !has.has('Bridge') && has.has('Chorus') ? 'Bridge' : 'Verse';
    song.sections.push(sectionFromSeed(seed, kind));
    if (!song.key && seed.key) song.key = { root: seed.key.root, mode: seed.key.mode };
    if (!song.bpm && seed.bpm) song.bpm = seed.bpm;
    await save(song, true);
    go('#/song/' + song.id);
  }

  /* ----- list ----- */
  function renderList(){
    const box = $('songsView');
    box.innerHTML = `
      <div class="dhead"><div><p class="eyebrow">Song room</p><h1 class="h1">Songs</h1></div><button class="cta" id="newSong">New song</button></div>
      ${songs.length ? songs.map(s => `<button class="seedcard songcard" data-id="${esc(s.id)}"><h3>${esc(s.title)}</h3><p class="meta">${esc([s.key ? keyName(s.key) : null, s.bpm ? s.bpm + ' BPM' : null, s.sections.length + (s.sections.length === 1 ? ' section' : ' sections'), when(s.updatedAt)].filter(Boolean).join(' · '))}</p><p class="snip">${esc(s.sections.map(x => x.kind).join(' · '))}</p></button>`).join('')
        : `<div class="empty">No songs yet.<br>Open a seed in the Garden and tap <b>Add to a song</b>, or start an empty one here.</div>`}`;
    $('newSong').onclick = () => newSong();
    box.querySelectorAll('.songcard').forEach(b => b.onclick = () => go('#/song/' + b.dataset.id));
  }

  /* ----- song page ----- */
  let current = null;
  function render(){ if (current) renderSong(current); else renderList(); }
  function show(id){
    stopPlay();
    current = id || null;
    if (id && !find(id)) { $('songsView').innerHTML = '<div class="empty">This song is not on this device (it may have been deleted).</div>'; return; }
    render();
  }
  function seedOf(id){ return h.getSeeds().find(s => s.id === id); }

  function renderSong(id){
    const song = find(id), box = $('songsView'); if (!song) return;
    if (box.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && box.dataset.id === id) { renderLens(song); return; }
    box.dataset.id = id;
    box.innerHTML = `
      <div class="row"><button class="pill small" id="toSongs">‹ Songs</button></div>
      <div class="dhead">
        <div style="flex:1;min-width:0">
          <input class="title-input" id="songTitle" value="${esc(song.title)}" aria-label="Song title" enterkeyhint="done">
          <p class="sub">${esc([song.key ? keyName(song.key) : 'Key not set', song.bpm ? song.bpm + ' BPM' : null].filter(Boolean).join(' · '))} · ${song.sections.length} ${song.sections.length === 1 ? 'section' : 'sections'}</p>
        </div>
        <button class="cta" id="shareSong">Share</button>
      </div>
      <div class="song-grid">
        <div class="song-main">
          <div class="cowriter"><p class="eyebrow" style="color:var(--teal-ink)">A question</p><p id="q">${esc(QUESTIONS[qIndex % QUESTIONS.length])}</p><button class="pill small" id="qNext">Another question</button></div>
          <div id="sections">${song.sections.map((sec, i) => sectionHTML(song, sec, i)).join('')}</div>
          <div class="row"><button class="pill" id="addSeedSec">Add a seed</button><button class="pill" id="addEmptySec">Add an empty section</button></div>
          <div class="row" style="margin-top:8px"><button class="pill danger" id="delSong">Delete song</button></div>
        </div>
        <aside class="song-side" id="lens"></aside>
      </div>`;
    $('toSongs').onclick = () => go('#/songs');
    const t = $('songTitle'); t.onchange = () => { song.title = t.value.trim() || song.title; save(song, true); }; t.onkeydown = (e) => { if (e.key === 'Enter') t.blur(); };
    $('shareSong').onclick = () => openShare(song);
    $('qNext').onclick = () => { qIndex++; $('q').textContent = QUESTIONS[qIndex % QUESTIONS.length]; };
    $('addSeedSec').onclick = () => pickSeed(song);
    $('addEmptySec').onclick = () => { song.sections.push({ id: uid(), kind: 'Verse', seedId: null, layerId: null, chords: '', lines: [{ id: uid(), a: '', b: '' }], melody: null }); save(song); };
    $('delSong').onclick = async () => {
      if (!confirm(`Delete the song "${song.title}"? Its seeds stay in the Garden.`)) return;
      song.deleted = true; await save(song, true); songs = songs.filter(s => s.id !== song.id); toast('Song deleted'); go('#/songs');
    };
    wireSections(song);
    renderLens(song);
  }

  function sectionHTML(song, sec, i){
    const seed = sec.seedId && seedOf(sec.seedId);
    const layers = seed && seed.layers || [];
    const phrases = sec.melody && sec.melody.phrases || [];
    const rows = Math.max(phrases.length, sec.lines.length, 1);
    let lines = '';
    for (let r = 0; r < rows; r++) {
      const ln = sec.lines[r] || { id: '', a: '', b: '' }, ph = phrases[r];
      const target = ph ? ph.syl.length : null;
      const ca = countLine(ln.a, 'id'), cb = countLine(ln.b, 'en');
      lines += `<div class="lrow" data-r="${r}">
        <div class="guide">${ph ? `<span class="dots">${ph.syl.map(q => q.strong ? '●' : '○').join(' ')}</span><span class="cnt">${target}</span>` : '<span class="dots muted">·</span>'}</div>
        <div class="lcell"><input class="lin" data-k="a" value="${esc(ln.a)}" placeholder="Bahasa Indonesia" lang="id"><span class="fit ${fitClass(ca, target)}">${ca || ''}</span></div>
        <div class="lcell"><input class="lin" data-k="b" value="${esc(ln.b)}" placeholder="English" lang="en"><span class="fit ${fitClass(cb, target)}">${cb || ''}</span></div>
      </div>`;
    }
    return `<section class="sec" data-id="${esc(sec.id)}">
      <div class="sec-top">
        <select class="kind" aria-label="Section">${KINDS.map(k => `<option ${k === sec.kind ? 'selected' : ''}>${k}</option>`).join('')}</select>
        ${seed ? `<button class="play sm" data-play aria-label="Play">${playingSec === sec.id ? '■' : '▶'}</button>
          <select class="src" aria-label="What to use">${['<option value="">Seed: ' + esc(seed.title) + '</option>', ...layers.map(l => `<option value="${esc(l.id)}" ${sec.layerId === l.id ? 'selected' : ''}>Try: ${esc(l.name)}</option>`)].join('')}</select>`
          : sec.seedId ? '<span class="note">Its seed was deleted.</span>' : '<span class="note">No seed linked</span>'}
        <span class="grow"></span>
        <button class="x" data-up aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="x" data-down aria-label="Move down" ${i === song.sections.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="x" data-del aria-label="Remove section">✕</button>
      </div>
      <input class="chords-in" value="${esc(sec.chords)}" placeholder="Chords, as you play them" aria-label="Chords">
      <div class="syl-bar">
        ${seed ? `<button class="pill small" data-syl>${sec.melody ? 'Listen again for syllables' : 'Find the syllables'}</button>` : ''}
        <span class="note" data-sylnote>${sec.melody ? melodyNote(sec.melody) : seed ? 'Hum or sing the melody as a try (na-na is fine), then let Selah count the syllables and strong beats.' : ''}</span>
      </div>
      <div class="lines">${lines}</div>
      <div class="row"><button class="pill small" data-addline>Add a line</button></div>
    </section>`;
  }
  function fitClass(n, target){ if (!n || target == null) return ''; return Math.abs(n - target) <= 1 ? 'ok' : 'off'; }
  function melodyNote(m){
    const n = m.phrases.length;
    return `${n} ${n === 1 ? 'line' : 'lines'} heard · ● strong beat ○ light · range ${noteName(m.low)} to ${noteName(m.high)}${m.src ? ' · from ' + m.src : ''}${m.src === 'the seed' ? '. Instruments in a seed can confuse this; a hummed try is cleaner.' : ''}`;
  }

  function wireSections(song){
    $('sections').querySelectorAll('.sec').forEach(el => {
      const sec = song.sections.find(x => x.id === el.dataset.id); if (!sec) return;
      el.querySelector('.kind').onchange = (e) => { sec.kind = e.target.value; save(song, true); renderLens(song); };
      const src = el.querySelector('.src'); if (src) src.onchange = (e) => { sec.layerId = e.target.value || null; if (playingSec === sec.id) stopPlay(); save(song, true); };
      el.querySelector('.chords-in').onchange = (e) => { sec.chords = e.target.value; save(song, true); renderLens(song); };
      el.querySelectorAll('.lin').forEach(inp => {
        inp.oninput = () => {
          const r = +inp.closest('.lrow').dataset.r;
          while (sec.lines.length <= r) sec.lines.push({ id: uid(), a: '', b: '' });
          sec.lines[r][inp.dataset.k] = inp.value;
          const ph = sec.melody && sec.melody.phrases[r], n = countLine(inp.value, inp.dataset.k === 'a' ? 'id' : 'en');
          const fit = inp.nextElementSibling; fit.textContent = n || ''; fit.className = 'fit ' + fitClass(n, ph ? ph.syl.length : null);
          clearTimeout(inp.t); inp.t = setTimeout(() => { save(song, true); renderLens(song); }, 600);
        };
      });
      el.querySelector('[data-addline]').onclick = () => { sec.lines.push({ id: uid(), a: '', b: '' }); save(song); };
      el.querySelector('[data-del]').onclick = () => { if (!confirm(`Remove this ${sec.kind.toLowerCase()} from the song? The seed stays in the Garden.`)) return; song.sections = song.sections.filter(x => x !== sec); save(song); };
      const move = (d) => { const i = song.sections.indexOf(sec), j = i + d; if (j < 0 || j >= song.sections.length) return; [song.sections[i], song.sections[j]] = [song.sections[j], song.sections[i]]; save(song); };
      el.querySelector('[data-up]').onclick = () => move(-1);
      el.querySelector('[data-down]').onclick = () => move(1);
      const pb = el.querySelector('[data-play]'); if (pb) pb.onclick = () => togglePlay(sec, pb);
      const sb = el.querySelector('[data-syl]'); if (sb) sb.onclick = () => findSyllables(song, sec, el);
    });
  }

  async function bufferFor(sec){
    const seed = seedOf(sec.seedId); if (!seed) throw new Error("This section's seed was deleted.");
    if (sec.layerId) {
      let blob = await db.getAudio(sec.layerId);
      if (!blob) blob = await h.fetchAudio(sec.layerId);
      const layer = (seed.layers || []).find(l => l.id === sec.layerId);
      return { buf: await decodeAudio(blob, layer && layer.samples), src: layer?.name || 'a try' };
    }
    return { buf: await decodeAudio(await h.audioFor(seed), seed.samples, seed.sampleRate), src: 'the seed' };
  }
  async function togglePlay(sec, btn){
    if (playingSec === sec.id) { stopPlay(); return; }
    stopPlay();
    try {
      h.stopListeningForPlay();
      const seed = seedOf(sec.seedId);
      const seedBuf = await decodeAudio(await h.audioFor(seed), seed.samples, seed.sampleRate);
      let layerBuf = null;
      if (sec.layerId) layerBuf = (await bufferFor(sec)).buf;
      player = player || new LoopPlayer(); player.setSeedVolume(layerBuf ? 0.6 : 1);
      player.set(seedBuf, layerBuf); player.onEnd = () => stopPlay();
      await player.play(false, true);
      playingSec = sec.id; btn.textContent = '■';
    } catch (e) { toast(e.message || String(e)); }
  }
  function stopPlay(){
    if (player) { player.onEnd = null; player.stop(); }
    const prev = playingSec; playingSec = null;
    if (prev) { const b = document.querySelector(`.sec[data-id="${CSS.escape(prev)}"] [data-play]`); if (b) b.textContent = '▶'; }
  }

  function getWorker(){
    if (!worker) {
      worker = new Worker('js/offline-worker.js');
      worker.onmessage = (e) => { const j = jobs.get(e.data.id); if (j) { jobs.delete(e.data.id); e.data.ok ? j.res(e.data.result) : j.rej(new Error(e.data.error)); } };
      worker.onerror = (e) => { for (const j of jobs.values()) j.rej(new Error('The melody reader stopped: ' + (e.message || 'unknown error'))); jobs.clear(); worker = null; };
    }
    return worker;
  }
  async function findSyllables(song, sec, el){
    const note = el.querySelector('[data-sylnote]'), btn = el.querySelector('[data-syl]');
    btn.disabled = true; note.textContent = 'Listening to the melody…';
    try {
      const { buf, src } = await bufferFor(sec);
      const samples = buf.getChannelData(0).slice(0);
      const id = Math.random().toString(36).slice(2);
      const result = await new Promise((res, rej) => { jobs.set(id, { res, rej }); getWorker().postMessage({ id, samples, rate: buf.sampleRate }, [samples.buffer]); });
      if (!result.phrases.length) { note.textContent = `No clear melody lines heard in ${src}. A hummed or sung try with short breaths between lines works best.`; btn.disabled = false; return; }
      sec.melody = { ...result, src };
      await save(song, true);
      const idx = song.sections.indexOf(sec);
      el.outerHTML = sectionHTML(song, sec, idx);
      wireSections(song); renderLens(song);
    } catch (e) { note.textContent = "Couldn't read the melody: " + (e.message || e); btn.disabled = false; }
  }

  function pickSeed(song){
    const seeds = h.getSeeds();
    const host = $('sheetHost');
    host.innerHTML = `<div class="sheet-bg" id="pickBg"><div class="sheet"><h2>Add a seed</h2>
      ${seeds.length ? seeds.map(s => `<button class="seedcard" data-id="${esc(s.id)}"><h3>${esc(s.title)}</h3><p class="meta">${esc([when(s.createdAt), s.key ? keyName(s.key) : null, fmt(s.duration)].filter(Boolean).join(' · '))}</p></button>`).join('') : '<p class="msg">Your Garden is empty. Keep a seed on the Spark screen first.</p>'}
      <button class="ghost" id="pickClose">Close</button></div></div>`;
    const close = () => host.innerHTML = '';
    $('pickClose').onclick = close; $('pickBg').onclick = (e) => { if (e.target.id === 'pickBg') close(); };
    host.querySelectorAll('.seedcard').forEach(b => b.onclick = async () => { close(); await addSeedTo(song.id, seeds.find(s => s.id === b.dataset.id)); render(); });
  }
  function pickSong(seed){
    const host = $('sheetHost');
    host.innerHTML = `<div class="sheet-bg" id="pickBg"><div class="sheet"><h2>Add "${esc(seed.title)}" to a song</h2>
      <button class="cta" id="pickNew">Start a new song with it</button>
      ${songs.map(s => `<button class="seedcard" data-id="${esc(s.id)}"><h3>${esc(s.title)}</h3><p class="meta">${esc(s.sections.map(x => x.kind).join(' · ') || 'Empty')}</p></button>`).join('')}
      <button class="ghost" id="pickClose">Close</button></div></div>`;
    const close = () => host.innerHTML = '';
    $('pickClose').onclick = close; $('pickBg').onclick = (e) => { if (e.target.id === 'pickBg') close(); };
    $('pickNew').onclick = () => { close(); newSong([seed]); };
    host.querySelectorAll('.seedcard').forEach(b => b.onclick = () => { close(); addSeedTo(b.dataset.id, seed); });
  }

  /* ----- share: Worship app, ChordPro, lead sheet, MIDI, Suno ----- */
  async function copyText(text, label){
    try { await navigator.clipboard.writeText(text); toast(label + ' copied'); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch {}
      ta.remove(); toast(ok ? label + ' copied' : "Couldn't copy. Press and hold the text above to copy it.");
    }
  }
  async function saveFile(data, name, type){
    const file = new File([data], name, { type });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (e) { if (e.name !== 'AbortError') toast("Couldn't share the file: " + (e.message || e)); }
  }
  function openLeadSheet(song){
    let pv = document.getElementById('printView');
    if (!pv) { pv = document.createElement('div'); pv.id = 'printView'; document.body.appendChild(pv); }
    pv.innerHTML = `<div class="pv-bar"><button class="cta" id="pvPrint">Print or save as PDF</button><button class="ghost" id="pvClose">Close</button></div>${share.leadSheetHTML(song, esc)}`;
    document.body.classList.add('printing');
    const close = () => { pv.remove(); document.body.classList.remove('printing'); };
    $('pvClose').onclick = close;
    $('pvPrint').onclick = () => { try { window.print(); } catch (e) { toast("Printing didn't open here: " + e.message + '. Take a screenshot instead.'); } };
  }
  function openShare(song){
    const host = $('sheetHost'), bad = share.unknownChords(song), wt = share.worshipText(song);
    let which = 'a';
    const keyTxt = song.key ? keyShort(song.key) : null;
    host.innerHTML = `<div class="sheet-bg" id="shBg"><div class="sheet share">
      <h2>Share "${esc(song.title)}"</h2>
      <p class="msg">Everything here is built from what you wrote and what Selah measured. Each chord counts as one bar; write G,A for two chords in one bar.</p>
      ${bad.length ? `<p class="msg err">Selah couldn't read ${bad.length === 1 ? 'this chord' : 'these chords'}, so ${bad.length === 1 ? 'it is' : 'they are'} left out: ${esc(bad.join(', '))}.</p>` : ''}
      <label>Worship app</label>
      ${wt ? `<p class="msg">Chords and song map only, because Worship keeps no lyrics. In Worship: add the song${keyTxt ? ' in ' + esc(keyTxt) : ''}${song.bpm ? ' at ' + song.bpm + ' BPM' : ''}, open Full sheet, tap the first bar and paste.</p>
        <pre class="share-pre">${esc(wt)}</pre>
        <button class="cta" id="shWorship">Copy for Worship</button>` : '<p class="msg">No chords written yet, so there is nothing to send to Worship.</p>'}
      <label>Files</label>
      <div class="row wrap">
        <button class="pill" id="shPro">ChordPro file</button>
        <button class="pill" id="shMidi" ${wt ? '' : 'disabled'}>MIDI of the chords</button>
        <button class="pill" id="shLead">Lead sheet</button>
      </div>
      <p class="msg">ChordPro has your chords and both languages, for apps like OnSong. MIDI plays each chord on piano with a bass note${song.bpm ? ' at ' + song.bpm + ' BPM' : ''}. The lead sheet prints or saves as a PDF.</p>
      <label>Suno</label>
      <input id="shFeel" value="${esc(song.feel || '')}" placeholder="Feel, in your words (for example: piano and pad, gentle, male vocal)" aria-label="Feel, in your words">
      <pre class="share-pre" id="shStyle">${esc(share.sunoStyle(song))}</pre>
      <button class="pill" id="shStyleCopy">Copy style</button>
      <div class="seg" role="group" aria-label="Lyrics language"><button data-w="a" class="on">ID</button><button data-w="b">EN</button><button data-w="both">Both</button></div>
      <pre class="share-pre" id="shLyrics">${esc(share.sunoLyrics(song, which))}</pre>
      <button class="pill" id="shLyricsCopy">Copy lyrics</button>
      <p class="msg">The style comes from the song's key and tempo and the feel you type. The lyrics box holds only your own lines, with section tags.</p>
      <button class="ghost" id="shClose">Close</button></div></div>`;
    const close = () => host.innerHTML = '';
    $('shClose').onclick = close; $('shBg').onclick = (e) => { if (e.target.id === 'shBg') close(); };
    if (wt) $('shWorship').onclick = () => copyText(wt, 'Worship chart');
    $('shPro').onclick = () => saveFile(share.chordPro(song), share.fileName(song, 'cho'), 'text/plain');
    $('shMidi').onclick = () => saveFile(share.midiFile(song), share.fileName(song, 'mid'), 'audio/midi');
    $('shLead').onclick = () => { close(); openLeadSheet(song); };
    const feel = $('shFeel');
    feel.oninput = () => { song.feel = feel.value; $('shStyle').textContent = share.sunoStyle(song); clearTimeout(feel.t); feel.t = setTimeout(() => save(song, true), 700); };
    $('shStyleCopy').onclick = () => copyText(share.sunoStyle(song), 'Suno style');
    host.querySelectorAll('.seg [data-w]').forEach(b => b.onclick = () => {
      which = b.dataset.w; host.querySelectorAll('.seg [data-w]').forEach(x => x.classList.toggle('on', x === b));
      $('shLyrics').textContent = share.sunoLyrics(song, which);
    });
    $('shLyricsCopy').onclick = () => copyText(share.sunoLyrics(song, which), 'Lyrics');
  }

  /* ----- worship lens ----- */
  function renderLens(song){
    const box = $('lens'); if (!box) return;
    const mel = song.sections.map(s => s.melody).filter(Boolean);
    let low = null, high = null, leaps = 0, biggest = 0;
    for (const m of mel) { if (m.low != null) low = low == null ? m.low : Math.min(low, m.low); if (m.high != null) high = high == null ? m.high : Math.max(high, m.high); leaps += m.leaps || 0; biggest = Math.max(biggest, m.biggest || 0); }
    // A man humming sits an octave below where the congregation will sing it; read it an octave up.
    let octave = 0; if (low != null && (low + high) / 2 < 55) octave = 12;
    const L = low != null ? low + octave : null, H = high != null ? high + octave : null;
    let rangeVerdict = 'Find the syllables on a sung try to see the melody range.', rangeOk = null, shiftTip = '';
    if (L != null) {
      const span = H - L;
      if (H > CONG_HIGH || L < CONG_LOW) {
        rangeOk = false;
        const down = H - CONG_HIGH, up = CONG_LOW - L;
        rangeVerdict = H > CONG_HIGH ? `The top note (${noteName(H)}) is high for most people.` : `The lowest note (${noteName(L)}) is low for most people.`;
        if (span <= CONG_HIGH - CONG_LOW) {
          const shift = H > CONG_HIGH ? -down : up;
          const nk = song.key ? { root: ((song.key.root + shift) % 12 + 12) % 12, mode: song.key.mode } : null;
          shiftTip = `Moving it ${Math.abs(shift)} ${Math.abs(shift) === 1 ? 'half step' : 'half steps'} ${shift < 0 ? 'down' : 'up'}${nk ? ` (to ${keyName(nk)})` : ''} would fit the whole melody in ${noteName(CONG_LOW)} to ${noteName(CONG_HIGH)}.`;
        } else shiftTip = `The melody spans ${span} half steps, wider than most congregations sing (${CONG_HIGH - CONG_LOW}).`;
      } else { rangeOk = true; rangeVerdict = `Fits where most congregations sing (${noteName(CONG_LOW)} to ${noteName(CONG_HIGH)}).`; }
    }
    const allLines = song.sections.flatMap(s => s.lines.map(l => ({ kind: s.kind, a: l.a.trim(), b: l.b.trim() }))).filter(l => l.a || l.b);
    const longLines = allLines.filter(l => countLine(l.a, 'id') > 12 || countLine(l.b, 'en') > 12).length;
    const chorus = song.sections.filter(s => s.kind === 'Chorus');
    const norm = (t) => t.toLowerCase().replace(/[^\p{L}\s]/gu, '').trim();
    const chorusRepeats = chorus.some(s => { const seen = new Set(); return s.lines.some(l => { const k = norm(l.a || l.b); if (!k) return false; if (seen.has(k)) return true; seen.add(k); return false; }); }) || chorus.length > 1;
    const chords = song.sections.flatMap(s => (s.chords || '').split(/[\s|·,]+/).filter(Boolean));
    const diat = chords.length && song.key ? chords.filter(c => isDiatonic(c, song.key)).length / chords.length : null;
    const checks = [
      { ok: rangeOk, label: 'Range', text: rangeVerdict + (shiftTip ? ' ' + shiftTip : '') + (octave ? ' (Sung low, so read an octave up, as a congregation would sing it.)' : '') },
      { ok: mel.length ? leaps <= 2 : null, label: 'Leaps', text: mel.length ? (leaps <= 2 ? 'Mostly steps and small skips, easy to follow.' : `${leaps} big jumps (more than a fifth; the biggest is ${biggest} half steps). People may lose the tune there.`) : 'Needs the melody first.' },
      { ok: diat == null ? null : diat >= 0.8, label: 'Chords', text: diat == null ? (song.key ? 'No chords written yet.' : 'Set the key by keeping a seed with chords.') : diat >= 0.8 ? 'Chords stay inside the key, so a team can pick it up fast.' : `${Math.round((1 - diat) * 100)}% of the chords sit outside ${keyName(song.key)}. Fine on purpose; harder for a volunteer band.` },
      { ok: chorus.length ? chorusRepeats : null, label: 'Repetition', text: !chorus.length ? 'No chorus marked yet.' : chorusRepeats ? 'The chorus repeats, so people can join in by the second time.' : 'Nothing repeats in the chorus yet. A line sung twice helps a room join in.' },
      { ok: allLines.length ? longLines === 0 : null, label: 'Line length', text: !allLines.length ? 'No lines written yet.' : longLines === 0 ? 'Lines are short enough to sing in one breath.' : `${longLines} ${longLines === 1 ? 'line has' : 'lines have'} more than 12 syllables. Long lines are hard to sing together.` },
    ];
    const passed = checks.filter(c => c.ok === true).length, known = checks.filter(c => c.ok !== null).length;
    const sc = song.scripture || { ref: '', notes: '' };
    box.innerHTML = `
      <div class="lens">
        <p class="eyebrow">Worship lens</p>
        <div class="lens-range">
          <div><p class="note">Melody range</p><b>${L != null ? noteName(L) + ' – ' + noteName(H) : '—'}</b></div>
          <div><p class="note">Singable</p><b>${known ? passed + ' of ' + known : '—'}</b></div>
        </div>
        ${checks.map(c => `<div class="check ${c.ok === true ? 'ok' : c.ok === false ? 'warn' : ''}"><span class="mark">${c.ok === true ? '✓' : c.ok === false ? '!' : '·'}</span><div><b>${c.label}</b><p>${esc(c.text)}</p></div></div>`).join('')}
        <p class="eyebrow" style="margin-top:8px">Scripture anchor</p>
        <input class="anchor" id="scRef" value="${esc(sc.ref)}" placeholder="e.g. Lamentations 3:22-23 or Mazmur 23">
        ${sc.ref ? `<a class="pill small" href="https://www.bible.com/search/bible?q=${encodeURIComponent(sc.ref)}" target="_blank" rel="noopener">Read it</a>` : ''}
        <textarea class="words-edit small-ta" id="scNotes" placeholder="What does the passage say to you? Its themes, its pictures.">${esc(sc.notes)}</textarea>
        <p class="note">These are checks, not changes. Selah never writes your lines or chords.</p>
      </div>`;
    const ref = $('scRef'); ref.onchange = () => { song.scripture = { ...(song.scripture || {}), ref: ref.value.trim() }; save(song, true); renderLens(song); };
    const nt = $('scNotes'); nt.oninput = () => { clearTimeout(nt.t); nt.t = setTimeout(() => { song.scripture = { ...(song.scripture || {}), notes: nt.value }; save(song, true); }, 700); };
  }
  function isDiatonic(chord, key){
    const m = chord.match(/^([A-G])([#b]?)(m(?!aj))?/); if (!m) return true;
    const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    const iv = ((base - key.root) % 12 + 12) % 12, minor = !!m[3];
    const maj = { 0: false, 2: true, 4: true, 5: false, 7: false, 9: true, 11: true }; // false = major chord, true = minor chord (vii° counted as minor)
    const min = { 0: true, 2: true, 3: false, 5: true, 7: true, 8: false, 10: false };
    const table = key.mode === 'maj' ? maj : min;
    return iv in table && table[iv] === minor || (key.mode === 'min' && iv === 7 && !minor);
  }

  // Seeds in the same key that aren't in a song yet: a gentle nudge in the Garden.
  function suggestion(seeds){
    const inSong = new Set(songs.flatMap(s => s.sections.map(x => x.seedId)));
    const recent = seeds.filter(s => s.key && !inSong.has(s.id) && Date.now() - s.createdAt < 45 * 864e5);
    const by = new Map(); for (const s of recent) { const k = s.key.root + s.key.mode; if (!by.has(k)) by.set(k, []); by.get(k).push(s); }
    let best = null; for (const g of by.values()) if (g.length >= 2 && (!best || g.length > best.length)) best = g;
    return best ? best.slice(0, 3).sort((a, b) => a.createdAt - b.createdAt) : null;
  }

  return { load, show, render, pickSong, newSong, suggestion, songs: () => songs, stopPlay, refresh: async () => { await load(); render(); } };
}
