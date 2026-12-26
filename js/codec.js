// Saved audio: new seeds and tries are kept as MP3 (64 kbps, about 1 MB per 2 minutes).
// Older seeds stay WAV; both play, sync and share the same way, because the format is read from the file itself.
import { getCtx, decodeBlob } from './audio-shared.js';

const MP3_HEAD = 1105 / 22050; // the MP3 encoder adds ~50 ms of silence at the start; we take it off again on decode
let worker = null, broken = false, seq = 0;
const waits = new Map();

function getWorker(){
  if (broken) return null;
  if (!worker) {
    try { worker = new Worker('js/mp3-worker.js'); }
    catch (e) { broken = true; return null; }
    worker.onmessage = (e) => {
      const w = waits.get(e.data.id); if (!w) return; waits.delete(e.data.id);
      e.data.error ? w.rej(new Error(e.data.error)) : w.res(new Blob(e.data.chunks, { type: 'audio/mpeg' }));
    };
    worker.onerror = (e) => {
      broken = true; worker = null;
      for (const w of waits.values()) w.rej(new Error('The MP3 encoder did not load' + (e && e.message ? ': ' + e.message : '')));
      waits.clear();
    };
  }
  return worker;
}

// Int16 PCM -> MP3 Blob, or null if this device can't (then the WAV just stays).
export function toMp3(pcm, rate, kbps = 64){
  const w = getWorker(); if (!w) return Promise.reject(new Error('The MP3 encoder is not available here.'));
  const id = ++seq, copy = pcm.slice();
  return new Promise((res, rej) => {
    waits.set(id, { res, rej });
    w.postMessage({ id, pcm: copy, rate, kbps }, [copy.buffer]);
    setTimeout(() => { if (waits.has(id)) { waits.delete(id); rej(new Error('The MP3 encoder took too long.')); } }, 90000);
  });
}

export async function sniff(blob){
  const h = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (h[0] === 0x52 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x46) return 'audio/wav';
  if ((h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) || (h[0] === 0xFF && (h[1] & 0xE0) === 0xE0)) return 'audio/mpeg';
  return blob.type || 'audio/wav';
}
export async function typed(blob){ const t = await sniff(blob); return blob.type === t ? blob : new Blob([blob], { type: t }); }
export const extOf = (type) => type === 'audio/mpeg' ? 'mp3' : 'wav';

// Decode, and for MP3 trim the encoder's lead-in and tail so a seed and its tries line up and loop cleanly.
// samples/rate: the length the audio had before it was encoded (seed.samples, layer.samples).
export async function decodeAudio(blob, samples, rate = 22050){
  blob = await typed(blob);
  const buf = await decodeBlob(blob);
  if (blob.type !== 'audio/mpeg' || !samples) return buf;
  const want = Math.round(samples / rate * buf.sampleRate), extra = buf.length - want;
  if (extra <= 0) return buf;
  const head = Math.min(extra, Math.round(MP3_HEAD * buf.sampleRate));
  const out = getCtx().createBuffer(1, want, buf.sampleRate);
  out.getChannelData(0).set(buf.getChannelData(0).subarray(head, head + want));
  return out;
}
