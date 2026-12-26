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
      const l = this.c.createBufferSource(); l.buffer = this.layerBuf; l.loop = loop;
      if (loop) { l.loopEnd = Math.min(this.layerBuf.duration, this.seedBuf.duration); }
      // A layer is as long as the seed or shorter; pad its loop to the seed length so both stay in step.
      if (loop && this.layerBuf.duration < this.seedBuf.duration) {
        const c = this.c, pad = c.createBuffer(1, Math.ceil(this.seedBuf.duration * this.layerBuf.sampleRate), this.layerBuf.sampleRate);
        pad.getChannelData(0).set(this.layerBuf.getChannelData(0)); l.buffer = pad; l.loopEnd = pad.duration;
      }
      l.connect(this.layerGain); if (loop || offset < l.buffer.duration) { l.start(t, Math.min(offset, l.buffer.duration - 0.01)); this.srcs.push(l); }
    }
    s.onended = () => { if (this.srcs && this.srcs[0] === s) { this.playing = false; this.onEnd && this.onEnd(); } };
    this.t0 = t - offset; this.loop = loop; this.playing = true;
  }
  stop(){ if (this.srcs) for (const s of this.srcs) { s.onended = null; try { s.stop(); } catch {} } this.srcs = null; this.playing = false; }
  position(){ if (!this.playing) return 0; const d = this.duration, p = Math.max(0, this.c.currentTime - this.t0); return this.loop ? p % d : Math.min(p, d); }
}
