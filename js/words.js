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
    this.fails = 0; this.quiet = 0; this.startedAt = 0; this.heard = 0; this.alt = 0; this.gen = 0;
  }
  get supported(){ return !!this.SR; }
  start(lang){
    if (lang) this.lang = lang;
    if (!this.SR) { this.onError('Words are off: this browser has no speech recognition. Chords, key and tempo still work.'); return; }
    this.want = true; this.fails = 0; this.quiet = 0; this.heard = 0; this.alt = 0; this.startedAt = performance.now();
    this.hinted = false;
    const g = ++this.gen;
    // iOS keeps a recognizer busy for a moment after it is stopped; opening the next one too soon gives no words at all.
    const wait = this.closing ? 450 : 0;
    setTimeout(() => { if (this.want && g === this.gen) this._open(); }, wait);
    clearInterval(this.watch);
    this.watch = setInterval(() => this._check(), 4000);
  }
  // Language tags to try, in order. Some Safari versions only accept the short tag.
  _tag(){ const tags = this.lang === 'id-ID' ? ['id-ID', 'id'] : [this.lang]; return tags[Math.min(this.alt, tags.length - 1)]; }
  _check(){
    if (!this.want || this.heard || this.hinted) return;
    if (performance.now() - this.startedAt < 25000) return;
    this.hinted = true;
    const id = this.lang === 'id-ID';
    this.onError(id
      ? 'No Indonesian words have come through yet. Safari needs Indonesian Dictation on this device: Settings > General > Keyboard > Keyboards > Add New Keyboard > Indonesian, and turn on Enable Dictation. Then tap ID again. Singing close to the device helps too.'
      : 'No English words have come through yet. Check that Enable Dictation is on (Settings > General > Keyboard), then tap EN again. Singing close to the device helps.');
  }
  _open(){
    if (this.rec) { try { this.rec.onend = null; this.rec.onresult = null; this.rec.onerror = null; this.rec.abort(); } catch {} }
    const r = new this.SR();
    const tag = this._tag();
    r.continuous = true; r.interimResults = true; r.lang = tag; r.maxAlternatives = 1;
    let last = null; // the last final from this recognizer, to merge iOS's repeated finals
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i], text = (res[0] && res[0].transcript || '').trim();
        if (!text) continue;
        if (res.isFinal) {
          let clean = text;
          const cue = cueOf(text);
          if (cue) { clean = cue.rest; this.onCue && this.onCue(cue.kind); }
          if (!clean) continue;
          const lc = clean.toLowerCase(), now = performance.now() / 1000;
          // iOS often sends a final, then the same words again with more added. Keep the longest, once.
          if (last && now - last.t < 12 && lc.startsWith(last.text.toLowerCase())) { last.text = clean; last.t = now; }
          else if (last && now - last.t < 12 && last.text.toLowerCase().startsWith(lc)) { /* shorter repeat: skip */ }
          else { last = { text: clean, t: now, lang: this.lang }; this.finals.push(last); }
          if (this.finals.length > 300) this.finals.shift();
        } else interim += (interim ? ' ' : '') + text;
      }
      this.interim = interim; this.fails = 0; this.quiet = 0; this.heard++;
      if (this.hinted) { this.hinted = false; this.heardAfterHint = true; this.onError(''); }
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
      // Indonesian: try the short tag once before giving up on the language.
      if (err === 'language-not-supported' && this.alt === 0 && tag !== this._tagNext()) { this.alt++; this.fails = 0; return; }
      if (err === 'language-not-supported' && this.lang === 'id-ID') { this.want = false; this.onError('Words are off: Indonesian speech recognition is not available yet. Add it in Settings > General > Keyboard > Keyboards > Add New Keyboard > Indonesian, and turn on Enable Dictation. Then tap ID again.'); return; }
      if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'language-not-supported') this.want = false;
      this.onError(msg);
    };
    r.onend = () => {
      if (!this.want) return;
      if (this.fails > 5) { this.want = false; this.onError('Words stopped: speech recognition kept failing. Tap ID or EN to try again.'); return; }
      // Ends after silence are normal (playing without singing): reopen, a bit slower each time.
      this.quiet = Math.min(this.quiet + 1, 4);
      const g = this.gen;
      setTimeout(() => { if (this.want && g === this.gen) { try { this._open(); } catch (e) { this.onError('Words stopped: ' + e.message); } } }, 250 + this.quiet * 250);
    };
    this.rec = r;
    try { r.start(); } catch (e) { this.onError('Words could not start: ' + e.message); }
  }
  _tagNext(){ const a = this.alt; this.alt++; const t = this._tag(); this.alt = a; return t; }
  stop(){
    this.want = false; this.gen++; clearInterval(this.watch);
    if (this.rec) {
      const r = this.rec; this.closing = true;
      r.onresult = null; r.onerror = null; r.onend = () => { this.closing = false; };
      try { r.abort(); } catch { this.closing = false; }
      setTimeout(() => { this.closing = false; }, 600);
    }
    this.rec = null; this.interim = '';
  }
  since(t0){ return this.finals.filter(f => f.t >= t0).map(f => f.text).join(' / '); }
  clearInterim(){ this.interim = ''; }
}
