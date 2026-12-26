// Records one layer from the mic (used by Sit with it), 16-bit at OUT_RATE.
import { getCtx, captureNode, Downsampler, OUT_RATE } from './audio-shared.js';
import { TEST } from './config.js';

export class Recorder {
  async start(){
    const c = getCtx();
    if (TEST) { // test-only: a hummed sine instead of the mic
      const o = c.createOscillator(); o.frequency.value = 330; this.src = c.createGain(); this.src.gain.value = 0.2; o.connect(this.src); o.start(); this.osc = o;
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      this.src = c.createMediaStreamSource(this.stream);
    }
    this.ds = new Downsampler(c.sampleRate);
    this.parts = []; this.cur = new Int16Array(OUT_RATE * 5); this.n = 0; this.total = 0;
    this.node = await captureNode(c, (x) => this.ds.run(x, (v) => {
      this.cur[this.n++] = v * 32767; this.total++;
      if (this.n === this.cur.length) { this.parts.push(this.cur); this.cur = new Int16Array(OUT_RATE * 5); this.n = 0; }
    }));
    this.sink = c.createGain(); this.sink.gain.value = 0;
    this.src.connect(this.node); this.node.connect(this.sink); this.sink.connect(c.destination);
    this.t0 = c.currentTime;
  }
  get seconds(){ return this.total / OUT_RATE; }
  stop(){
    try { this.src.disconnect(); this.node.disconnect(); this.sink.disconnect(); } catch {}
    if (this.node && this.node.port) this.node.port.onmessage = null;
    if (this.node) this.node.onaudioprocess = null;
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    if (this.osc) try { this.osc.stop(); } catch {}
    const out = new Int16Array(this.total); let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    out.set(this.cur.subarray(0, this.n), o);
    return out;
  }
}
