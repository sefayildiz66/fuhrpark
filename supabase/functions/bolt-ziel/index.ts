// YILDIZ TAXI – Bolt-Ziel
// Zeigt Fahrern Abholort und Ziel ihres aktuellen Bolt-Auftrags (Bolt Fleet API v2, Ersatz: v1).
// Zugangsdaten liegen in fuhrpark_private.bolt_config und verlassen den Server nie.
import { createClient } from "npm:@supabase/supabase-js@2";

const BOLT_TOKEN_URL = "https://oidc.bolt.eu/token";
const BOLT_API = "https://node.bolt.eu/fleet-integration-gateway-v2/fleetIntegration/v2";
const BOLT_API_V1 = "https://node.bolt.eu/fleet-integration-gateway/fleetIntegration/v1";
const ONLINE_CACHE_MS = 3500;
const NAMES_TTL_MS = 30 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  api_version?: string | null; v1_states?: Record<string, any> | null; v1_until?: number | null;
  names_cache?: any[] | null; names_at?: string | null;
  refresh_key?: string | null; live?: any; live_at?: string | null;
  firm_id?: string;
};
// Jede Firma hat ihre eigene Zeile in bolt_config; ohne firm = Hauptfirma
async function getCfg(firm?: string): Promise<Cfg> {
  const { data, error } = await admin.rpc("bolt_cfg_get", { p_firm: firm ?? null });
  if (error) throw error;
  if (!data) throw new BoltError("not_configured", "Firma nicht gefunden");
  return data as Cfg;
}
async function setCfg(cfg: Cfg, p: Record<string, unknown>) {
  if (!cfg.firm_id) throw new Error("firm_id fehlt");
  const { error } = await admin.rpc("bolt_cfg_set", { p, p_firm: cfg.firm_id });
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
  await setCfg(cfg, { access_token: t.token, token_expires_at: t.expires });
  cfg.access_token = t.token; cfg.token_expires_at = t.expires;
  return t.token;
}

async function bolt(cfg: Cfg, path: string, body?: Record<string, unknown>, retried = false, tries = 0): Promise<any> {
  const tk = await token(cfg, retried);
  const r = await fetch(`${BOLT_API}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 429) {
    if (tries < 2) { await sleep(1500 * (tries + 1)); return bolt(cfg, path, body, retried, tries + 1); }
    throw new BoltError("rate_limit", "Bolt: zu viele Anfragen – bitte kurz warten");
  }
  const t = await r.text();
  let j: any = null; try { j = JSON.parse(t); } catch { /* */ }
  if ((r.status === 401 || j?.code === 498811 || j?.code === 503) && !retried) return bolt(cfg, path, body, true);
  if (!r.ok || !j || j.code !== 0) {
    throw new BoltError("bolt_api", `Bolt-Fehler ${j?.code ?? r.status}: ${j?.message ?? ""}`.trim(), { status: r.status, body: t.slice(0, 500) });
  }
  return j.data;
}

// Alte Schnittstelle (v1) – für Schlüssel, die nur dafür freigeschaltet sind
async function boltV1(cfg: Cfg, path: string, body?: Record<string, unknown>, retried = false, tries = 0): Promise<any> {
  const tk = await token(cfg, retried);
  const r = await fetch(`${BOLT_API_V1}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 429) {
    if (tries < 2) { await sleep(1500 * (tries + 1)); return boltV1(cfg, path, body, retried, tries + 1); }
    throw new BoltError("rate_limit", "Bolt: zu viele Anfragen – bitte kurz warten");
  }
  const t = await r.text();
  let j: any = null; try { j = JSON.parse(t); } catch { /* */ }
  if ((r.status === 401 || j?.code === 503) && !retried) return boltV1(cfg, path, body, true);
  if (!r.ok || !j || j.code !== 0) {
    throw new BoltError("bolt_api", `Bolt-Fehler ${j?.code ?? r.status}: ${j?.message ?? ""}`.trim(), { status: r.status, body: t.slice(0, 500) });
  }
  return j.data;
}
const V1_STATE: Record<string, string> = { waiting_orders: "waiting", has_order: "on_ride", busy: "on_ride", inactive: "offline" };
const toSec = (n: any) => { const x = Number(n); return x > 1e12 ? Math.floor(x / 1000) : Math.floor(x); };

async function onlineV1(cfg: Cfg) {
  const now = Math.floor(Date.now() / 1000);
  const states: Record<string, any> = { ...(cfg.v1_states || {}) };
  const until = cfg.v1_until ? Number(cfg.v1_until) : 0;
  let start = until && now - until < 6 * 3600 ? until - 120 : now - 6 * 3600;
  const rows: any[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      rows.length = 0;
      for (let offset = 0, page = 0; page < 20; page++) {
        const d = await boltV1(cfg, "getFleetStateLogs", { company_id: cfg.company_id, offset, limit: 1000, start_ts: start, end_ts: now });
        const list = pickList(d, "state_logs", "rows");
        rows.push(...list);
        offset += list.length;
        if (list.length < 1000) break;
      }
      break;
    } catch (e) {
      if (attempt === 0 && e instanceof BoltError && /49880[56]/.test(e.message)) { start = now - 3600; continue; }
      throw e;
    }
  }
  for (const r of rows) {
    const k = r.driver_uuid; if (!k) continue;
    const c = toSec(r.created);
    if (!states[k] || c >= states[k].created) {
      states[k] = { created: c, state: r.state, lat: r.lat ?? null, lng: r.lng ?? null, order: r.active_order ?? null };
    }
  }
  for (const k of Object.keys(states)) if (!k.startsWith("__") && states[k].created < now - 24 * 3600) delete states[k];
  // Preise der laufenden Aufträge (getFleetOrders), höchstens alle 15 Sekunden abfragen
  const prices: Record<string, any> = { ...(states.__prices || {}) };
  const activeRefs = Object.entries(states).filter(([k, v]) => !k.startsWith("__") && v.state !== "inactive" && v.order?.order_reference).map(([, v]) => v.order.order_reference);
  const missing = activeRefs.some((r) => !prices[r] || prices[r].amount == null);
  if (activeRefs.length && (missing && now - (states.__prices_at || 0) >= 15)) {
    try {
      for (let offset = 0, page = 0; page < 5; page++) {
        const d = await boltV1(cfg, "getFleetOrders", { company_id: cfg.company_id, company_ids: [cfg.company_id], limit: 1000, offset, start_ts: now - 3 * 3600, end_ts: now });
        const rows = pickList(d, "orders");
        for (const o of rows) if (o.order_reference) prices[o.order_reference] = { amount: o.order_price?.ride_price ?? null, currency: "EUR", status: o.order_status ?? null };
        offset += rows.length;
        if (rows.length < 1000) break;
      }
    } catch (e) { console.error("prices", (e as Error).message); }
    states.__prices_at = now;
  }
  for (const r of Object.keys(prices)) if (!activeRefs.includes(r)) delete prices[r];
  states.__prices = prices;
  const list = Object.entries(states).filter(([k, v]) => !k.startsWith("__") && v.state && v.state !== "inactive").map(([k, v]) => ({
    uuid: k,
    current_state: { code: V1_STATE[v.state] || v.state, changed_at: new Date(v.created * 1000).toISOString() },
    current_location: v.lat != null ? { lat: v.lat, lng: v.lng } : null,
    current_order: v.order && (v.order.pickup_address || v.order.destination_address || v.order.order_reference) ? {
      order_reference: v.order.order_reference ?? String(v.order.order_id ?? ""),
      state: v.state === "busy" ? "v1_busy" : "v1_has_order",
      price: v.order.order_reference && prices[v.order.order_reference]?.amount != null ? { amount: prices[v.order.order_reference].amount, currency: "EUR" } : null,
      stops: [
        { type: "pickup", address: v.order.pickup_address ?? null },
        ...(v.order.destination_address ? [{ type: "dropoff", address: v.order.destination_address }] : []),
      ],
    } : null,
  }));
  const at = new Date().toISOString();
  await setCfg(cfg, { v1_states: states, v1_until: now, online_cache: list, online_cached_at: at });
  return { list, at };
}

const pickList = (d: any, ...keys: string[]) => {
  for (const k of keys) if (Array.isArray(d?.[k])) return d[k];
  return Array.isArray(d) ? d : [];
};

async function onlineDrivers(cfg: Cfg) {
  const age = cfg.online_cached_at ? Date.now() - new Date(cfg.online_cached_at).getTime() : Infinity;
  if (cfg.online_cache && age < ONLINE_CACHE_MS) return { list: cfg.online_cache as any[], at: cfg.online_cached_at };
  try {
    if (cfg.api_version === "v1") return await onlineV1(cfg);
    const d = await bolt(cfg, "getOnlineDrivers", { company_id: cfg.company_id });
    const list = pickList(d, "drivers", "online_drivers", "rows");
    const at = new Date().toISOString();
    await setCfg(cfg, { online_cache: list, online_cached_at: at });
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
const fold = (s: unknown) => String(s ?? "").toLocaleUpperCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/İ/g, "I").replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
const nameKey = (s: unknown) => fold(s).split(" ").filter(Boolean).sort().join(" ");

// Fahrerverzeichnis von Bolt, 30 Minuten zwischengespeichert (schont das Bolt-Anfragelimit)
async function boltDriverList(cfg: Cfg, maxAgeMs = NAMES_TTL_MS) {
  const age = cfg.names_at ? Date.now() - new Date(cfg.names_at).getTime() : Infinity;
  if (Array.isArray(cfg.names_cache) && cfg.names_cache.length && age < maxAgeMs) return cfg.names_cache;
  const out: any[] = [];
  if (cfg.api_version === "v1") {
    // v1: max. 31 Tage pro Abfrage → aktive Fahrer der letzten 30 Tage + Namen aus den Aufträgen
    const now = Math.floor(Date.now() / 1000);
    const seen = new Set<string>();
    for (let offset = 0; offset < 5000; offset += 1000) {
      const d = await boltV1(cfg, "getDrivers", { company_id: cfg.company_id, limit: 1000, offset, start_ts: now - 30 * 86400, end_ts: now });
      const rows = pickList(d, "drivers", "rows");
      for (const r of rows) { const u = r.driver_uuid ?? r.uuid; if (u && !seen.has(u)) { seen.add(u); out.push(r); } }
      if (rows.length < 1000) break;
    }
    try {
      for (const [u, n] of Object.entries(await namesFromOrders(cfg, 30))) if (!seen.has(u)) { seen.add(u); out.push({ driver_uuid: u, display_name: n }); }
    } catch (e) { console.error("orders names", (e as Error).message); }
  } else {
    for (let offset = 0; offset < 5000; offset += 1000) {
      const d = await bolt(cfg, "getDrivers", { company_id: cfg.company_id, limit: 1000, offset });
      const rows = pickList(d, "drivers", "rows");
      out.push(...rows);
      if (rows.length < 1000) break;
    }
  }
  const list = out.map((x: any) => ({
    uuid: x.uuid ?? x.driver_uuid,
    name: x.display_name || [x.first_name, x.last_name].filter(Boolean).join(" "),
    first_name: x.first_name ?? null, last_name: x.last_name ?? null,
    phone: x.phone ?? null, email: x.email ?? null, status: x.status ?? x.state ?? null,
  })).filter((x: any) => x.uuid);
  const at = new Date().toISOString();
  await setCfg(cfg, { names_cache: list, names_at: at });
  cfg.names_cache = list; cfg.names_at = at;
  return list;
}

// Namen aus den Aufträgen der letzten Tage (v1: getFleetOrders enthält driver_uuid + driver_name)
async function namesFromOrders(cfg: Cfg, days: number) {
  const now = Math.floor(Date.now() / 1000), names: Record<string, string> = {};
  for (let offset = 0, page = 0; page < 10; page++) {
    const d = await boltV1(cfg, "getFleetOrders", { company_id: cfg.company_id, company_ids: [cfg.company_id], limit: 1000, offset, start_ts: now - days * 86400, end_ts: now });
    const rows = pickList(d, "orders");
    for (const o of rows) if (o.driver_uuid && o.driver_name) names[o.driver_uuid] = o.driver_name;
    offset += rows.length;
    if (rows.length < 1000) break;
  }
  return names;
}

// ---------- Admin-Prüfung ----------
// Angemeldeter Chef einer aktiven Firma -> Firmen-ID
async function requireFirm(req: Request): Promise<string> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw new BoltError("not_admin");
  const user = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data, error } = await user.rpc("my_firm");
  if (error || typeof data !== "string" || !data) throw new BoltError("not_admin");
  return data;
}

// ---------- Aktionen ----------
async function handle(req: Request, a: string, p: any) {
  switch (a) {
    // ===== Fahrer-App =====
    case "login": {
      const { data, error } = await admin.rpc("ziel_login", { p_pin: String(p.pin ?? ""), p_code: p.code ? String(p.code) : null });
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
        name: s.name, at, stale: !!stale, api: cfg.api_version || "v2",
        online: !!me,
        state: me?.current_state?.code ?? null,
        state_since: me?.current_state?.changed_at ?? null,
        order: shapeOrder(me?.current_order),
      };
    }

    // ===== Fuhrpark-App (nur Chef) =====
    // Von der Datenbank angestoßen (bolt_kick): Live-Stand für alle Apps neu holen
    case "refresh": {
      const cfg = await getCfg(p.firm ? String(p.firm) : undefined);
      if (!cfg.refresh_key || p.key !== cfg.refresh_key) return { error: "forbidden" };
      if (!cfg.client_id || !cfg.company_id) return { error: "not_configured" };
      cfg.online_cached_at = null;
      const { list } = await onlineDrivers(cfg) as any;
      const names: Record<string, string> = {};
      try { for (const b of await boltDriverList(cfg)) names[b.uuid] = b.name; } catch (e) { console.error("names", (e as Error).message); }
      const { data: loc } = await admin.from("drivers").select("name,bolt_driver_uuid").eq("firm_id", cfg.firm_id!).not("bolt_driver_uuid", "is", null);
      for (const l of loc || []) names[l.bolt_driver_uuid] = l.name;
      const live = list.map((x: any) => {
        const uuid = x.uuid ?? x.driver_uuid;
        return {
          uuid, name: names[uuid] || x.display_name || [x.first_name, x.last_name].filter(Boolean).join(" ") || "Unbekannter Fahrer",
          state: x.current_state?.code ?? null, since: x.current_state?.changed_at ?? null, order: shapeOrder(x.current_order),
        };
      });
      await setCfg(cfg, { live, live_at: new Date().toISOString() });
      return { ok: true, n: live.length };
    }

    case "admin_config": {
      const firm = await requireFirm(req);
      const cid = String(p.client_id ?? "").trim(), secret = String(p.client_secret ?? "").trim();
      if (!cid || !secret) throw new BoltError("missing", "Client-ID und Secret ausfüllen");
      const t = await fetchToken(cid, secret);
      const cfg: Cfg = { client_id: cid, client_secret: secret, company_id: null, company_name: null, access_token: t.token, token_expires_at: t.expires, online_cache: null, online_cached_at: null, firm_id: firm };
      let d: any;
      try {
        d = await bolt(cfg, "getCompanies");
      } catch (e) {
        if (!(e instanceof BoltError && /498811/.test(e.message))) throw e;
        let c1: any = null;
        try { c1 = await boltV1(cfg, "getCompanies"); } catch (e1) { console.error("v1 getCompanies failed", (e1 as Error).message, JSON.stringify((e1 as any).detail ?? "")); }
        const ids: number[] = Array.isArray(c1?.company_ids) ? c1.company_ids : [];
        if (!ids.length) throw new BoltError("key_inactive", "Bolt kennt diesen API-Schlüssel nicht oder er ist nicht aktiv. Bitte im Bolt Fleet-Portal prüfen (evtl. ein paar Minuten nach dem Erneuern warten) oder Bolt bitten, ihn für die Fleet API freizuschalten.");
        const cid1 = p.company_id && ids.includes(Number(p.company_id)) ? Number(p.company_id) : ids[0];
        let name: string | null = null;
        try {
          const nowS = Math.floor(Date.now() / 1000);
          const o = await boltV1(cfg, "getFleetOrders", { company_id: cid1, company_ids: [cid1], limit: 1, offset: 0, start_ts: nowS - 30 * 86400, end_ts: nowS });
          name = o?.company_name ?? null;
        } catch { /* optional */ }
        cfg.api_version = "v1"; cfg.company_id = cid1;
        try { await onlineV1(cfg); } catch (e2) {
          throw new BoltError("v1_no_live", "Dein Bolt-Schlüssel funktioniert nur für die alte Schnittstelle und hat keinen Zugriff auf die Live-Fahrerdaten. Bitte Bolt bitten, die Fleet API 2.0 (getOnlineDrivers) freizuschalten. (" + (e2 as Error).message + ")");
        }
        await setCfg(cfg, {
          client_id: cid, client_secret: secret, access_token: cfg.access_token, token_expires_at: cfg.token_expires_at,
          company_id: cid1, company_name: name || `Firma ${cid1}`, api_version: "v1", online_cache: null, online_cached_at: null, v1_states: null, v1_until: null, names_cache: null, names_at: null,
        });
        return { ok: true, company_id: cid1, company_name: name, api_version: "v1" };
      }
      const comps = pickList(d, "companies");
      const want = p.company_id ? comps.find((c: any) => String(c.company_id) === String(p.company_id)) : null;
      const c = want || comps.find((c: any) => c.status_code === "active") || comps[0];
      if (!c) throw new BoltError("no_company", "Dieser Zugang hat keine Firma bei Bolt");
      await setCfg(cfg, {
        client_id: cid, client_secret: secret, access_token: t.token, token_expires_at: t.expires,
        company_id: c.company_id, company_name: c.legal_name || `Firma ${c.company_id}`, api_version: "v2", online_cache: null, online_cached_at: null, names_cache: null, names_at: null,
      });
      return { ok: true, company_id: c.company_id, company_name: c.legal_name, api_version: "v2", companies: comps.map((x: any) => ({ id: x.company_id, name: x.legal_name, city: x.city_name, status: x.status_code })) };
    }
    case "admin_drivers": {
      const cfg = await getCfg(await requireFirm(req));
      if (!cfg.company_id) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
      return { drivers: await boltDriverList(cfg) };
    }
    case "admin_match": {
      const cfg = await getCfg(await requireFirm(req));
      if (!cfg.company_id) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
      const bl = await boltDriverList(cfg, 5 * 60 * 1000);
      const { data: local, error } = await admin.from("drivers").select("id,name,phone,email,bolt_driver_uuid").eq("firm_id", cfg.firm_id!);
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
        const u = await admin.from("drivers").update({ bolt_driver_uuid: hit.uuid }).eq("id", d.id).eq("firm_id", cfg.firm_id!).is("bolt_driver_uuid", null);
        if (u.error) continue;
        taken.add(hit.uuid); linked++;
        results.push({ driver: d.name, bolt: hit.name, how });
      }
      return { linked, results, bolt_total: bl.length };
    }
    case "admin_online": {
      const cfg = await getCfg(await requireFirm(req));
      if (!cfg.company_id) throw new BoltError("not_configured", "Bolt-Zugang ist noch nicht eingerichtet");
      const { list } = await onlineDrivers(cfg) as any;
      const names: Record<string, string> = {};
      try { for (const b of await boltDriverList(cfg)) names[b.uuid] = b.name; } catch (e) { console.error("names", (e as Error).message); }
      const { data: loc } = await admin.from("drivers").select("name,bolt_driver_uuid").eq("firm_id", cfg.firm_id!).not("bolt_driver_uuid", "is", null);
      for (const l of loc || []) names[l.bolt_driver_uuid] = l.name;
      return {
        drivers: list.map((x: any) => ({
          uuid: x.uuid ?? x.driver_uuid, name: x.display_name || [x.first_name, x.last_name].filter(Boolean).join(" ") || names[x.uuid ?? x.driver_uuid] || "Unbekannter Fahrer",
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
