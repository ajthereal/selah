// Sung/spoken words via Safari's built-in speech recognition (free, no setup).
// Voice cues. "Keep that" counts when it ends what was said; the others only when said on their own,
// so lyrics like "kusimpan" or "rise again" don't trigger them.
const KEEP = /(^|\s)(keep that|simpan(?: itu| dong)?)[.!?]?$/i;
const ALONE = {
  'new idea': 'new', 'ide baru': 'new', 'idea baru': 'new',
  'loop that': 'loop', 'loop it': 'loop', 'ulangi': 'loop', 'ulang itu': 'loop', 'loop': 'loop',
  'again': 'again', 'lagi': 'again', 'sekali lagi': 'again', 'play that again': 'again',
};
function cueOf(text){
  const t = text.toLowerCase().replace(/[.,!?]/g, '').trim();
  if (ALONE[t]) return { kind: ALONE[t], rest: '' };
  if (KEEP.test(text)) return { kind: 'keep', rest: text.replace(KEEP, '').trim() };
  return null;
}

export class Words {
  constructor({ onUpdate, onError, onCue }){
    this.onUpdate = onUpdate; this.onError = onError; this.onCue = onCue;
    this.SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.finals = []; this.interim = ''; this.want = false; this.rec = null; this.lang = 'id-ID';
    this.fails = 0; this.quiet = 0; this.startedAt = 0;
  }
  get supported(){ return !!this.SR; }
  start(lang){
    if (lang) this.lang = lang;
    if (!this.SR) { this.onError('Words are off: this browser has no speech recognition. Chords, key and tempo still work.'); return; }
    this.want = true; this.fails = 0; this.quiet = 0; this.startedAt = performance.now(); this._open();
  }
  _open(){
    if (this.rec) { try { this.rec.onend = null; this.rec.abort(); } catch {} }
    const r = new this.SR();
    r.continuous = true; r.interimResults = true; r.lang = this.lang; r.maxAlternatives = 1;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i], text = (res[0] && res[0].transcript || '').trim();
        if (!text) continue;
        if (res.isFinal) {
          let clean = text;
          const cue = cueOf(text);
          if (cue) { clean = cue.rest; this.onCue && this.onCue(cue.kind); }
          if (clean) this.finals.push({ text: clean, t: performance.now()/1000, lang: this.lang });
          if (this.finals.length > 300) this.finals.shift();
        } else interim += (interim ? ' ' : '') + text;
      }
      this.interim = interim; this.fails = 0; this.quiet = 0;
      this.onUpdate();
    };
    r.onerror = (e) => {
      const err = e.error;
      if (err === 'no-speech' || err === 'aborted') return;
      this.fails++;
      const msg = {
        'not-allowed': 'Words are off: speech recognition permission was blocked. Allow it in Settings, then reopen Selah.',
        'service-not-allowed': 'Words are off: Dictation is turned off on this device (Settings > General > Keyboard > Enable Dictation).',
        'audio-capture': 'Words are off: iOS would not share the microphone with speech recognition. Chords, key and tempo still work.',
        'network': 'Words need an internet connection. They will come back when you are online.',
        'language-not-supported': 'Words are off: this language is not available for speech recognition here.',
      }[err] || `Words stopped (${err}).`;
      if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'language-not-supported') this.want = false;
      this.onError(msg);
    };
    r.onend = () => {
      if (!this.want) return;
      if (this.fails > 5) { this.want = false; this.onError('Words stopped: speech recognition kept failing. Tap ID or EN to try again.'); return; }
      // Ends after silence are normal (playing without singing): reopen, a bit slower each time.
      this.quiet = Math.min(this.quiet + 1, 10);
      setTimeout(() => { if (this.want) { try { this._open(); } catch (e) { this.onError('Words stopped: ' + e.message); } } }, 300 + this.quiet * 300);
    };
    this.rec = r;
    try { r.start(); } catch (e) { this.onError('Words could not start: ' + e.message); }
  }
  stop(){ this.want = false; if (this.rec) { try { this.rec.onend = null; this.rec.stop(); } catch {} } this.rec = null; this.interim = ''; }
  since(t0){ return this.finals.filter(f => f.t >= t0).map(f => f.text).join(' / '); }
  clearInterim(){ this.interim = ''; }
}
