// Reads a hummed or sung take: melody notes (YIN pitch), syllables, phrases and strong beats.
// Runs off the main thread. Rough by design; it measures, it never writes.
self.onmessage = (e) => {
  const { id, samples, rate } = e.data;
  try { self.postMessage({ id, ok: true, result: analyse(samples, rate) }); }
  catch (err) { self.postMessage({ id, ok: false, error: String(err && err.message || err) }); }
};

function analyse(x, rate){
  // 1) to ~11 kHz mono
  const f = Math.max(1, Math.round(rate / 11025)), R = rate / f, n = Math.floor(x.length / f), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < f; j++) s += x[i * f + j]; y[i] = s / f; }
  const HOP = 256, W = 512, tauMin = Math.floor(R / 1000), tauMax = Math.ceil(R / 70), dt = HOP / R;
  const frames = Math.max(0, Math.floor((n - W - tauMax) / HOP));
  const pitch = new Float32Array(frames), energy = new Float32Array(frames), es = new Float32Array(frames), d = new Float32Array(tauMax + 1);
  let maxE = 0;
  for (let k = 0; k < frames; k++) {
    const o = k * HOP; let e2 = 0;
    for (let i = 0; i < W; i++) e2 += y[o + i] * y[o + i];
    const rms = Math.sqrt(e2 / W); energy[k] = rms; if (rms > maxE) maxE = rms;
    let e3 = 0; for (let i = W / 2 - 64; i < W / 2 + 64; i++) e3 += y[o + i] * y[o + i]; es[k] = Math.sqrt(e3 / 128); // short window for syllable attacks
  }
  const gate = Math.max(0.004, maxE * 0.06);
  for (let k = 0; k < frames; k++) {
    if (energy[k] < gate) { pitch[k] = 0; continue; }
    const o = k * HOP;
    for (let tau = 1; tau <= tauMax; tau++) { let s = 0; for (let i = 0; i < W; i++) { const v = y[o + i] - y[o + i + tau]; s += v * v; } d[tau] = s; }
    // cumulative mean normalised difference
    let run = 0, best = -1; d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; d[tau] = run ? d[tau] * tau / run : 1; }
    for (let tau = tauMin; tau < tauMax; tau++) { if (d[tau] < 0.15) { while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++; best = tau; break; } }
    if (best < 0) { pitch[k] = 0; continue; }
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c, t = den ? best + 0.5 * (a - c) / den : best;
    pitch[k] = 69 + 12 * Math.log2(R / t / 440);
  }
  // 2) notes: steady runs of pitch
  const notes = [];
  let cur = null;
  const close = () => { if (cur && (cur.end - cur.start) >= 0.07) { const ps = cur.ps.slice().sort((p, q) => p - q); cur.midi = ps[ps.length >> 1]; delete cur.ps; notes.push(cur); } cur = null; };
  for (let k = 0; k < frames; k++) {
    const p = pitch[k], t = k * dt;
    if (!p) { close(); continue; }
    if (cur) {
      const m = cur.ps[cur.ps.length >> 1];
      // a jump in pitch, or a fresh attack after a dip in loudness, starts a new syllable
      if (es[k] < cur.peakS * 0.45) cur.dipped = true;
      const reattack = cur.dipped && es[k] > cur.peakS * 0.7;
      if (Math.abs(p - m) > 0.8 || reattack) close();
    }
    if (!cur) cur = { start: t, end: t + dt, ps: [], peakE: 0, peakS: 0 };
    cur.ps.push(p); cur.ps.sort((u, v) => u - v); cur.end = t + dt;
    cur.peakE = Math.max(cur.peakE, energy[k]); cur.peakS = Math.max(cur.peakS, es[k]);
  }
  close();
  // 3) phrases split by breaths (gaps of 0.35 s or more)
  const phrases = [];
  for (const nt of notes) {
    const last = phrases[phrases.length - 1];
    if (!last || nt.start - last.end >= 0.35) phrases.push({ start: nt.start, end: nt.end, syl: [nt] });
    else { last.syl.push(nt); last.end = nt.end; }
  }
  // strong syllables: longer, louder or higher than their neighbours
  for (const ph of phrases) {
    const s = ph.syl, dur = s.map(q => q.end - q.start), md = med(dur), me = med(s.map(q => q.peakE)), mm = med(s.map(q => q.midi));
    const score = s.map((q, i) => (dur[i] / md) + (q.peakE / me) + (q.midi - mm) / 4);
    const cut = med(score) * 1.08;
    ph.syl = s.map((q, i) => ({ t: +q.start.toFixed(2), dur: +dur[i].toFixed(2), midi: +q.midi.toFixed(1), strong: score[i] >= cut }));
    if (!ph.syl.some(q => q.strong) && ph.syl.length) ph.syl[score.indexOf(Math.max(...score))].strong = true;
    ph.start = +ph.start.toFixed(2); ph.end = +ph.end.toFixed(2);
  }
  // 4) range and leaps, weighted by time sung
  const w = []; for (const q of notes) { const c = Math.round((q.end - q.start) / dt); for (let i = 0; i < c; i++) w.push(q.midi); }
  w.sort((p, q) => p - q);
  const pct = (p) => w.length ? w[Math.min(w.length - 1, Math.floor(p * w.length))] : null;
  let leaps = 0, biggest = 0;
  for (const ph of phrases) for (let i = 1; i < ph.syl.length; i++) { const jmp = Math.abs(ph.syl[i].midi - ph.syl[i - 1].midi); if (jmp > 7.5) leaps++; biggest = Math.max(biggest, jmp); }
  return {
    phrases: phrases.filter(p => p.syl.length >= 2).map(p => ({ start: p.start, end: p.end, syl: p.syl })),
    low: pct(0.05) == null ? null : Math.round(pct(0.05)), high: pct(0.95) == null ? null : Math.round(pct(0.95)), mid: pct(0.5) == null ? null : Math.round(pct(0.5)),
    leaps, biggest: Math.round(biggest), voicedSec: +(w.length * dt).toFixed(1),
  };
}
function med(a){ const s = a.slice().sort((p, q) => p - q); return s.length ? (s[s.length >> 1] || 1e-9) : 1; }
