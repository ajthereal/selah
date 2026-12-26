// Loops a seed with an optional layer on top (Sit with it).
import { getCtx, resumeCtx } from './audio-shared.js';

export class LoopPlayer {
  constructor(){ this.c = getCtx(); this.seedGain = this.c.createGain(); this.layerGain = this.c.createGain(); this.seedGain.connect(this.c.destination); this.layerGain.connect(this.c.destination); this.playing = false; }
  set(seedBuf, layerBuf){ this.seedBuf = seedBuf; this.layerBuf = layerBuf || null; }
  setSeedVolume(v){ this.seedGain.gain.value = v; }
  get duration(){ return this.seedBuf ? this.seedBuf.duration : 0; }
  async play(loop = true, withLayer = true, offset = 0){
    this.stop();
    await resumeCtx(this.c);
    const t = this.c.currentTime + 0.05; offset = this.seedBuf.duration ? offset % this.seedBuf.duration : 0;
    const s = this.c.createBufferSource(); s.buffer = this.seedBuf; s.loop = loop; s.connect(this.seedGain); s.start(t, offset);
    this.srcs = [s];
    if (withLayer && this.layerBuf) {
      let lb = this.layerBuf;
      // A try is as long as the seed or shorter; pad it to the seed length so both loop in step.
      if (loop && lb.duration < this.seedBuf.duration - 0.01) {
        if (!this.padded || this.padded.src !== lb) {
          const pad = this.c.createBuffer(1, Math.ceil(this.seedBuf.duration * lb.sampleRate), lb.sampleRate);
          pad.getChannelData(0).set(lb.getChannelData(0)); this.padded = { src: lb, buf: pad };
        }
        lb = this.padded.buf;
      }
      const l = this.c.createBufferSource(); l.buffer = lb; l.loop = loop;
      if (loop) { l.loopStart = 0; l.loopEnd = Math.min(lb.duration, this.seedBuf.duration); }
      l.connect(this.layerGain);
      if (loop || offset < lb.duration) { l.start(t, Math.min(offset, lb.duration - 0.01)); this.srcs.push(l); }
    }
    s.onended = () => { if (this.srcs && this.srcs[0] === s) { this.playing = false; this.onEnd && this.onEnd(); } };
    this.t0 = t - offset; this.loop = loop; this.playing = true;
  }
  stop(){ if (this.srcs) for (const s of this.srcs) { s.onended = null; try { s.stop(); } catch {} } this.srcs = null; this.playing = false; }
  position(){ if (!this.playing) return 0; const d = this.duration, p = Math.max(0, this.c.currentTime - this.t0); return this.loop ? p % d : Math.min(p, d); }
}
