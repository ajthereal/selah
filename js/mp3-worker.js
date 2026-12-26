// Shrinks saved audio: 16-bit PCM in, MP3 out (about a fifth of the WAV size).
// lamejs (LGPL-3.0, vendor/LAMEJS-LICENSE) does the encoding; it runs everywhere, Safari included.
importScripts('../vendor/lame.min.js');
onmessage = (e) => {
  const { id, pcm, rate, kbps } = e.data;
  try {
    const enc = new lamejs.Mp3Encoder(1, rate, kbps || 64), chunks = [], N = 1152 * 10;
    for (let i = 0; i < pcm.length; i += N) { const b = enc.encodeBuffer(pcm.subarray(i, i + N)); if (b.length) chunks.push(new Uint8Array(b)); }
    const f = enc.flush(); if (f.length) chunks.push(new Uint8Array(f));
    postMessage({ id, chunks });
  } catch (err) { postMessage({ id, error: String((err && err.message) || err) }); }
};
