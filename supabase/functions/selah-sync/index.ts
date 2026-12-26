// Selah sync: one private storage bucket, locked by a passphrase hash.
// No database tables. Everything lives under bucket "selah".
// Files: lock.json, g/<passphrase hash>/<seed id>.json, <seed id>.wav, <seed id>-l<n>.wav (tries).
import { createClient } from "jsr:@supabase/supabase-js@2";

const BUCKET = "selah";
const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-selah-key, apikey, authorization, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const j = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function sha(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("selah:" + s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let bucketOk = false;
async function ensureBucket() {
  if (bucketOk) return;
  const { data } = await sb.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await sb.storage.createBucket(BUCKET, { public: false });
    if (error && !/exist/i.test(error.message)) throw error;
  }
  bucketOk = true;
}
async function readLock(): Promise<{ hash: string } | null> {
  const { data, error } = await sb.storage.from(BUCKET).download("lock.json");
  if (error || !data) return null;
  try { return JSON.parse(await data.text()); } catch { return null; }
}
const ID = /^[a-zA-Z0-9-]{8,64}$/;
const json = (o: unknown) => new Blob([JSON.stringify(o)], { type: "application/json" });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return j({ error: "Use POST." }, 405);
  try {
    const key = req.headers.get("x-selah-key") || "";
    if (key.length < 6) return j({ error: "The passphrase needs at least 6 characters." }, 400);
    await ensureBucket();
    const h = await sha(key);
    const body = await req.json().catch(() => ({}));
    let lock = await readLock();
    if (!lock) {
      if (body.action !== "hello") return j({ error: "No Garden on the server yet." }, 409);
      await sb.storage.from(BUCKET).upload("lock.json", json({ hash: h, created: new Date().toISOString() }), { upsert: false });
      lock = await readLock();
      if (!lock || lock.hash !== h) return j({ error: "That passphrase doesn't match your Garden." }, 401);
      return j({ ok: true, created: true });
    }
    if (lock.hash !== h) {
      await new Promise((r) => setTimeout(r, 1000));
      return j({ error: "That passphrase doesn't match your Garden." }, 401);
    }
    const dir = `g/${h}`;
    const store = sb.storage.from(BUCKET);
    const a = body.action;
    if (a === "hello") return j({ ok: true, created: false });

    if (a === "list") {
      const items: { id: string; kind: string; updated_at: string; size: number }[] = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const { data, error } = await store.list(dir, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
        if (error) throw error;
        for (const o of data || []) {
          const m = o.name.match(/^(.+)\.(json|wav)$/);
          if (m) items.push({ id: m[1], kind: m[2], updated_at: o.updated_at || o.created_at || "", size: (o.metadata as any)?.size || 0 });
        }
        if (!data || data.length < 1000) break;
      }
      return j({ ok: true, items });
    }
    if (a === "get") {
      const ids: string[] = (body.ids || []).filter((x: string) => ID.test(x)).slice(0, 60);
      const seeds = await Promise.all(ids.map(async (id) => {
        const { data, error } = await store.download(`${dir}/${id}.json`);
        if (error || !data) return null;
        try { return JSON.parse(await data.text()); } catch { return null; }
      }));
      return j({ ok: true, seeds: seeds.filter(Boolean) });
    }
    const id = body.id || body.seed?.id;
    if (!ID.test(id || "")) return j({ error: "Bad seed id." }, 400);
    if (a === "put") {
      const s = body.seed;
      const text = JSON.stringify(s);
      if (text.length > 400000) return j({ error: "Seed details are too large." }, 413);
      const { error } = await store.upload(`${dir}/${id}.json`, json(s), { upsert: true });
      if (error) throw error;
      return j({ ok: true });
    }
    if (a === "uploadUrl") {
      const { data, error } = await store.createSignedUploadUrl(`${dir}/${id}.wav`, { upsert: true });
      if (error) throw error;
      return j({ ok: true, url: data.signedUrl });
    }
    if (a === "audioUrl") {
      const { data, error } = await store.createSignedUrl(`${dir}/${id}.wav`, 3600);
      if (error) return j({ error: "This seed's audio isn't on the server." }, 404);
      return j({ ok: true, url: data.signedUrl });
    }
    if (a === "delete") {
      const { error } = await store.upload(`${dir}/${id}.json`, json({ id, deleted: true, updatedAt: body.updatedAt || Date.now() }), { upsert: true });
      if (error) throw error;
      // remove the seed's audio and every try recorded on it (<id>-l1.wav, <id>-l2.wav, ...)
      const { data } = await store.list(dir, { limit: 1000, search: id });
      const wavs = (data || []).map((o) => o.name).filter((n) => n.startsWith(id) && n.endsWith(".wav"));
      if (wavs.length) await store.remove(wavs.map((n) => `${dir}/${n}`));
      return j({ ok: true });
    }
    if (a === "deleteAudio") {
      await store.remove([`${dir}/${id}.wav`]);
      return j({ ok: true });
    }
    return j({ error: "Unknown action." }, 400);
  } catch (e) {
    return j({ error: "Server error: " + ((e as Error)?.message || String(e)) }, 500);
  }
});
