// IndexedDB: seeds (details) + audio (WAV blobs). Offline first.
let dbp;
function open(){
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('selah', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('seeds')) d.createObjectStore('seeds', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('IndexedDB could not open'));
    r.onblocked = () => rej(new Error('Storage is busy in another tab'));
  });
  return dbp;
}
function tx(store, mode, fn){
  return open().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store); let out;
    const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Storage write was cancelled (device may be full)'));
  }));
}
export const db = {
  putSeed: (s) => tx('seeds', 'readwrite', st => st.put(s)),
  getSeed: (id) => tx('seeds', 'readonly', st => st.get(id)),
  allSeeds: () => tx('seeds', 'readonly', st => st.getAll()),
  delSeed: (id) => tx('seeds', 'readwrite', st => st.delete(id)),
  putAudio: (id, blob) => tx('audio', 'readwrite', st => st.put({ id, blob })),
  getAudio: (id) => tx('audio', 'readonly', st => st.get(id)).then(r => r ? r.blob : null),
  delAudio: (id) => tx('audio', 'readwrite', st => st.delete(id)),
  putSong: (s) => tx('songs', 'readwrite', st => st.put(s)),
  getSong: (id) => tx('songs', 'readonly', st => st.get(id)),
  allSongs: () => tx('songs', 'readonly', st => st.getAll()),
  delSong: (id) => tx('songs', 'readwrite', st => st.delete(id)),
};
