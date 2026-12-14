// Bolt-Abrechnung einer Woche direkt über die Bolt Fleet API v1 (alter Schlüssel, getFleetOrders).
// Logik 1:1 aus der Floot-App „Yildiz Taxi · Filo Hesapları“ (boltFetch/boltSummary, am 31.08–06.09.2026 mit dem Portal abgeglichen):
// Woche Mo 00:00 bis Mo 00:00 (Wien), Zeitfilter price_review, Netto = Summe net_earnings,
// bar = ride_price der cash-Fahrten, business zählt nicht als bar. Rundung auf Cent pro Fahrer.
import { createClient } from "npm:@supabase/supabase-js@2";

const BOLT_TOKEN_URL = "https://oidc.bolt.eu/token";
const BOLT_V1 = "https://node.bolt.eu/fleet-integration-gateway/fleetIntegration/v1/";
const COMPANY_ID = 80287;

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const reply = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function caller(req: Request): Promise<"full" | "admin" | null> {
  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const { data } = await admin.from("app_secrets").select("value").eq("key", "cron_secret").maybeSingle();
    return data?.value && cron === data.value ? "full" : null;
  }
  const auth = req.headers.get("Authorization") || "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  if (jwt === SERVICE_KEY) return "full";
  try {
    const user = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data } = await user.rpc("is_admin");
    return data === true ? "admin" : null;
  } catch { return null; }
}

// ---------- Datum (Wien) ----------
function viennaOffsetMin(ms: number): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Vienna", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - Math.floor(ms / 1000) * 1000) / 60000;
}
function viennaMidnightSec(day: string): number {
  const [y, mo, d] = day.split("-").map(Number);
  const local = Date.UTC(y, mo - 1, d);
  let t = local - viennaOffsetMin(local) * 60000;
  t = local - viennaOffsetMin(t) * 60000;
  return Math.floor(t / 1000);
}
const addDays = (day: string, n: number) => { const t = new Date(day + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const viennaToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const monday = (day: string) => addDays(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));

// ---------- Bolt v1 ----------
async function json(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(45000) });
  const text = await r.text();
  if (!r.ok) throw new Error("BOLT_HTTP_" + r.status);
  if (text.length > 12000000) throw new Error("BOLT_RESPONSE_SIZE");
  try { return JSON.parse(text); } catch { throw new Error("BOLT_INVALID_JSON"); }
}
async function client() {
  const cfg = (await admin.rpc("bolt_v1_cfg_get")).data as any;
  if (!cfg?.client_id || !cfg?.client_secret) throw new Error("BOLT_NOT_CONNECTED");
  const auth = await json(BOLT_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.client_id, client_secret: cfg.client_secret, grant_type: "client_credentials", scope: "fleet-integration:api" }).toString() })
    .catch((e) => { throw new Error(String(e.message).startsWith("BOLT_HTTP_4") ? "BOLT_AUTH" : e.message); });
  if (typeof auth.access_token !== "string" || auth.token_type?.toLowerCase() !== "bearer") throw new Error("BOLT_AUTH_RESPONSE");
  const headers = { Authorization: "Bearer " + auth.access_token, "Content-Type": "application/json" };
  return async (path: string, body?: object) => {
    const d = await json(BOLT_V1 + path, { method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (d.code !== 0) throw new Error("BOLT_API_" + (Number.isInteger(d.code) ? d.code : "UNKNOWN"));
    return d.data;
  };
}

async function fetchWeek(week: string) {
  const start = viennaMidnightSec(week), endFull = viennaMidnightSec(addDays(week, 7));
  const now = Math.floor(Date.now() / 1000);
  if (start > now) throw new Error("BOLT_FUTURE");
  const end = Math.min(endFull, now);
  const api = await client();
  const companies = await api("getCompanies");
  const ids: number[] = companies?.company_ids || [];
  if (ids.length !== 1 || ids[0] !== COMPANY_ID) throw new Error("BOLT_COMPANY_REVIEW");
  const orders: any[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  for (let offset = 0; ;) {
    const page = await api("getFleetOrders", { company_id: COMPANY_ID, company_ids: [COMPANY_ID], limit: 1000, offset, start_ts: start, end_ts: end, time_range_filter_type: "price_review" });
    if (page?.company_id !== COMPANY_ID) throw new Error("BOLT_COMPANY_MISMATCH");
    const t = Number(page.total_orders);
    if (!Number.isInteger(t) || t < 0 || t > 100000) throw new Error("BOLT_TOTAL_INVALID");
    if (total !== undefined && total !== t) throw new Error("BOLT_TOTAL_CHANGED");
    total = t;
    const rows: any[] = Array.isArray(page.orders) ? page.orders : [];
    for (const r of rows) {
      if (seen.has(r.order_reference)) throw new Error("BOLT_DUPLICATE_ORDER");
      seen.add(r.order_reference); orders.push(r);
    }
    offset += rows.length;
    if (offset === total) break;
    if (offset > total || rows.length === 0) throw new Error("BOLT_INCOMPLETE");
  }
  return { orders, partial: endFull > now };
}

function units(v: number | null) {
  if (v === null || v === undefined || !Number.isFinite(v) || Math.abs(v) > 10000000) throw new Error("BOLT_MISSING_AMOUNT");
  const n = Math.round(v * 1000000);
  if (Math.abs(v * 1000000 - n) > 0.001 || !Number.isSafeInteger(n)) throw new Error("BOLT_PRECISION");
  return n;
}
const cents = (n: number) => Math.sign(n) * Math.round(Math.abs(n) / 10000);

function summarize(orders: any[]) {
  const groups = new Map<string, { name: string; net: number; cash: number }>(), names = new Map<string, string>();
  for (const o of orders) {
    const name = String(o.driver_name || "").trim(), key = o.driver_uuid || name;
    if (!name) throw new Error("BOLT_DRIVER_MISSING");
    if (names.has(name) && names.get(name) !== key) throw new Error("BOLT_DRIVER_AMBIGUOUS");
    names.set(name, key);
    const p = o.order_price || {};
    const net = units(p.net_earnings);
    // "business" = Bolt for Business (Firmen-/Plattformzahlung), keine vom Fahrer kassierte Barzahlung
    if (o.payment_method !== "cash" && o.payment_method !== "in_app" && o.payment_method !== "business") throw new Error("BOLT_PAYMENT_REVIEW");
    let cash = 0;
    if (o.payment_method === "cash") {
      if (p.cash_discount !== 0 || p.in_app_discount !== 0 || p.cancellation_fee !== 0 || p.tip !== 0 || p.booking_fee !== 0) throw new Error("BOLT_CASH_REVIEW");
      cash = units(p.ride_price);
      if (cash < 0) throw new Error("BOLT_REFUND_REVIEW");
    }
    const g = groups.get(key) || { name, net: 0, cash: 0 };
    g.net += net; g.cash += cash;
    if (!Number.isSafeInteger(g.net) || !Number.isSafeInteger(g.cash)) throw new Error("BOLT_SUM_LIMIT");
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => {
    const net = cents(g.net), cash = cents(g.cash);
    return { key, name: g.name, values: { net, cash, remaining: net - cash } };
  }).sort((a, b) => b.values.net - a.values.net);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const who = await caller(req);
    if (!who) return reply({ status: "error", error: "unauthorized" }, 401);
    let body: any = {};
    try { body = await req.json(); } catch { /* leer */ }

    // Schlüssel testen (nach dem Speichern in der App): Token + Firma
    if (body?.action === "test") {
      try {
        const api = await client();
        const c = await api("getCompanies");
        const ok = Array.isArray(c?.company_ids) && c.company_ids.includes(COMPANY_ID);
        await admin.rpc("bolt_v1_report", { p_ok: ok, p_error: ok ? null : "Firma 80287 nicht freigegeben" });
        return reply(ok ? { status: "success" } : { status: "error", error: "BOLT_COMPANY_REVIEW" });
      } catch (e) {
        const msg = (e as Error).message;
        await admin.rpc("bolt_v1_report", { p_ok: false, p_error: msg });
        return reply({ status: "error", error: msg });
      }
    }

    const week = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.week || "")) ? monday(String(body.week))
      : body?.lastWeek ? addDays(monday(viennaToday()), -7) : monday(viennaToday());
    const today = viennaToday();
    if (week > today) return reply({ status: "success", week, final: false, rows: [] });

    const { data: saved } = await admin.rpc("bolt_umsatz_get", { p_week: week });
    if (saved?.final && !body?.refresh) return reply({ status: "success", week, final: true, cached: true, asOf: saved.fetched_at, rows: saved.rows });

    try {
      const { orders, partial } = await fetchWeek(week);
      const rows = summarize(orders);
      // abgeschlossen ab Dienstag nach der Woche (Preisprüfungen am Montag)
      const final = !partial && today >= addDays(week, 8);
      await admin.rpc("bolt_umsatz_save", { p_week: week, p_final: final, p_rows: rows });
      await admin.rpc("bolt_v1_report", { p_ok: true, p_error: null });
      return reply({ status: "success", week, final, asOf: new Date().toISOString(), orders: orders.length,
        rows: rows.map(({ name, values }) => ({ name, values })) });
    } catch (e) {
      const msg = (e as Error).message || "error";
      console.error("bolt-umsatz", msg);
      if (msg !== "BOLT_NOT_CONNECTED") await admin.rpc("bolt_v1_report", { p_ok: false, p_error: msg });
      if (saved?.rows) return reply({ status: "stale", error: msg, week, final: !!saved.final, asOf: saved.fetched_at, rows: saved.rows });
      return reply({ status: "error", error: msg, week });
    }
  } catch (err) {
    console.error("bolt-umsatz", err);
    return reply({ status: "error", error: "server", message: (err as Error)?.message || String(err) });
  }
});
