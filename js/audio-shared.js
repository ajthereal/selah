// One AudioContext for the whole app (iOS allows few, and each needs a tap to start).
export const OUT_RATE = 22050;
let ctx = null, workletPromise = null;
export function getCtx(){
  if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC(); }
  return ctx;
}
export function loadWorklet(c){
  if (!c.audioWorklet || !window.AudioWorkletNode) return Promise.resolve(false);
  if (!workletPromise) workletPromise = c.audioWorklet.addModule('js/capture-worklet.js').then(() => true).catch(e => { console.warn('worklet', e); workletPromise = null; return false; });
  return workletPromise;
}
// Mic samples (any rate) -> 16-bit at OUT_RATE, with linear interpolation.
export class Downsampler {
  constructor(inRate){ this.ratio = inRate / OUT_RATE; this.pos = 0; this.last = 0; }
  run(x, emit){
    const r = this.ratio; let pos = this.pos;
    while (pos < x.length) {
      const i = Math.floor(pos), f = pos - i, a = i === 0 ? this.last : x[i-1], b = x[i];
      let v = a + (b - a) * f; v = v < -1 ? -1 : v > 1 ? 1 : v;
      emit(v);
      pos += r;
    }
    this.pos = pos - x.length; this.last = x[x.length-1];
  }
}
// Capture node from a source: worklet if possible, ScriptProcessor otherwise. onChunk gets Float32Array.
export async function captureNode(c, onChunk){
  if (await loadWorklet(c)) {
    try { const n = new AudioWorkletNode(c, 'selah-capture'); n.port.onmessage = (e) => onChunk(e.data); return n; } catch (e) { console.warn(e); }
  }
  const n = c.createScriptProcessor(2048, 1, 1);
  n.onaudioprocess = (e) => onChunk(e.inputBuffer.getChannelData(0).slice(0));
  return n;
}
export function resumeCtx(c){ return Promise.race([c.resume().catch(() => {}), new Promise(r => setTimeout(r, 400))]); }
export async function decodeBlob(blob){
  const c = getCtx(), buf = await blob.arrayBuffer();
  return await new Promise((res, rej) => c.decodeAudioData(buf, res, (e) => rej(e || new Error('Could not read this audio'))));
}
