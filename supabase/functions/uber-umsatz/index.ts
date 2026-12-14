// Uber-Umsätze einer Woche direkt aus dem Uber Fleet Hub (gleiches Cookie wie Uber-Ziel).
// Pro Fahrer nur Umsatz (Gesamtumsätze) und Netto (Nettoumsätze), in Cent.
// Abgeschlossene Wochen werden gespeichert und danach ohne Uber-Abruf geliefert.
import { createClient } from "npm:@supabase/supabase-js@2";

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

// Nur der Chef (Fuhrpark-App) oder der wöchentliche Cron-Job
async function allowed(req: Request): Promise<boolean> {
  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const { data } = await admin.from("app_secrets").select("value").eq("key", "cron_secret").maybeSingle();
    return !!data?.value && cron === data.value;
  }
  const auth = req.headers.get("Authorization") || "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  if (!jwt) return false;
  if (jwt === SERVICE_KEY) return true;
  try {
    const user = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data } = await user.rpc("is_admin");
    return data === true;
  } catch { return false; }
}

async function getCookie(): Promise<string | null> {
  const { data } = await admin.rpc("uber_cfg_get");
  if (typeof data === "string" && data) return data;
  return Deno.env.get("UBER_COOKIE") || null;
}
async function orgId(): Promise<string> {
  const { data } = await admin.from("app_secrets").select("value").eq("key", "uber_org_id").maybeSingle();
  return data?.value || "";
}

// Wiener Ortszeit -> UTC-Millisekunden (Sommer-/Winterzeit richtig)
function viennaOffsetMin(ms: number): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Vienna", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - Math.floor(ms / 1000) * 1000) / 60000;
}
function viennaToUtc(day: string, h: number, m: number): number {
  const [y, mo, d] = day.split("-").map(Number);
  const local = Date.UTC(y, mo - 1, d, h, m);
  let t = local - viennaOffsetMin(local) * 60000;
  t = local - viennaOffsetMin(t) * 60000;
  return t;
}
const addDays = (day: string, n: number) => {
  const t = new Date(day + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const viennaToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const monday = (day: string) => addDays(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));

// Uber-Abrechnungsfenster: Montag 04:02 bis Montag 04:02 (Wien)
const WINDOW_H = 4, WINDOW_M = 2;

const M = "amount { amountE5 currencyCode }";
const QUERY = `query getEarnerBreakdownsV2($supplierUuid: ID!, $timeRange: OneOfTimeRange__Input, $driverListOrPageOptions: DriverListOrPagination, $driverList: [ID!], $pageOptions: PaginationOption__Input, $locale: String, $excludeAdjustmentItems: Boolean) {
  getEarnerBreakdownsV2(supplierUuid: $supplierUuid, timeRange: $timeRange, driverList: $driverList, pageOptions: $pageOptions, driverListOrPageOptions: $driverListOrPageOptions, locale: $locale, excludeAdjustmentItems: $excludeAdjustmentItems) {
    earnerEarningsBreakdowns { earnerUuid earnerMetadata { name } netOutstanding { amountE5 currencyCode } earnings { categoryName ${M} } }
    pageInfo { nextPageToken }
  }
}`;
const cents = (e5: unknown) => Math.round(Number(e5 || 0) / 1000);

type Row = { id: string; name: string; revenue: number; net: number };

async function fetchUber(cookie: string, org: string, startMs: number, endMs: number): Promise<Row[]> {
  const rows: Row[] = [];
  let token = "";
  for (let page = 0; page < 30; page++) {
    const res = await fetch("https://fleethub.uber.com/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Cookie": cookie,
        "x-csrf-token": "x",
        "Origin": "https://fleethub.uber.com",
        "Referer": `https://fleethub.uber.com/orgs/${org}/earnings`,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        operationName: "getEarnerBreakdownsV2",
        query: QUERY,
        variables: {
          supplierUuid: org,
          timeRange: { unixMilliOrDate: "Unix_Time_Range", startTimeUnixMillis: String(startMs), endTimeUnixMillis: String(endMs) },
          driverListOrPageOptions: "Page_Options",
          pageOptions: { pageSize: 10, pageToken: token },
          driverList: null,
          excludeAdjustmentItems: true,
        },
      }),
    });
    const text = await res.text();
    let j: any = null;
    try { j = JSON.parse(text); } catch { /* HTML = meist Login-Seite */ }
    if (res.status === 401 || res.status === 403 || !j) throw new Error("uber_auth");
    if (j.errors?.length || !j.data?.getEarnerBreakdownsV2) {
      const msg = String(j.errors?.[0]?.message || "");
      console.error("uber-umsatz", res.status, msg.slice(0, 300));
      throw new Error(/auth|login|unauth|session/i.test(msg) ? "uber_auth" : "uber_api");
    }
    const d = j.data.getEarnerBreakdownsV2;
    for (const e of d.earnerEarningsBreakdowns || []) {
      const revenue = cents(e?.earnings?.amount?.amountE5);
      const net = cents(e?.netOutstanding?.amountE5);
      if (revenue === 0 && net === 0) continue;
      rows.push({ id: String(e.earnerUuid), name: String(e?.earnerMetadata?.name || "").trim(), revenue, net });
    }
    token = d.pageInfo?.nextPageToken || "";
    if (!token) break;
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, "de"));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (!(await allowed(req))) return reply({ status: "error", error: "unauthorized" }, 401);
    let body: any = {};
    try { body = await req.json(); } catch { /* leer */ }

    // Woche = Montag (Wien). Cron schickt lastWeek: true
    const week = body?.lastWeek ? addDays(monday(viennaToday()), -7)
      : /^\d{4}-\d{2}-\d{2}$/.test(String(body?.week || "")) ? monday(String(body.week)) : monday(viennaToday());
    const startMs = viennaToUtc(week, WINDOW_H, WINDOW_M);
    const endMs = viennaToUtc(addDays(week, 7), WINDOW_H, WINDOW_M);
    const now = Date.now();
    const range = { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() };

    if (startMs > now) return reply({ status: "success", week, final: false, rows: [], ...range });

    const { data: saved } = await admin.rpc("uber_umsatz_get", { p_week: week });
    if (saved?.final && !body?.refresh) {
      return reply({ status: "success", week, final: true, cached: true, asOf: saved.fetched_at, rows: saved.rows, ...range });
    }

    const cookie = await getCookie();
    const org = await orgId();
    try {
      if (!cookie || !org) throw new Error("uber_auth");
      const rows = await fetchUber(cookie, org, startMs, Math.min(endMs, now));
      // Erst eine Stunde nach Fensterende gilt die Woche als abgeschlossen
      const final = now > endMs + 60 * 60 * 1000;
      const { error } = await admin.rpc("uber_umsatz_save", { p_week: week, p_final: final, p_rows: rows });
      if (error) console.error("uber_umsatz_save", error.message);
      return reply({ status: "success", week, final, asOf: new Date().toISOString(),
        rows: rows.map(({ name, revenue, net }) => ({ name, revenue, net })), ...range });
    } catch (e) {
      const err = (e as Error).message === "uber_auth" ? "uber_auth" : "uber_api";
      // Uber nicht erreichbar: zuletzt gespeicherten Stand liefern, falls vorhanden
      if (saved?.rows) return reply({ status: "stale", error: err, week, final: !!saved.final, asOf: saved.fetched_at, rows: saved.rows, ...range });
      return reply({ status: "error", error: err, week });
    }
  } catch (err) {
    console.error("uber-umsatz", err);
    return reply({ status: "error", error: "server", message: (err as Error)?.message || String(err) });
  }
});
