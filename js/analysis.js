// Live music analysis from the mic: chroma -> chords, key, tempo.
// Rough by design: it guesses, the songwriter decides.

export const N = 4096;      // FFT size
export const HOP = 1024;    // new samples per analysis frame

const SHARP = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const FLAT  = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
const MAJ_KEY = ['C','Db','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const MIN_KEY = ['C','C#','D','Eb','E','F','F#','G','G#','A','Bb','B'];
// Krumhansl-Kessler key profiles
const KMAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const KMIN = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
const FLAT_KEYS = new Set(['F/maj','Bb/maj','Eb/maj','Ab/maj','Db/maj','D/min','G/min','C/min','F/min','Bb/min','Eb/min']);

export function keyName(k){ if(!k) return ''; return k.mode==='maj' ? `${MAJ_KEY[k.root]} major` : `${MIN_KEY[k.root]} minor`; }
export function keyShort(k){ if(!k) return ''; return k.mode==='maj' ? MAJ_KEY[k.root] : MIN_KEY[k.root]+'m'; }
export function chordName(c, key){
  const flat = key && FLAT_KEYS.has((key.mode==='maj'?MAJ_KEY:MIN_KEY)[key.root]+'/'+key.mode);
  return (flat?FLAT:SHARP)[c.root] + (c.q==='min'?'m':'');
}

function makeFFT(n){
  const levels = Math.log2(n)|0, rev = new Uint32Array(n), cos = new Float32Array(n/2), sin = new Float32Array(n/2);
  for(let i=0;i<n;i++){ let r=0; for(let b=0;b<levels;b++) r |= ((i>>b)&1) << (levels-1-b); rev[i]=r; }
  for(let i=0;i<n/2;i++){ cos[i]=Math.cos(2*Math.PI*i/n); sin[i]=Math.sin(2*Math.PI*i/n); }
  const re = new Float32Array(n), im = new Float32Array(n);
  return function(input, mag){ // input Float32Array(n) windowed; mag Float32Array(n/2)
    for(let i=0;i<n;i++){ re[rev[i]]=input[i]; im[rev[i]]=0; }
    for(let size=2; size<=n; size<<=1){
      const half=size>>1, step=n/size;
      for(let i=0;i<n;i+=size){
        for(let j=i,k=0;j<i+half;j++,k+=step){
          const l=j+half, tr=re[l]*cos[k]+im[l]*sin[k], ti=-re[l]*sin[k]+im[l]*cos[k];
          re[l]=re[j]-tr; im[l]=im[j]-ti; re[j]+=tr; im[j]+=ti;
        }
      }
    }
    for(let i=0;i<n/2;i++) mag[i]=Math.sqrt(re[i]*re[i]+im[i]*im[i]);
  };
}

const TEMPLATES = [];
for(let r=0;r<12;r++){
  for(const [q,iv] of [['maj',[0,4,7]],['min',[0,3,7]]]){
    const t=new Float32Array(12); for(const i of iv) t[(r+i)%12]=1; t[r]=1.2; // root a little stronger
    const nrm=Math.hypot(...t); for(let i=0;i<12;i++) t[i]/=nrm;
    TEMPLATES.push({root:r,q,t});
  }
}

function pearson(a,b){
  let ma=0,mb=0; for(let i=0;i<12;i++){ma+=a[i];mb+=b[i];} ma/=12; mb/=12;
  let num=0,da=0,db=0; for(let i=0;i<12;i++){const x=a[i]-ma,y=b[i]-mb; num+=x*y; da+=x*x; db+=y*y;}
  return da&&db ? num/Math.sqrt(da*db) : 0;
}

export class Analyzer {
  constructor(sampleRate){
    this.sr = sampleRate;
    this.fft = makeFFT(N);
    this.win = new Float32Array(N); for(let i=0;i<N;i++) this.win[i]=0.5-0.5*Math.cos(2*Math.PI*i/(N-1));
    this.buf = new Float32Array(N); this.mag = new Float32Array(N/2); this.prevLog = new Float32Array(N/2);
    this.fr = sampleRate/HOP; // frames per second
    // pitch class per FFT bin, 65 Hz .. 2100 Hz
    this.pc = new Int8Array(N/2).fill(-1);
    for(let k=1;k<N/2;k++){ const f=k*sampleRate/N; if(f>=65&&f<=2100){ const m=69+12*Math.log2(f/440); this.pc[k]=((Math.round(m)%12)+12)%12; } }
    this.fluxMax = Math.min(N/2-1, Math.round(5000*N/sampleRate));
    this.chromaS = new Float32Array(12);       // short-term (chords)
    this.chromaK = new Float32Array(12);       // long-term (key)
    this.keyDecay = Math.exp(-1/(this.fr*60));
    this.voiced = 0;                           // frames with sound
    this.flux = []; this.fluxLen = Math.round(this.fr*8);
    this.cand = null; this.candFrames = 0; this.current = null;
    this.chords = [];                          // {root,q,t} t = seconds (performance clock)
    this.key = null; this.keyConf = 0;
    this.bpm = null; this.bpmConf = 0; this.bpmHist = [];
    this.level = 0; this.frame = 0;
  }
  // window: Float32Array(N) newest samples; t: seconds now
  process(window, t){
    const n=N, buf=this.buf, mag=this.mag;
    let e=0; for(let i=n-HOP;i<n;i++) e+=window[i]*window[i];
    const rms=Math.sqrt(e/HOP); this.level = rms;
    for(let i=0;i<n;i++) buf[i]=window[i]*this.win[i];
    this.fft(buf, mag);
    // spectral flux (onsets)
    let flux=0;
    for(let k=2;k<=this.fluxMax;k++){ const l=Math.log(1+100*mag[k]); const d=l-this.prevLog[k]; if(d>0) flux+=d; this.prevLog[k]=l; }
    this.flux.push(flux); if(this.flux.length>this.fluxLen) this.flux.shift();
    this.frame++;
    const sound = rms > 0.006;
    if(sound){
      const c=new Float32Array(12);
      for(let k=1;k<n/2;k++){ const p=this.pc[k]; if(p>=0) c[p]+=mag[k]*mag[k]; }
      let s=0; for(let i=0;i<12;i++){ c[i]=Math.sqrt(c[i]); s+=c[i]; }
      if(s>0){
        for(let i=0;i<12;i++){ c[i]/=s; this.chromaS[i]+= 0.12*(c[i]-this.chromaS[i]); this.chromaK[i]=this.chromaK[i]*this.keyDecay + c[i]; }
        this.voiced++;
      }
    } else {
      for(let i=0;i<12;i++) this.chromaS[i]*=0.9;
    }
    this.detectChord(t, sound);
    if(this.frame % Math.round(this.fr/2) === 0) this.detectKey();
    if(this.frame % Math.round(this.fr) === 0) this.detectTempo();
  }
  detectChord(t, sound){
    const c=this.chromaS; const nrm=Math.hypot(...c);
    let best=null, bs=0, second=0;
    if(sound && nrm>0.05){
      for(const tp of TEMPLATES){ let d=0; for(let i=0;i<12;i++) d+=c[i]*tp.t[i]; d/=nrm; if(d>bs){ second=bs; bs=d; best=tp; } else if(d>second) second=d; }
      if(bs<0.72) best=null;
    }
    const id = best ? best.root+best.q : null;
    if(this.cand && id === this.cand.id) this.candFrames++; else { this.cand = best ? {id, root:best.root, q:best.q} : {id:null}; this.candFrames=1; }
    if(this.cand.id && this.candFrames === Math.round(this.fr*0.6)){
      if(!this.current || this.current.id!==this.cand.id){
        this.current = {...this.cand};
        this.chords.push({root:this.cand.root, q:this.cand.q, t: t - 0.9});
        if(this.chords.length>400) this.chords.shift();
      }
    }
  }
  detectKey(){
    if(this.voiced < this.fr*4) return;
    const scores=[];
    for(let r=0;r<12;r++){
      const rotMaj=[], rotMin=[]; for(let i=0;i<12;i++){ rotMaj.push(KMAJ[(i-r+12)%12]); rotMin.push(KMIN[(i-r+12)%12]); }
      scores.push({root:r,mode:'maj',s:pearson(this.chromaK,rotMaj)});
      scores.push({root:r,mode:'min',s:pearson(this.chromaK,rotMin)});
    }
    scores.sort((a,b)=>b.s-a.s);
    this.key = {root:scores[0].root, mode:scores[0].mode};
    this.keyConf = Math.max(0, Math.min(1, (scores[0].s - scores[1].s)*6 + (scores[0].s-0.5)));
  }
  detectTempo(){
    const f=this.flux; if(f.length < this.fr*5) { this.bpm=null; return; }
    const n=f.length, w=Math.round(this.fr*0.5), x=new Float32Array(n);
    for(let i=0;i<n;i++){ let s=0,c=0; for(let j=Math.max(0,i-w);j<Math.min(n,i+w);j++){s+=f[j];c++;} const v=f[i]-s/c; x[i]=v>0?v:0; }
    let e0=0; for(let i=0;i<n;i++) e0+=x[i]*x[i];
    if(e0<1e-6){ this.bpmConf=0; return; }
    const lmin=Math.floor(60*this.fr/180), lmax=Math.ceil(60*this.fr/55);
    const ac=new Float32Array(lmax+2);
    for(let L=lmin;L<=lmax+1;L++){ let s=0; for(let i=L;i<n;i++) s+=x[i]*x[i-L]; ac[L]=s/(n-L); }
    let bestL=0, bv=-1;
    for(let L=lmin;L<=lmax;L++){
      const bpm=60*this.fr/L, wgt=Math.exp(-0.5*Math.pow(Math.log2(bpm/100)/0.9,2));
      const v=(ac[L] + 0.5*(2*L<=lmax+1?ac[2*L]||0:0))*wgt;
      if(v>bv){bv=v;bestL=L;}
    }
    // parabolic refinement
    let L=bestL; const a=ac[L-1]||0,b=ac[L],c=ac[L+1]||0, den=a-2*b+c; if(den<0) L += 0.5*(a-c)/den;
    const conf = ac[bestL]/(e0/n);
    this.bpmConf = conf;
    if(conf < 0.18){ return; }
    this.bpmHist.push(60*this.fr/L); if(this.bpmHist.length>6) this.bpmHist.shift();
    const s=[...this.bpmHist].sort((p,q)=>p-q); this.bpm = Math.round(s[s.length>>1]);
  }
  chordsSince(t0){ // chords heard after t0 (seconds), incl. the one playing at t0
    const out=[]; let prev=null;
    for(const c of this.chords){ if(c.t<t0){ prev=c; continue; } out.push(c); }
    if(prev && (!out.length || out[0].t>t0+0.5)) out.unshift({...prev, t:t0});
    return out;
  }
  reset(){ this.chromaK.fill(0); this.voiced=0; this.key=null; this.bpmHist=[]; this.bpm=null; }
}
