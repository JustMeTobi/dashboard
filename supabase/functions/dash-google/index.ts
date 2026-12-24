/* Google Calendar for the dashboard. Keeps the Google login on the server, so the page never sees it.
   Secrets (set in Supabase, never in this repo): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
   Only people with a row in dash_google are let in. */
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const PAGE = "https://justmetobi.github.io/dashboard/";   // must also be the redirect address in the Google client
const SCOPES = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];
const CAL = "https://www.googleapis.com/calendar/v3";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };

const env = (k: string) => (Deno.env.get(k) || "").trim();
const URL_ = env("SUPABASE_URL");
function dbKey() { try { const k = JSON.parse(env("SUPABASE_SECRET_KEYS")).default; if (k) return k; } catch { /* older setup */ } return env("SUPABASE_SERVICE_ROLE_KEY"); }

class Fail extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const get = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(12000) });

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
  const r = await get(URL_ + "/rest/v1/dash_google" + path, { ...init, headers: { ...h, ...(init.headers || {}) } });
  if (!r.ok) throw new Fail(500, "db", "The login could not be read or saved");
  return init.method === "PATCH" ? null : r.json();
}
const saveLogin = (user: string, refresh_token: string | null) => db("?user_id=eq." + user, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ refresh_token, connected_at: refresh_token ? new Date().toISOString() : null }) });

/* ---------- Google ---------- */
const passes = new Map<string, { token: string; until: number; from: string }>();   // short-lived, in memory only
async function tokenCall(fields: Record<string, string>) {
  const r = await get("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...fields }).toString() });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}
async function pass(user: string, refresh: string, fresh = false): Promise<string> {
  const have = passes.get(user);
  if (!fresh && have && have.from === refresh && have.until > Date.now() + 60000) return have.token;
  const { ok, data } = await tokenCall({ grant_type: "refresh_token", refresh_token: refresh });
  if (!ok) {
    if (data.error === "invalid_grant") { passes.delete(user); await saveLogin(user, null); throw new Fail(409, "reconnect", "Google needs you to connect again"); }
    if (data.error === "invalid_client" || data.error === "unauthorized_client") throw new Fail(409, "setup", "Google does not accept the client ID and secret in Supabase");
    throw new Fail(502, "google", "Google did not answer properly");
  }
  passes.set(user, { token: data.access_token, until: Date.now() + (data.expires_in || 3600) * 1000, from: refresh });
  return data.access_token;
}
async function google(user: string, refresh: string, path: string, init: { method?: string; body?: unknown } = {}) {
  for (let again = false; ; again = true) {
    const t = await pass(user, refresh, again);
    const r = await get(CAL + path, { method: init.method || "GET", headers: { Authorization: "Bearer " + t, ...(init.body ? { "Content-Type": "application/json" } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
    if (r.status === 401 && !again) continue;
    const text = await r.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (r.ok) return data;
    const why = data?.error?.errors?.[0]?.reason || "";
    if (why === "accessNotConfigured") throw new Fail(409, "setup", "The Google Calendar API is not switched on in your Google project");
    if (r.status === 404 || r.status === 410) throw new Fail(404, "gone", "That block no longer exists in Google Calendar");
    if (r.status === 403) throw new Fail(403, "denied", "Google does not allow changing this block");
    throw new Fail(502, "google", "Google Calendar could not do that right now");
  }
}

/* ---------- what the page gets to see ---------- */
const FIELDS = "id,status,summary,description,location,start,end,htmlLink,recurringEventId,eventType,locked,organizer(self),attendees(self,responseStatus)";
function slim(e: any, cal: string, writable: boolean) {
  const others = (e.attendees || []).some((a: any) => !a.self), long = (e.description || "").length > 5000;
  return { id: e.id, cal, title: e.summary || "(No title)", start: e.start, end: e.end, notes: long ? e.description.slice(0, 5000) : e.description || "", long, place: e.location || "", link: e.htmlLink || "",
    rep: !!e.recurringEventId, guests: others,
    edit: writable && !others && !e.locked && (e.eventType || "default") === "default" && e.organizer?.self === true };   // Google leaves "self" out when it is false
}
const shown = (e: any) => e.status !== "cancelled" && e.start && e.end && e.eventType !== "workingLocation" && !(e.attendees || []).some((a: any) => a.self && a.responseStatus === "declined");
const writes = (role: string) => role === "owner" || role === "writer";

async function calendars(user: string, refresh: string) {
  const out: any[] = []; let page = "";
  do {
    const d = await google(user, refresh, "/users/me/calendarList?maxResults=250&fields=nextPageToken,items(id,summary,summaryOverride,primary,selected,accessRole)" + (page ? "&pageToken=" + encodeURIComponent(page) : ""));
    for (const c of d.items || []) out.push({ id: c.id, name: c.summaryOverride || c.summary || c.id, main: !!c.primary, on: !!c.selected || !!c.primary, write: writes(c.accessRole) });
    page = d.nextPageToken || "";
  } while (page && out.length < 1000);
  return out;
}
async function eventsOf(user: string, refresh: string, c: any, from: string, to: string) {
  const out: any[] = []; let page = "";
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "2500", fields: `nextPageToken,items(${FIELDS})` });
    if (page) q.set("pageToken", page);
    const d = await google(user, refresh, `/calendars/${encodeURIComponent(c.id)}/events?${q}`);
    for (const e of d.items || []) if (shown(e)) out.push(slim(e, c.id, c.write));
    page = d.nextPageToken || ""; if (!page) break;
  }
  return out;
}

/* ---------- checking what comes in ---------- */
const bad = (m: string) => new Fail(400, "bad", m);
const str = (v: unknown, max: number, name: string) => { if (typeof v !== "string" || !v || v.length > max) throw bad("Missing or wrong: " + name); return v; };
const DAY = /^\d{4}-\d\d-\d\d$/, TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
function when(w: any, change: boolean) {
  const [ok, key, other] = w?.allDay ? [DAY, "date", "dateTime"] : [TIME, "dateTime", "date"];
  if (!ok.test(w?.from) || !ok.test(w?.to) || w.to <= w.from) throw bad("The time is not right");
  const zone = w.allDay ? {} : { timeZone: str(w.zone, 64, "time zone") };
  const side = (v: string) => ({ [key]: w.allDay ? v : v + ":00", ...zone, ...(change ? { [other]: null } : {}) });
  return { start: side(w.from), end: side(w.to) };
}

const ACTIONS: Record<string, (user: string, refresh: string, b: any) => Promise<unknown>> = {
  async load(user, refresh, b) {
    const from = new Date(str(b.from, 40, "from")), to = new Date(str(b.to, 40, "to"));
    if (!(+to > +from) || +to - +from > 70 * 864e5) throw bad("The dates are not right");
    const cals = await calendars(user, refresh), choice = b.choice && typeof b.choice === "object" ? b.choice : {}, failed: string[] = [], events: any[] = [];
    for (const c of cals) if (typeof choice[c.id] === "boolean") c.on = choice[c.id];
    await Promise.all(cals.filter(c => c.on).map(async c => {
      try { events.push(...await eventsOf(user, refresh, c, from.toISOString(), to.toISOString())); }
      catch (e) { if (e instanceof Fail && ["reconnect", "setup"].includes(e.code)) throw e; failed.push(c.id); }   // one broken calendar does not hide the rest
    }));
    return { connected: true, calendars: cals, events, failed };
  },
  async save(user, refresh, b) {
    const cal = str(b.cal, 300, "calendar"), body: any = {};
    if (b.title != null) body.summary = str(b.title, 300, "title");
    if (b.notes != null) { if (typeof b.notes !== "string" || b.notes.length > 8000) throw bad("The notes are too long"); body.description = b.notes; }
    if (b.when) Object.assign(body, when(b.when, !!b.id));
    if (!b.id && (!body.summary || !body.start)) throw bad("A title and a time are needed");
    const path = `/calendars/${encodeURIComponent(cal)}/events`, q = `?sendUpdates=none&fields=${encodeURIComponent(FIELDS)}`;
    if (!b.id) return { event: slim(await google(user, refresh, path + q, { method: "POST", body }), cal, true) };
    const at = `${path}/${encodeURIComponent(str(b.id, 1024, "block"))}`;
    await mayChange(user, refresh, at);
    return { event: slim(await google(user, refresh, at + q, { method: "PATCH", body }), cal, true) };
  },
  async remove(user, refresh, b) {
    const at = `/calendars/${encodeURIComponent(str(b.cal, 300, "calendar"))}/events/${encodeURIComponent(str(b.id, 1024, "block"))}`;
    await mayChange(user, refresh, at);
    await google(user, refresh, at + "?sendUpdates=none", { method: "DELETE" });
    return { ok: true };
  },
  async disconnect(user, refresh) {
    await get("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "token=" + encodeURIComponent(refresh) }).catch(() => null);
    passes.delete(user); await saveLogin(user, null);
    return { ok: true };
  },
};
/* Meetings with other people are never changed from here. Checked again, because the page's copy can be old. */
async function mayChange(user: string, refresh: string, at: string) {
  const e = await google(user, refresh, `${at}?fields=${encodeURIComponent(FIELDS)}`);
  if (e.status === "cancelled") throw new Fail(404, "gone", "That block no longer exists in Google Calendar");
  if (!slim(e, "", true).edit) throw new Fail(403, "denied", "Change this one in Google Calendar, other people are part of it");
}

async function connect(user: string, b: any) {
  if (b.redirect !== PAGE) throw bad("Connect from the online dashboard");
  const { ok, data } = await tokenCall({ grant_type: "authorization_code", code: str(b.code, 2000, "code"), code_verifier: str(b.verifier, 200, "verifier"), redirect_uri: PAGE });
  if (!ok) throw data.error === "invalid_client" ? new Fail(409, "setup", "Google does not accept the client ID and secret in Supabase") : new Fail(409, "again", "Google did not accept the login. Try once more.");
  const granted = String(data.scope || "").split(" ");
  if (!SCOPES.every(s => granted.includes(s))) throw new Fail(409, "scopes", "Tick both calendar boxes on Google's page, then connect again");
  if (!data.refresh_token) throw new Fail(409, "again", "Google did not send a lasting login. Try once more.");
  await saveLogin(user, data.refresh_token); passes.delete(user);
  return { connected: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    if (req.method !== "POST") throw new Fail(405, "bad", "Not supported");
    const user = await whoIs(req), row = (await db("?select=refresh_token&user_id=eq." + user))[0];
    if (!row) throw new Fail(403, "owner", "Google Calendar is only set up for the owner of this dashboard");
    const b = await req.json().catch(() => ({})), ready = !!(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET"));
    if (b.action === "connect" && ready) return reply(200, await connect(user, b));
    if (!Object.hasOwn(ACTIONS, b.action)) throw bad("Unknown action");
    if (!ready || !row.refresh_token) {
      if (b.action === "load") return reply(200, { connected: false, ready, client: ready ? env("GOOGLE_CLIENT_ID") : "" });
      throw new Fail(409, "reconnect", "Google Calendar is not connected");
    }
    return reply(200, await ACTIONS[b.action](user, row.refresh_token, b));
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.code, message: e.message });
    console.error("dash-google:", e instanceof Error ? e.name : "error");   // never log tokens or calendar contents
    return reply(502, { error: "google", message: "Google Calendar could not be reached" });
  }
});
