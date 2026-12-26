// Sync seeds between iPhone and iPad through the selah-sync Edge Function.
// The passphrase never leaves this device except as a header to that function.
import { SYNC_URL } from './config.js';
import { db } from './db.js';

const LS_KEY = 'selah.passphrase', LS_SEEN = 'selah.remoteSeen';
const LOCAL_ONLY = ['dirty','audioLocal','audioRemote','audioDirty','layerDirty','layerGone'];

export class Sync {
  constructor({ onStatus, onChange, hold }){
    this.onStatus = onStatus; this.onChange = onChange; this.hold = hold || (() => false);
    this.busy = false; this.again = false; this.state = { kind: 'off', text: 'Sync off' };
    window.addEventListener('online', () => this.run());
    window.addEventListener('offline', () => this.set('offline', 'Offline', 'Offline. Seeds are safe on this device and will sync when you are back online.'));
  }
  get key(){ return localStorage.getItem(LS_KEY) || ''; }
  set(kind, text, detail){ this.state = { kind, text, detail: detail || text }; this.onStatus(this.state); }

  async call(action, body = {}, key = this.key){
    let res;
    try {
      res = await fetch(SYNC_URL, { method: 'POST', headers: { 'content-type': 'application/json', 'x-selah-key': key }, body: JSON.stringify({ action, ...body }) });
    } catch (e) { const err = new Error("Couldn't reach the sync server."); err.code = 'net'; throw err; }
    let data = {}; try { data = await res.json(); } catch {}
    if (!res.ok) { const err = new Error(data.error || `Sync server answered ${res.status}.`); err.code = res.status; throw err; }
    return data;
  }

  // First device creates the Garden; others must type the same passphrase.
  async connect(pass){
    const r = await this.call('hello', {}, pass);
    localStorage.setItem(LS_KEY, pass);
    localStorage.removeItem(LS_SEEN);
    return r;
  }
  forget(){ localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_SEEN); this.set('off', 'Sync off', 'Sync is off. Seeds stay on this device only.'); }

  async run(){
    if (!this.key) { this.set('off', 'Sync off', 'Sync is off. Seeds stay on this device only.'); return; }
    if (!navigator.onLine) { this.set('offline', 'Offline', 'Offline. Seeds are safe on this device and will sync when you are back online.'); return; }
    // Audio still being shrunk to MP3: wait for it, so the small file is the one that goes up.
    if (this.hold()) { clearTimeout(this.holdT); this.holdT = setTimeout(() => this.run(), 1200); return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.set('busy', 'Syncing…');
    try {
      const pushed = (await this.push()) + (await this.pushSongs());
      await this.pull();
      if (pushed) this.onChange('push');
      this.lastOk = Date.now();
      this.set('ok', 'Synced', 'Synced. iPhone and iPad share this Garden.');
    } catch (e) {
      if (e.code === 401) this.set('err', 'Sync off', "Sync stopped: the passphrase on this device doesn't match your Garden. Open Sync to fix it.");
      else if (e.code === 'net') this.set('err', 'Sync failed', "Sync failed: couldn't reach the server. Your seeds are safe on this device; I'll try again.");
      else this.set('err', 'Sync failed', 'Sync failed: ' + e.message);
    } finally {
      this.busy = false;
      if (this.again) { this.again = false; setTimeout(() => this.run(), 500); }
    }
  }

  async push(){
    const seeds = (await db.allSeeds()).filter(s => s.dirty || s.audioDirty || (s.layerDirty && s.layerDirty.length) || (s.layerGone && s.layerGone.length));
    if (!seeds.length) return 0;
    for (const s of seeds) {
      if (s.deleted) {
        await this.call('delete', { id: s.id, updatedAt: s.updatedAt });
        await db.delSeed(s.id); await db.delAudio(s.id);
        continue;
      }
      if (s.audioDirty) await this.upload(s.id, s.title);
      for (const lid of s.layerDirty || []) await this.upload(lid, s.title + ' (a try)');
      for (const lid of s.layerGone || []) await this.call('deleteAudio', { id: lid });
      const clean = { ...s }; LOCAL_ONLY.forEach(k => delete clean[k]);
      await this.call('put', { seed: clean });
      const now = await db.getSeed(s.id);
      if (now) {
        if (now.updatedAt === s.updatedAt) now.dirty = false;
        now.audioDirty = false; now.audioRemote = true;
        now.layerDirty = (now.layerDirty || []).filter(x => !(s.layerDirty || []).includes(x));
        now.layerGone = (now.layerGone || []).filter(x => !(s.layerGone || []).includes(x));
        await db.putSeed(now);
      }
    }
    return seeds.length;
  }

  async pushSongs(){
    const songs = (await db.allSongs()).filter(s => s.dirty);
    for (const s of songs) {
      if (s.deleted) { await this.call('delete', { id: s.id, updatedAt: s.updatedAt }); await db.delSong(s.id); continue; }
      const clean = { ...s }; delete clean.dirty;
      await this.call('put', { seed: clean });
      const now = await db.getSong(s.id);
      if (now && now.updatedAt === s.updatedAt) { now.dirty = false; await db.putSong(now); }
    }
    return songs.length;
  }

  async upload(id, label){
    const blob = await db.getAudio(id);
    if (!blob) return;
    const { url } = await this.call('uploadUrl', { id });
    const fd = new FormData(); fd.append('cacheControl', '3600'); fd.append('', blob, id + '.wav');
    let up;
    try { up = await fetch(url, { method: 'PUT', headers: { 'x-upsert': 'true' }, body: fd }); }
    catch { const err = new Error("Couldn't reach the sync server."); err.code = 'net'; throw err; }
    if (!up.ok) throw new Error(`audio upload for "${label}" didn't go through (${up.status}).`);
  }

  async pull(){
    const { items } = await this.call('list');
    const seen = JSON.parse(localStorage.getItem(LS_SEEN) || '{}');
    const wavs = new Set(items.filter(i => i.kind === 'wav').map(i => i.id));
    const changed = items.filter(i => i.kind === 'json' && seen[i.id] !== i.updated_at);
    let touched = false;
    for (let i = 0; i < changed.length; i += 50) {
      const batch = changed.slice(i, i + 50);
      const { seeds } = await this.call('get', { ids: batch.map(b => b.id) });
      for (const r of seeds) {
        if (r.type === 'song' || (r.deleted && String(r.id).startsWith('song-'))) {
          const ls = await db.getSong(r.id);
          if (r.deleted) { if (ls && !(ls.dirty && ls.updatedAt > r.updatedAt)) { await db.delSong(r.id); touched = true; } }
          else if (!ls || (!ls.dirty && (r.updatedAt || 0) > (ls.updatedAt || 0))) { await db.putSong({ ...r, dirty: false }); touched = true; }
          continue;
        }
        const local = await db.getSeed(r.id);
        if (r.deleted) {
          if (local && !(local.dirty && local.updatedAt > r.updatedAt)) { await db.delSeed(r.id); await db.delAudio(r.id); for (const l of local.layers || []) await db.delAudio(l.id); touched = true; }
        } else if (!local || (!local.dirty && (r.updatedAt || 0) > (local.updatedAt || 0))) {
          await db.putSeed({ ...r, dirty: false, audioDirty: false, audioLocal: local ? local.audioLocal : false, audioRemote: wavs.has(r.id) });
          touched = true;
        }
      }
      for (const b of batch) seen[b.id] = b.updated_at;
    }
    localStorage.setItem(LS_SEEN, JSON.stringify(seen));
    if (touched) this.onChange('pull');
  }

  // Fetch a seed's audio from the server (for seeds made on the other device)
  async fetchAudio(id){
    const { url } = await this.call('audioUrl', { id });
    let res; try { res = await fetch(url); } catch { throw new Error("Couldn't download this seed's audio (no connection)."); }
    if (!res.ok) throw new Error(`Couldn't download this seed's audio (${res.status}).`);
    const blob = await res.blob();
    await db.putAudio(id, blob);
    const s = await db.getSeed(id); if (s) { s.audioLocal = true; await db.putSeed(s); }
    return blob;
  }
}
