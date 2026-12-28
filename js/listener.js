// Mic -> rolling 2-minute buffer (22.05 kHz, 16-bit) + live analysis.
import { Analyzer, N, HOP } from './analysis.js';
import { TEST } from './config.js';
import { getCtx, captureNode, Downsampler, resumeCtx, OUT_RATE } from './audio-shared.js';
export { OUT_RATE };

export const KEEP_SECONDS = 120;
const ENV_RATE = 10; // envelope points per second (for the bars)

export class Listener {
  constructor(){
    this.ring = new Int16Array(OUT_RATE*KEEP_SECONDS);
    this.w = 0; this.filled = 0;
    this.env = new Float32Array(ENV_RATE*KEEP_SECONDS); this.envW = 0; this.envFilled = 0; this.envAcc = 0; this.envCnt = 0;
    this.running = false; this.ctx = null; this.analyzer = null;
    this.onError = () => {};
  }
  get seconds(){ return this.filled/OUT_RATE; }
  now(){ return performance.now()/1000; }

  async start(){
    if (this.running) return 'running';
    if (this.pending) return this.resumeFromTap();
    if (!TEST && (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)) throw new Error('nomic');
    if (!this.ctx) this.ctx = getCtx();
    const ctx = this.ctx;
    // A fresh start keeps only what is heard from now on (old audio would not line up with the clock any more).
    this.w = 0; this.filled = 0; this.env.fill(0); this.envW = 0; this.envFilled = 0; this.envAcc = 0; this.envCnt = 0;
    this.stream = TEST ? null : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false, channelCount:1 } });
    if (!this.analyzer || this.analyzer.sr !== ctx.sampleRate) {
      this.analyzer = new Analyzer(ctx.sampleRate);
      this.ana = new Float32Array(N); this.anaNew = 0;
      this.ds = new Downsampler(ctx.sampleRate);
      this.envStep = Math.round(OUT_RATE/ENV_RATE);
    }
    this.src = TEST ? testSynth(ctx) : ctx.createMediaStreamSource(this.stream);
    this.sink = ctx.createGain(); this.sink.gain.value = 0;
    this.node = await captureNode(ctx, (x) => this.feed(x));
    this.src.connect(this.node); this.node.connect(this.sink); this.sink.connect(ctx.destination);
    if (this.stream) this.stream.getAudioTracks().forEach(t => t.onended = () => { if (this.running) { this.stop(); this.onError('ended'); } });
    if (ctx.state !== 'running') await this.tryResume();
    if (ctx.state !== 'running') { this.pending = true; return 'needs-tap'; }
    this.running = true;
    return 'running';
  }
  async tryResume(){ await resumeCtx(this.ctx); }
  // Call from a tap: iOS only lets audio start inside a user gesture.
  async resumeFromTap(){
    if (this.pending && (TEST || (this.stream && this.stream.active))) {
      await this.tryResume();
      if (this.ctx.state === 'running') { this.pending = false; this.running = true; return 'running'; }
      return 'needs-tap';
    }
    this.pending = false;
    if (this.stream) this.stop();
    if (this.ctx && this.ctx.state !== 'running') await this.tryResume();
    return this.start();
  }
  get healthy(){ return this.running && this.ctx && this.ctx.state === 'running' && (TEST || (this.stream && this.stream.active)); }

  stop(){
    this.running = false; this.pending = false;
    try { this.src && this.src.disconnect(); this.node && this.node.disconnect(); this.sink && this.sink.disconnect(); } catch {}
    if (this.node && this.node.port) this.node.port.onmessage = null;
    if (this.node && this.node.onaudioprocess) this.node.onaudioprocess = null;
    if (this.src && this.src._stop) this.src._stop();
    if (this.stream) this.stream.getTracks().forEach(t => { t.onended = null; t.stop(); });
    this.stream = null; this.node = null; this.src = null;
  }

  feed(x){
    this.lastT = performance.now()/1000; // when sound last came in (to line up a keep made after the mic was cut)
    if (!this.running) return;
    // 1) downsample into the ring
    const ring = this.ring, L = ring.length;
    this.ds.run(x, (v) => {
      ring[this.w] = v * 32767; this.w = (this.w + 1) % L; if (this.filled < L) this.filled++;
      const a = v < 0 ? -v : v; if (a > this.envAcc) this.envAcc = a;
      if (++this.envCnt >= this.envStep) { this.env[this.envW] = this.envAcc; this.envW = (this.envW+1) % this.env.length; if (this.envFilled < this.env.length) this.envFilled++; this.envAcc = 0; this.envCnt = 0; }
    });
    // 2) analysis frames every HOP samples
    let off = 0;
    while (off < x.length) {
      const take = Math.min(HOP - this.anaNew, x.length - off);
      this.ana.copyWithin(0, take);
      this.ana.set(x.subarray(off, off+take), N - take);
      this.anaNew += take; off += take;
      if (this.anaNew >= HOP) { this.anaNew = 0; this.analyzer.process(this.ana, this.now()); }
    }
  }

  // last `sec` seconds of audio as Int16Array
  take(sec){
    const want = Math.min(this.filled, Math.round(sec*OUT_RATE)), L = this.ring.length, out = new Int16Array(want);
    let start = (this.w - want + L) % L;
    for (let i=0;i<want;i++){ out[i] = this.ring[start]; start = (start+1) % L; }
    return out;
  }
  // envelope as `bins` values, oldest first, over the full 2 minutes (missing = -1)
  bars(bins){
    const E = this.env, L = E.length, out = new Array(bins).fill(-1), per = L/bins;
    for (let b=0;b<bins;b++){
      let m=-1; const from=Math.floor(b*per), to=Math.floor((b+1)*per);
      for (let j=from;j<to;j++){ const age = L-1-j; if (age >= this.envFilled) continue; const idx=(this.envW-1-age+L*2)%L; m=Math.max(m,E[idx]); }
      out[b]=m;
    }
    return out;
  }
}

// Test-only source: D - Bm - G - A at 90 BPM, so checks can run without a microphone.
function testSynth(ctx){
  const out = ctx.createGain(); out.gain.value = 0;
  const prog = [[62,66,69,50],[59,62,66,47],[55,59,62,43],[57,61,64,45]];
  const oscs = prog[0].map(() => { const o = ctx.createOscillator(); o.type = 'triangle'; o.connect(out); o.start(); return o; });
  let beat = 0;
  const tick = () => {
    const t = ctx.currentTime, chord = prog[Math.floor(beat/4) % 4];
    oscs.forEach((o, i) => o.frequency.setValueAtTime(440*Math.pow(2,(chord[i]-69)/12), t));
    out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(0.25, t); out.gain.setTargetAtTime(0.03, t + 0.02, 0.2);
    beat++;
  };
  tick(); const iv = setInterval(tick, 60000/90);
  out._stop = () => { clearInterval(iv); oscs.forEach(o => { try { o.stop(); } catch {} }); };
  return out;
}
