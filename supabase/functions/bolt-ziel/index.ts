// YILDIZ TAXI – Bolt-Ziel
// Zeigt Fahrern Abholort und Ziel ihres aktuellen Bolt-Auftrags (Bolt Fleet API v2).
// Zugangsdaten liegen in fuhrpark_private.bolt_config und verlassen den Server nie.
import { createClient } from "npm:@supabase/supabase-js@2";

const BOLT_TOKEN_URL = "https://oidc.bolt.eu/token";
const BOLT_API = "https://node.bolt.eu/fleet-integration-gateway-v2/fleetIntegration/v2";
const ONLINE_CACHE_MS = 2500;

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class BoltError extends Error {
  constructor(public code: string, msg?: string, public detail?: unknown) { super(msg || code); }
}

// ---------- Konfiguration ----------
type Cfg = {
  client_id: string | null; client_secret: string | null; company_id: number | null; company_name: string | null;
  access_token: string | null; token_expires_at: string | null; online_cache: any; online_cached_at: string | null;
};
async function getCfg(): Promise<Cfg> {
  const { data, error } = await admin.rpc("bolt_cfg_get");
  if (error) throw error;
  return data as Cfg;
}
async function setCfg(p: Record<string, unknown>) {
  const { error } = await admin.rpc("bolt_cfg_set", { p });
  if (error) throw error;
}

// ---------- Bolt ----------
async function fetchToken(clientId: string, secret: string) {
  const body = new URLSearchParams({
    client_id: clientId, client_secret: secret, grant_type: "client_credentials", scope: "fleet-integration:api",
  });
  const r = await fetch(BOLT_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const t = await r.text();
  let j: any = null; try { j = JSON.parse(t); } catch { /* */ }
  if (!r.ok || !j?.access_token) throw new BoltError("bolt_auth", "Bolt hat die Zugangsdaten abgelehnt", { status: r.status, body: t.slice(0, 300) });
  const ttl = Number(j.expires_in) || 600;
  return { token: j.access_token as string, expires: new Date(Date.now() + (ttl - 60) * 1000).toISOString() };
}

async function token(cfg: Cfg, force = false) {
  if (!cfg.client_id || !cfg.client_secret) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
  if (!force && cfg.access_token && cfg.token_expires_at && new Date(cfg.token_expires_at).getTime() > Date.now()) return cfg.access_token;
  const t = await fetchToken(cfg.client_id, cfg.client_secret);
  await setCfg({ access_token: t.token, token_expires_at: t.expires });
  cfg.access_token = t.token; cfg.token_expires_at = t.expires;
  return t.token;
}

async function bolt(cfg: Cfg, path: string, body?: Record<string, unknown>, retried = false): Promise<any> {
  const tk = await token(cfg, retried);
  const r = await fetch(`${BOLT_API}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 429) throw new BoltError("rate_limit", "Bolt: zu viele Anfragen");
  const t = await r.text();
  let j: any = null; try { j = JSON.parse(t); } catch { /* */ }
  if ((r.status === 401 || j?.code === 498811 || j?.code === 503) && !retried) return bolt(cfg, path, body, true);
  if (!r.ok || !j || j.code !== 0) {
    throw new BoltError("bolt_api", `Bolt-Fehler ${j?.code ?? r.status}: ${j?.message ?? ""}`.trim(), { status: r.status, body: t.slice(0, 500) });
  }
  return j.data;
}

const pickList = (d: any, ...keys: string[]) => {
  for (const k of keys) if (Array.isArray(d?.[k])) return d[k];
  return Array.isArray(d) ? d : [];
};

async function onlineDrivers(cfg: Cfg) {
  const age = cfg.online_cached_at ? Date.now() - new Date(cfg.online_cached_at).getTime() : Infinity;
  if (cfg.online_cache && age < ONLINE_CACHE_MS) return { list: cfg.online_cache as any[], at: cfg.online_cached_at };
  try {
    const d = await bolt(cfg, "getOnlineDrivers", { company_id: cfg.company_id });
    const list = pickList(d, "drivers", "online_drivers", "rows");
    const at = new Date().toISOString();
    await setCfg({ online_cache: list, online_cached_at: at });
    return { list, at };
  } catch (e) {
    // Bei Ratenlimit kurz alte Daten weiterverwenden
    if (e instanceof BoltError && e.code === "rate_limit" && cfg.online_cache && age < 30000) return { list: cfg.online_cache as any[], at: cfg.online_cached_at, stale: true };
    throw e;
  }
}

function shapeOrder(o: any) {
  if (!o) return null;
  const stops = (Array.isArray(o.stops) ? o.stops : []).map((s: any) => ({
    type: s.type, address: s.address ?? null,
    lat: s.location?.lat ?? null, lng: s.location?.lng ?? null,
    arrived: s.arrived_at_datetime ?? null, departed: s.departed_at_datetime ?? null,
  }));
  return {
    ref: o.order_reference ?? null, type: o.type ?? null, category: o.category_name ?? null,
    state: o.state ?? null, price: o.price ? { amount: o.price.amount, currency: o.price.currency } : null, stops,
  };
}

// ---------- Fahrer-Abgleich ----------
const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const phoneKey = (s: unknown) => { const d = digits(s); return d.length >= 8 ? d.slice(-9) : ""; };
const fold = (s: unknown) => String(s ?? "").toLocaleUpperCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/İ/g, "I").replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
const nameKey = (s: unknown) => fold(s).split(" ").filter(Boolean).sort().join(" ");

async function boltDriverList(cfg: Cfg) {
  const out: any[] = [];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const d = await bolt(cfg, "getDrivers", { company_id: cfg.company_id, limit: 1000, offset });
    const rows = pickList(d, "drivers", "rows");
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out.map((x: any) => ({
    uuid: x.uuid ?? x.driver_uuid,
    name: x.display_name || [x.first_name, x.last_name].filter(Boolean).join(" "),
    first_name: x.first_name ?? null, last_name: x.last_name ?? null,
    phone: x.phone ?? null, email: x.email ?? null, status: x.status ?? x.state ?? null,
  })).filter((x: any) => x.uuid);
}

// ---------- Admin-Prüfung ----------
async function requireAdmin(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw new BoltError("not_admin");
  const user = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data, error } = await user.rpc("is_admin");
  if (error || data !== true) throw new BoltError("not_admin");
}

// ---------- Aktionen ----------
async function handle(req: Request, a: string, p: any) {
  switch (a) {
    // ===== Fahrer-App =====
    case "login": {
      const { data, error } = await admin.rpc("ziel_login", { p_pin: String(p.pin ?? "") });
      if (error) throw error;
      return data;
    }
    case "logout": {
      if (p.token) await admin.rpc("ziel_logout", { p_token: p.token });
      return { ok: true };
    }
    case "poll": {
      const { data: s, error } = await admin.rpc("ziel_session", { p_token: p.token });
      if (error || !s) return { error: "session" };
      if (!s.bolt_uuid) return { error: "not_linked", name: s.name };
      const cfg = await getCfg();
      if (!cfg.client_id || !cfg.company_id) return { error: "not_configured", name: s.name };
      const { list, at, stale } = await onlineDrivers(cfg) as any;
      const me = list.find((x: any) => (x.uuid ?? x.driver_uuid) === s.bolt_uuid);
      return {
        name: s.name, at, stale: !!stale,
        online: !!me,
        state: me?.current_state?.code ?? null,
        state_since: me?.current_state?.changed_at ?? null,
        order: shapeOrder(me?.current_order),
      };
    }

    // ===== Fuhrpark-App (nur Chef) =====
    case "admin_config": {
      await requireAdmin(req);
      const cid = String(p.client_id ?? "").trim(), sec = String(p.client_secret ?? "").trim();
      if (!cid || !sec) throw new BoltError("missing", "Client-ID und Secret ausfüllen");
      const t = await fetchToken(cid, sec); // prüft die Daten, bevor sie gespeichert werden
      const cfg: Cfg = { client_id: cid, client_secret: sec, company_id: null, company_name: null, access_token: t.token, token_expires_at: t.expires, online_cache: null, online_cached_at: null };
      const d = await bolt(cfg, "getCompanies");
      const comps = pickList(d, "companies");
      const want = p.company_id ? comps.find((c: any) => String(c.company_id) === String(p.company_id)) : null;
      const c = want || comps.find((c: any) => c.status_code === "active") || comps[0];
      if (!c) throw new BoltError("no_company", "Dieser Zugang hat keine Firma bei Bolt");
      await setCfg({
        client_id: cid, client_secret: sec, access_token: t.token, token_expires_at: t.expires,
        company_id: c.company_id, company_name: c.legal_name || `Firma ${c.company_id}`, online_cache: null, online_cached_at: null,
      });
      return { ok: true, company_id: c.company_id, company_name: c.legal_name, companies: comps.map((x: any) => ({ id: x.company_id, name: x.legal_name, city: x.city_name, status: x.status_code })) };
    }
    case "admin_drivers": {
      await requireAdmin(req);
      const cfg = await getCfg();
      if (!cfg.company_id) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
      return { drivers: await boltDriverList(cfg) };
    }
    case "admin_match": {
      await requireAdmin(req);
      const cfg = await getCfg();
      if (!cfg.company_id) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
      const bl = await boltDriverList(cfg);
      const { data: local, error } = await admin.from("drivers").select("id,name,phone,email,bolt_driver_uuid");
      if (error) throw error;
      const taken = new Set(local.filter((d: any) => d.bolt_driver_uuid).map((d: any) => d.bolt_driver_uuid));
      const unique = (arr: any[], key: (x: any) => string) => {
        const m = new Map<string, any[]>();
        for (const x of arr) { const k = key(x); if (k) m.set(k, [...(m.get(k) || []), x]); }
        return m;
      };
      const byPhone = unique(bl, (x) => phoneKey(x.phone));
      const byMail = unique(bl, (x) => String(x.email || "").trim().toLowerCase());
      const byName = unique(bl, (x) => nameKey(x.name));
      let linked = 0;
      const results: any[] = [];
      for (const d of local) {
        if (d.bolt_driver_uuid) continue;
        const cands = [byPhone.get(phoneKey(d.phone)), byMail.get(String(d.email || "").trim().toLowerCase()), byName.get(nameKey(d.name))];
        let hit: any = null, how = "";
        for (const [i, c] of cands.entries()) {
          const free = (c || []).filter((x) => !taken.has(x.uuid));
          if (free.length === 1) { hit = free[0]; how = ["Telefon", "E-Mail", "Name"][i]; break; }
        }
        if (!hit) continue;
        const u = await admin.from("drivers").update({ bolt_driver_uuid: hit.uuid }).eq("id", d.id).is("bolt_driver_uuid", null);
        if (u.error) continue;
        taken.add(hit.uuid); linked++;
        results.push({ driver: d.name, bolt: hit.name, how });
      }
      return { linked, results, bolt_total: bl.length };
    }
    case "admin_online": {
      await requireAdmin(req);
      const cfg = await getCfg();
      if (!cfg.company_id) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
      const { list } = await onlineDrivers(cfg) as any;
      return {
        drivers: list.map((x: any) => ({
          uuid: x.uuid ?? x.driver_uuid, name: x.display_name || [x.first_name, x.last_name].filter(Boolean).join(" "),
          state: x.current_state?.code ?? null, order: shapeOrder(x.current_order),
        })),
      };
    }
    default:
      throw new BoltError("unknown_action");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let p: any = {};
  try { p = await req.json(); } catch { /* */ }
  try {
    return json(await handle(req, String(p.action || ""), p));
  } catch (e) {
    if (e instanceof BoltError) {
      if (e.detail) console.error(e.code, e.message, JSON.stringify(e.detail));
      return json({ error: e.code, message: e.message });
    }
    console.error(e);
    return json({ error: "server", message: (e as Error)?.message || String(e) });
  }
});
