/* Sonos for the dashboard: the buttons for a speaker Spotify will not let other apps control. Keeps the Sonos login on the server.
   Secrets (set in Supabase, never in this repo): SONOS_CLIENT_ID, SONOS_CLIENT_SECRET.
   Only people with a row in dash_sonos are let in. */
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const PAGE = "https://justmetobi.github.io/dashboard/";   // must also be the redirect URL in the Sonos integration
const API = "https://api.ws.sonos.com/control/api/v1";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };

const env = (k: string) => (Deno.env.get(k) || "").trim();
const URL_ = env("SUPABASE_URL");
function dbKey() { try { const k = JSON.parse(env("SUPABASE_SECRET_KEYS")).default; if (k) return k; } catch { /* older setup */ } return env("SUPABASE_SERVICE_ROLE_KEY"); }

class Fail extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const get = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
const word = (v: unknown) => String(v ?? "").replace(/[^\w .-]/g, "").slice(0, 60);   // Sonos's error names, safe to show

/* ---------- who is asking, and their stored login ---------- */
async function whoIs(req: Request): Promise<string> {
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer .+/.test(auth)) throw new Fail(401, "signin", "Sign in first");
  const r = await get(URL_ + "/auth/v1/user", { headers: { apikey: dbKey(), Authorization: auth } });
  if (!r.ok) throw new Fail(401, "signin", "Sign in first");
  const id = (await r.json()).id;
  if (!/^[0-9a-f-]{36}$/i.test(id || "")) throw new Fail(401, "signin", "Sign in first");
  return id;
}
async function db(path: string, init: RequestInit = {}) {
  const key = dbKey(), h: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) h.Authorization = "Bearer " + key;   // the older kind of key
  const r = await get(URL_ + "/rest/v1/dash_sonos" + path, { ...init, headers: { ...h, ...(init.headers || {}) } });
  if (!r.ok) throw new Fail(500, "db", "The login could not be read or saved");
  return init.method === "PATCH" ? null : r.json();
}
const saveLogin = (user: string, refresh_token: string | null) => db("?user_id=eq." + user, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ refresh_token, connected_at: refresh_token ? new Date().toISOString() : null }) });

/* ---------- Sonos ---------- */
const passes = new Map<string, { token: string; until: number; from: string }>();   // short-lived, in memory only
const badKeys = () => new Fail(409, "setup", "Sonos does not accept the key and secret in Supabase");
async function tokenCall(fields: Record<string, string>) {
  const r = await get("https://api.sonos.com/login/v3/oauth/access", { method: "POST",
    headers: { Authorization: "Basic " + btoa(env("SONOS_CLIENT_ID") + ":" + env("SONOS_CLIENT_SECRET")), "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: new URLSearchParams(fields).toString() });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
async function pass(user: string, refresh: string, fresh = false): Promise<string> {
  const have = passes.get(user);
  if (!fresh && have && have.from === refresh && have.until > Date.now() + 60000) return have.token;
  const { ok, status, data } = await tokenCall({ grant_type: "refresh_token", refresh_token: refresh });
  if (!ok || !data.access_token) {
    if (data.error === "invalid_grant") { passes.delete(user); await saveLogin(user, null); throw new Fail(409, "reconnect", "Sonos needs you to connect again"); }
    if (data.error === "invalid_client") throw badKeys();
    throw new Fail(502, "sonos", `Sonos would not renew the login (${status} ${word(data.error)})`);
  }
  if (data.refresh_token && data.refresh_token !== refresh) { await saveLogin(user, data.refresh_token); refresh = data.refresh_token; }
  passes.set(user, { token: data.access_token, until: Date.now() + (data.expires_in || 3600) * 1000, from: refresh });
  return data.access_token;
}
async function sonos(user: string, refresh: string, path: string, method = "GET", body?: unknown): Promise<any> {
  for (let again = false; ; again = true) {
    const t = await pass(user, refresh, again);
    const r = await get(API + path, { method, headers: { Authorization: "Bearer " + t, "Content-Type": "application/json", "User-Agent": "dashboard/1.0" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 401 && !again) continue;
    const data: any = await r.json().catch(() => null);
    if (r.ok) return data || {};
    const why = word(data?.errorCode);
    if (r.status === 410 || why === "ERROR_GROUP_CHANGED" || why === "ERROR_INVALID_OBJECT_ID") throw new Fail(404, "gone", "The speaker group changed. Try again in a moment.");
    throw new Fail(502, "sonos", `Sonos refused: ${why || "error"} (${r.status})`);
  }
}

/* ---------- what the page can ask ---------- */
async function speakers(user: string, refresh: string) {
  const out: any[] = [];
  for (const h of ((await sonos(user, refresh, "/households")).households || []).slice(0, 5)) {
    const d = await sonos(user, refresh, `/households/${encodeURIComponent(h.id)}/groups`), names = new Map((d.players || []).map((p: any) => [p.id, String(p.name || "")]));
    for (const g of d.groups || []) out.push({ id: String(g.id), name: String(g.name || "Speaker"), players: (g.playerIds || []).map((id: string) => names.get(id)).filter(Boolean) });
  }
  return out;
}
const bad = (what: string) => new Fail(400, "bad", "Missing or wrong: " + what);
function groupAt(v: unknown) {
  if (typeof v !== "string" || !/^[\w:.-]{1,200}$/.test(v) || /^\.+$/.test(v)) throw bad("speaker");
  return "/groups/" + encodeURIComponent(v);
}
const whole = (v: unknown, max: number, what: string) => { if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > max) throw bad(what); return v; };
const REPEAT: Record<string, { repeat: boolean; repeatOne: boolean }> = { off: { repeat: false, repeatOne: false }, context: { repeat: true, repeatOne: false }, track: { repeat: false, repeatOne: true } };
/* each button: the Sonos address after the speaker, and what to send along */
const COMMANDS: Record<string, (value: unknown) => [string, unknown?]> = {
  play: () => ["/playback/play"],
  pause: () => ["/playback/pause"],
  next: () => ["/playback/skipToNextTrack"],
  previous: () => ["/playback/skipToPreviousTrack"],
  seek: v => ["/playback/seek", { positionMillis: whole(v, 864e5, "position") }],
  volume: v => ["/groupVolume", { volume: whole(v, 100, "volume") }],
  // REPLACE puts the favourite in place of what was queued on the speaker, then starts it
  favorite: v => { if (typeof v !== "string" || !v || v.length > 64) throw bad("favourite"); return ["/favorites", { favoriteId: v, action: "REPLACE", playOnCompletion: true }]; },
  shuffle: v => { if (typeof v !== "boolean") throw bad("shuffle"); return ["/playback/playMode", { playModes: { shuffle: v } }]; },
  repeat: v => { if (typeof v !== "string" || !Object.hasOwn(REPEAT, v)) throw bad("repeat"); return ["/playback/playMode", { playModes: REPEAT[v] }]; },
};
const ACTIONS: Record<string, (user: string, refresh: string, b: any) => Promise<unknown>> = {
  async status(user, refresh) { return { connected: true, speakers: await speakers(user, refresh) }; },
  async now(user, refresh, b) {
    const at = groupAt(b.group), p = await sonos(user, refresh, at + "/playback");
    const v = await sonos(user, refresh, at + "/groupVolume").catch(() => null);   // the rest still works without the volume
    const m = await sonos(user, refresh, at + "/playbackMetadata").catch(() => null), t = m?.currentItem?.track;   // the song, for music Spotify knows nothing about
    return { title: String(t?.name || m?.streamInfo || m?.container?.name || ""), artist: String(t?.artist?.name || ""), duration: Number(t?.durationMillis) || 0,
      state: String(p.playbackState || ""), position: Number.isFinite(p.positionMillis) ? p.positionMillis : null, shuffle: !!p.playModes?.shuffle,
      repeat: p.playModes?.repeatOne ? "track" : p.playModes?.repeat ? "context" : "off", volume: Number.isFinite(v?.volume) ? v.volume : null, fixed: !!v?.fixed };
  },
  async favorites(user, refresh) {
    const items: any[] = [];
    for (const h of ((await sonos(user, refresh, "/households")).households || []).slice(0, 5))
      for (const f of (await sonos(user, refresh, `/households/${encodeURIComponent(h.id)}/favorites`)).items || []) items.push({ id: String(f.id), name: String(f.name || "Favourite"), from: String(f.service?.name || "") });
    return { items };
  },
  async command(user, refresh, b) {
    const at = groupAt(b.group);
    if (typeof b.command !== "string" || !Object.hasOwn(COMMANDS, b.command)) throw bad("command");
    const [path, body] = COMMANDS[b.command](b.value);
    await sonos(user, refresh, at + path, "POST", body);
    return { ok: true };
  },
  async disconnect(user) { passes.delete(user); await saveLogin(user, null); return { ok: true }; },
};

async function connect(user: string, b: any) {
  if (b.redirect !== PAGE) throw new Fail(400, "bad", "Connect from the online dashboard");
  if (typeof b.code !== "string" || !b.code || b.code.length > 2000) throw new Fail(400, "bad", "Missing or wrong: code");
  const { ok, status, data } = await tokenCall({ grant_type: "authorization_code", code: b.code, redirect_uri: PAGE });
  if (data.error === "invalid_client") throw badKeys();
  if (!ok || !data.refresh_token) throw new Fail(409, "again", `Sonos did not accept the login (${status} ${word(data.error)})`);
  await saveLogin(user, data.refresh_token); passes.delete(user);
  return { connected: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    if (req.method !== "POST") throw new Fail(405, "bad", "Not supported");
    const user = await whoIs(req), row = (await db("?select=refresh_token&user_id=eq." + user))[0];
    if (!row) throw new Fail(403, "owner", "Sonos is only set up for the owner of this dashboard");
    const b = await req.json().catch(() => ({})), ready = !!(env("SONOS_CLIENT_ID") && env("SONOS_CLIENT_SECRET"));
    if (b.action === "connect" && ready) return reply(200, await connect(user, b));
    if (!Object.hasOwn(ACTIONS, b.action)) throw new Fail(400, "bad", "Unknown action");
    if (!ready || !row.refresh_token) {
      if (b.action === "status") return reply(200, { connected: false, ready, client: ready ? env("SONOS_CLIENT_ID") : "" });
      throw new Fail(409, "reconnect", "Sonos is not connected");
    }
    return reply(200, await ACTIONS[b.action](user, row.refresh_token, b));
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.code, message: e.message });
    console.error("dash-sonos:", e instanceof Error ? e.name : "error");   // never log tokens or what is playing
    return reply(502, { error: "sonos", message: "Sonos could not be reached" });
  }
});
