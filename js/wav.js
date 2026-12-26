export function encodeWav(int16, sampleRate){
  const n = int16.length, buf = new ArrayBuffer(44 + n*2), v = new DataView(buf);
  const s = (o, str) => { for (let i=0;i<str.length;i++) v.setUint8(o+i, str.charCodeAt(i)); };
  s(0,'RIFF'); v.setUint32(4, 36 + n*2, true); s(8,'WAVE'); s(12,'fmt ');
  v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
  v.setUint32(24,sampleRate,true); v.setUint32(28,sampleRate*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true);
  s(36,'data'); v.setUint32(40, n*2, true);
  new Int16Array(buf, 44, n).set(int16);
  return new Blob([buf], { type: 'audio/wav' });
}
// Peaks for drawing a seed's waveform (values 0..1)
export function peaks(int16, bins){
  const out = new Array(bins).fill(0), per = Math.max(1, Math.floor(int16.length / bins));
  for (let b=0;b<bins;b++){ let m=0; for (let i=b*per;i<Math.min(int16.length,(b+1)*per);i+=4){ const a=Math.abs(int16[i]); if(a>m)m=a; } out[b]=+(m/32767).toFixed(3); }
  return out;
}
