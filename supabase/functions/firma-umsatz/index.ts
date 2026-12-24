// Zielradar – Wochenumsätze für die Abrechnung einer Kundenfirma (Uber und Bolt, pro Fahrer, in Cent).
// Jeder Chef bekommt nur die Zahlen seiner eigenen Firma, und nur wenn der Betreiber die Abrechnung freigeschaltet hat.
// Zugangsdaten verlassen den Server nie. Gespeichert werden nur Wochensummen, keine Fahrten.
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });
const BOLT_TOKEN = "https://oidc.bolt.eu/token";
const BOLT_API = "https://node.bolt.eu/fleet-integration-gateway-v2/fleetIntegration/v2";
const UBER_API = "https://fleethub.uber.com/graphql";
const PROVISION = 18; // Bolt, fix
const FRISCH_MS = 5 * 60 * 1000, NEU_MS = 45 * 1000, FERTIG_MS = 36 * 3600 * 1000;

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret" };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Err extends Error {}

// ---------- Wer fragt? ----------
async function wer(req: Request, body: any): Promise<{ firm: string; intern: boolean } | null> {
  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const { data } = await admin.from("app_secrets").select("value").eq("key", "cron_secret").maybeSingle();
    return data?.value && cron === data.value && body?.firm ? { firm: String(body.firm), intern: true } : null;
  }
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S/i.test(auth)) return null;
  const user = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data } = await user.rpc("my_firm_abrechnung");
  return typeof data === "string" && data ? { firm: data, intern: false } : null;
}

// ---------- Wien ----------
function offset(ms: number): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Vienna", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - Math.floor(ms / 1000) * 1000;
}
function utc(day: string, h: number, m: number): number {
  const [y, mo, d] = day.split("-").map(Number), l = Date.UTC(y, mo - 1, d, h, m);
  return l - offset(l - offset(l));
}
const plusTage = (day: string, n: number) => { const t = new Date(day + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const montag = (day: string) => plusTage(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));
const heute = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date());

// ---------- Uber (Woche: Montag 04:02 bis Montag 04:02) ----------
const N = "categoryName amount { amountE5 }";
const T = `{ ${N} children { ${N} children { ${N} children { ${N} } } } }`;
const QUERY = `query getEarnerBreakdownsV2($supplierUuid: ID!, $timeRange: OneOfTimeRange__Input, $driverListOrPageOptions: DriverListOrPagination, $driverList: [ID!], $pageOptions: PaginationOption__Input, $locale: String, $excludeAdjustmentItems: Boolean) {
  getEarnerBreakdownsV2(supplierUuid: $supplierUuid, timeRange: $timeRange, driverList: $driverList, pageOptions: $pageOptions, driverListOrPageOptions: $driverListOrPageOptions, locale: $locale, excludeAdjustmentItems: $excludeAdjustmentItems) {
    earnerEarningsBreakdowns { earnerUuid earnerMetadata { name } netOutstanding { amountE5 } earnings { ${N} } reimbursements ${T} payouts ${T} }
    pageInfo { nextPageToken }
  }
}`;
const cents = (e5: unknown) => Math.round(Number(e5 || 0) / 1000);
const blaetter = (n: any): any[] => !n ? [] : n.children?.length ? n.children.flatMap(blaetter) : [n];
const summe = (n: any, re: RegExp) => blaetter(n).filter((b) => re.test(String(b.categoryName))).reduce((a, b) => a + Number(b.amount?.amountE5 || 0), 0);

async function uber(firm: string, week: string) {
  const { data: z, error } = await admin.rpc("uber_access", { p_firm: firm });
  if (error) throw error;
  const cookie = z?.cookie || (z?.main === true ? Deno.env.get("UBER_COOKIE") : null), org = z?.org;
  if (!cookie || !org) throw new Err("nicht_verbunden");
  const start = utc(week, 4, 2), end = Math.min(utc(plusTage(week, 7), 4, 2), Date.now()), rows: any[] = [];
  let token = "";
  for (let page = 0; page < 40; page++) {
    const res = await fetch(UBER_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cookie": cookie, "x-csrf-token": "x", "Origin": "https://fleethub.uber.com", "Referer": `https://fleethub.uber.com/orgs/${org}/earnings`,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" },
      body: JSON.stringify({ operationName: "getEarnerBreakdownsV2", query: QUERY, variables: { supplierUuid: org,
        timeRange: { unixMilliOrDate: "Unix_Time_Range", startTimeUnixMillis: String(start), endTimeUnixMillis: String(end) },
        driverListOrPageOptions: "Page_Options", pageOptions: { pageSize: 10, pageToken: token }, driverList: null, excludeAdjustmentItems: true } }),
      signal: AbortSignal.timeout(25000),
    });
    const j = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403 || !j) throw new Err("abgelaufen");
    const d = j.data?.getEarnerBreakdownsV2, msg = String(j.errors?.[0]?.message || "");
    if (j.errors?.length || !d) { console.error("uber", res.status, msg.slice(0, 200)); throw new Err(/auth|login|session/i.test(msg) ? "abgelaufen" : "nicht_erreichbar"); }
    for (const e of d.earnerEarningsBreakdowns || []) {
      const netto = cents(e.earnings?.amount?.amountE5), net = cents(e.netOutstanding?.amountE5);
      const bar = -cents(summe(e.payouts, /cash_collected/)), maut = cents(summe(e.reimbursements, /parking|toll|airport/i));
      if (!netto && !net && !bar && !maut) continue;
      // sonst = andere Erstattungen und Abzüge von Uber, damit das Ergebnis genau dem von Uber entspricht
      rows.push({ id: String(e.earnerUuid), name: String(e.earnerMetadata?.name || "").trim(), netto, bar, maut, sonst: net - (netto - bar + maut) });
    }
    token = d.pageInfo?.nextPageToken || "";
    if (!token) break;
  }
  return rows;
}

// ---------- Bolt (Woche: Montag 0 Uhr bis Sonntag 24 Uhr, nach Fahrtende) ----------
async function boltToken(cfg: any, neu = false): Promise<string> {
  if (!neu && cfg.access_token && cfg.token_expires_at && new Date(cfg.token_expires_at).getTime() > Date.now()) return cfg.access_token;
  const r = await fetch(BOLT_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.client_id, client_secret: cfg.client_secret, grant_type: "client_credentials", scope: "fleet-integration:api" }) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.access_token) throw new Err("abgelaufen");
  cfg.access_token = j.access_token;
  await admin.rpc("bolt_cfg_set", { p: { access_token: j.access_token, token_expires_at: new Date(Date.now() + ((Number(j.expires_in) || 600) - 60) * 1000).toISOString() }, p_firm: cfg.firm_id });
  return cfg.access_token;
}
async function boltPost(cfg: any, path: string, body: unknown): Promise<any> {
  let neu = false;
  for (let i = 0; i < 6; i++) {
    const tk = await boltToken(cfg, neu); neu = false;
    const r = await fetch(`${BOLT_API}/${path}`, { method: "POST", headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
    if (r.status === 429) { await sleep(1500 * (i + 1)); continue; }
    const j = await r.json().catch(() => null);
    if ((r.status === 401 || j?.code === 498811 || j?.code === 503) && i === 0) { neu = true; continue; }
    if (!r.ok || j?.code !== 0) { console.error("bolt", r.status, j?.code, String(j?.message || "").slice(0, 200)); throw new Err("nicht_erreichbar"); }
    return j.data;
  }
  throw new Err("nicht_erreichbar");
}
async function bolt(firm: string, week: string) {
  const { data: cfg, error } = await admin.rpc("bolt_cfg_get", { p_firm: firm });
  if (error) throw error;
  if (!cfg?.client_id || !cfg.client_secret || !cfg.company_id) throw new Err("nicht_verbunden");
  const start = utc(week, 0, 0), end = utc(plusTage(week, 7), 0, 0), iso = (ms: number) => new Date(ms).toISOString().slice(0, 19) + "Z"; // Bolt nimmt keine Millisekunden
  const fahrer = new Map<string, any>(), gesehen = new Set<string>();
  // Einen Tag davor beginnen: Fahrten über Mitternacht zählen zu dem Tag, an dem sie enden
  for (let offset = 0; offset < 50000; offset += 1000) {
    const d = await boltPost(cfg, "getRideHistory", { company_id: cfg.company_id, start_datetime: iso(start - 864e5), end_datetime: iso(Math.min(end + 864e5, Date.now())), limit: 1000, offset });
    const list = d?.orders || [];
    for (const o of list) {
      const t = Date.parse(o.finished_datetime || ""), u = o.driver?.uuid;
      if (!u || !(t >= start && t < end) || gesehen.has(o.order_reference)) continue;
      gesehen.add(o.order_reference);
      const c = (x: unknown) => Math.round(Number(x || 0) * 100), p = o.price || {};
      // Bolt nennt auch bei abgelehnten und stornierten Fahrten einen Preis: Geld gibt es nur für beendete Fahrten und Stornogebühren
      const fertig = o.status === "finished", preis = fertig ? c(p.total) : c(p.cancellation_fee), maut = fertig ? c(p.toll_fee) : 0, tip = c(p.tip);
      if (!preis && !tip) continue;
      const f = fahrer.get(u) || { id: u, name: o.driver.display_name || [o.driver.first_name, o.driver.last_name].filter(Boolean).join(" "), fahrten: 0, fahrpreis: 0, bar: 0, maut: 0, tip: 0 };
      if (fertig) f.fahrten++;
      f.fahrpreis += preis; f.maut += maut; f.tip += tip;
      if (o.payment_method === "cash") f.bar += preis;
      fahrer.set(u, f);
    }
    if (list.length < 1000) break;
  }
  return [...fahrer.values()].map((f) => ({ ...f, netto: Math.round((f.fahrpreis - f.maut) * (100 - PROVISION) / 100) + f.maut + f.tip }));
}

// ---------- Speicher ----------
const HOLEN: Record<string, (firm: string, week: string) => Promise<any[]>> = { uber, bolt };
async function quelle(q: string, firm: string, week: string, alt: any, neu: boolean, probe: boolean) {
  const alter = alt ? Date.now() - Date.parse(alt.fetched_at) : Infinity, aus = (o: any) => ({ rows: o.rows, asOf: o.fetched_at, final: o.final });
  if (!probe && alt && (neu ? alter < NEU_MS : alt.final || alter < FRISCH_MS)) return aus(alt);
  try {
    const rows = (await HOLEN[q](firm, week)).sort((a, b) => a.name.localeCompare(b.name, "de"));
    const final = Date.now() > utc(plusTage(week, 7), 4, 2) + FERTIG_MS, at = new Date().toISOString();
    if (!probe) { const { error } = await admin.rpc("abr_umsatz_save", { p_firm: firm, p_quelle: q, p_week: week, p_final: final, p_rows: rows }); if (error) console.error("save", error.message); }
    return { rows, asOf: at, final };
  } catch (e) {
    const error = e instanceof Err ? e.message : "nicht_erreichbar";
    if (!(e instanceof Err)) console.error(q, (e as Error)?.message || e);
    return alt ? { ...aus(alt), error } : { rows: [], error };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method" }, 405);
  try {
    const body = await req.json().catch(() => ({})), w = await wer(req, body);
    if (!w) return reply({ error: "not_admin" }, 403);
    const week = /^\d{4}-\d{2}-\d{2}$/.test(String(body.week || "")) ? montag(String(body.week)) : montag(heute());
    if (week > montag(heute()) || week < plusTage(montag(heute()), -7 * 60)) return reply({ error: "week" }, 400);
    const { data: alt, error } = await admin.rpc("abr_umsatz_get", { p_firm: w.firm, p_week: week });
    if (error && !(w.intern && body.probe)) throw error;
    const [u, b] = await Promise.all(["uber", "bolt"].map((q) => quelle(q, w.firm, week, alt?.[q], body.neu === true, w.intern && body.probe === true)));
    return reply({ week, uber: u, bolt: b });
  } catch (e) {
    console.error("firma-umsatz", (e as Error)?.message || e);
    return reply({ error: "server" }, 500);
  }
});
