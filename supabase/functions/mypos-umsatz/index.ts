// myPOS-Kartenzahlungen einer Woche direkt über das myPOS API Gateway (POS, Nachfolger der Devices API).
// Logik 1:1 aus der Floot-App „Yildiz Taxi · Filo Hesapları“ (myposFetch/myposPages/myposSummary/myposPayload):
// Mo–So (Wien, Kalendertage), nur approved+paid im Umsatz, Gebühren/Rückerstattungen separat,
// abgelehnte/stornierte nur gezählt, unklare Fälle -> Fehler statt geratener Zahl.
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

const addDays = (day: string, n: number) => { const t = new Date(day + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const viennaToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const monday = (day: string) => addDays(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));

// ---------- myPOS API Gateway (POS) ----------
// Partner-Token (client_*/secret_*) -> Händler-Sitzung (cli_*/sec_*) -> GET /pos/v1/terminals/transactions
const GW = "https://api-gateway.mypos.com";
let lastScope = "";
async function jfetch(url: string, init: RequestInit, label: string) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(45000) });
  const text = await r.text();
  if (!r.ok) { console.error(label, r.status, text.slice(0, 300)); throw new Error(label + "_HTTP_" + r.status); }
  if (text.length > 5000000) throw new Error("MYPOS_RESPONSE_TOO_LARGE");
  try { return JSON.parse(text); } catch { throw new Error("MYPOS_INVALID_JSON"); }
}
async function cfg() {
  const c = (await admin.rpc("mypos_cfg_get")).data as any;
  if (!c?.partner_client_id || !c?.partner_secret) throw new Error("MYPOS_CREDENTIALS_NOT_CONNECTED");
  return c;
}
async function bearer(c: any) {
  const a = await jfetch(GW + "/api/v1/oauth/token", { method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.partner_client_id.trim(), client_secret: c.partner_secret.trim(), grant_type: "client_credentials" }).toString() }, "MYPOS_PARTNER_AUTH");
  if (typeof a.access_token !== "string" || !a.access_token) throw new Error("MYPOS_PARTNER_AUTH_FAILED");
  lastScope = String(a.scope ?? "");
  return a.access_token as string;
}
async function session(c: any, token: string) {
  if (!c.merchant_client_id || !c.merchant_secret) throw new Error("MYPOS_MERCHANT_NOT_CONNECTED");
  const s = await jfetch(GW + "/api/v1/auth/session", { method: "POST",
    headers: { Accept: "application/json", Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: c.merchant_client_id.trim(), client_secret: c.merchant_secret.trim() }) }, "MYPOS_MERCHANT_SESSION");
  if (typeof s.session !== "string" || !s.session) throw new Error("MYPOS_MERCHANT_SESSION_FAILED");
  return s.session as string;
}
async function connect() {
  const c = await cfg();
  if (!c.partner_id || !c.application_id) throw new Error("MYPOS_IDS_MISSING");
  const token = await bearer(c);
  const sess = await session(c, token);
  return { headers: { Accept: "application/json", Authorization: "Bearer " + token, "X-Session": sess,
    "X-Partner-Id": c.partner_id.trim(), "X-Application-Id": c.application_id.trim() } };
}
async function rows(from: string, to: string) {
  const { headers } = await connect();
  const out: any[] = []; let total: number | undefined;
  for (let page = 1; page <= 500; page++) {
    const q = new URLSearchParams({ from_date: from, to_date: to, page: String(page), size: "100" });
    const r = await jfetch(GW + "/pos/v1/terminals/transactions?" + q, { method: "GET", headers }, "MYPOS_DATA");
    const batch = r?.transactions, p = r?.pagination;
    if (!Array.isArray(batch) || typeof p?.total !== "number" || !Number.isSafeInteger(p.total) || p.total < 0 || Number(p.page) !== page) throw new Error("MYPOS_INVALID_PAGINATION");
    if (total === undefined) total = p.total;
    if (total !== p.total) throw new Error("MYPOS_TOTAL_CHANGED");
    for (const item of batch) { if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("MYPOS_INVALID_TRANSACTION"); out.push(item); }
    if (out.length === total) return out;
    if (out.length > total || !batch.length) throw new Error("MYPOS_INCOMPLETE");
  }
  throw new Error("MYPOS_INCOMPLETE");
}

// ---------- Auswertung (myposSummary) ----------
const code = (v: unknown) => typeof v === "string" ? v.trim().toLowerCase().replace(/\s+/g, " ") : "";
const printable = (s: string) => /^[a-zA-Z/ _-]{1,48}$/.test(s) ? s : "nicht lesbar";
const review = (reason: string, t: string, p: string) => new Error(reason + ": " + printable(t) + " / " + printable(p));
const add = (a: number, b: number) => { const n = a + b; if (!Number.isSafeInteger(n)) throw new Error("MYPOS_AMOUNT_OVERFLOW"); return n; };
function cents(v: number | string): number {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v));
  if (!m) throw new Error("MYPOS_INVALID_AMOUNT");
  const n = Number(m[2] + (m[3] ?? "").padEnd(2, "0")) * (m[1] ? -1 : 1);
  if (!Number.isSafeInteger(n)) throw new Error("MYPOS_INVALID_AMOUNT");
  return n === 0 ? 0 : n;
}
const isCurrency = (v: unknown): v is string => typeof v === "string" && /^[A-Z]{3}$/.test(v);

function summary(list: any[], start: string, end: string) {
  const totals = new Map<string, any>(); const excluded: Record<string, number> = {}; const seen = new Set<string>();
  const statuses = new Map<string, { transaktion: string; zahlung: string; anzahl: number }>();
  let approved = 0, refunds = 0;
  for (const row of list) {
    const t = code(row.tran_status), p = code(row.payment_status);
    const day = row.date?.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < start || day > end) throw new Error("MYPOS_DATE_FILTER_FAILED");
    const terminal = row.terminal_id?.trim();
    if (!terminal) throw new Error("MYPOS_TERMINAL_UNKNOWN");
    const ref = row.payment_reference?.trim(), rrn = row.rrn?.trim(), stan = row.stan?.trim();
    if (!ref && !(rrn && stan)) throw new Error("MYPOS_TRANSACTION_ID_UNKNOWN");
    const id = ref ? JSON.stringify(["ref", ref]) : JSON.stringify(["trace", terminal, row.date, rrn, stan]);
    if (seen.has(id)) throw new Error("MYPOS_DUPLICATE_TRANSACTION");
    seen.add(id);
    const sk = JSON.stringify([t, p]);
    const stat = statuses.get(sk) ?? { transaktion: printable(t), zahlung: printable(p), anzahl: 0 };
    stat.anzahl++; statuses.set(sk, stat);
    const decline = t === "declined", cancel = t === "cancelled" || t === "canceled", reverse = t === "reversed" || p === "reversed";
    if (decline || cancel || reverse) {
      const acceptable = ["not to be cleared", "n/a", "reversed"].includes(p);
      if (!acceptable || (row.settlement_amount != null && cents(row.settlement_amount) !== 0) || (row.fee != null && cents(row.fee) !== 0)) throw review("MYPOS_REVERSAL_OR_DECLINE_REVIEW", t, p);
      const label = decline ? "Declined" : cancel ? "Canceled" : "Reversed";
      excluded[label] = (excluded[label] ?? 0) + 1;
      continue;
    }
    if (t !== "approved") throw review("UNKNOWN_TRANSACTION_STATUS", t, p);
    if (p !== "paid") throw review("MYPOS_UNSETTLED_OR_UNKNOWN_PAYMENT_STATUS", t, p);
    if (!isCurrency(row.currency) || !isCurrency(row.settlement_currency)) throw new Error("MYPOS_INVALID_CURRENCY");
    if (row.currency !== row.settlement_currency) throw new Error("MYPOS_SETTLEMENT_CURRENCY_REVIEW");
    if (row.settlement_amount == null || row.fee == null) throw new Error("MYPOS_SETTLEMENT_DATA_MISSING");
    const amount = cents(row.amount), settlement = cents(row.settlement_amount), fee = cents(row.fee);
    if (!amount || fee < 0 || (amount < 0 ? settlement >= 0 : settlement < 0) || (amount !== settlement && add(amount, -fee) !== settlement)) throw review("MYPOS_SETTLEMENT_AMOUNT_REVIEW", t, p);
    const terminalName = (row.terminal_name || "").trim().toUpperCase();
    const compact = terminalName.replace(/[-\s]/g, "");
    const name = compact === "6095" ? "6095" : /^W\d{1,6}[A-Z]{1,4}$/.test(compact) ? compact : (terminalName || "Terminal " + terminal);
    const k = JSON.stringify([name, row.currency]);
    const g = totals.get(k) ?? { kennzeichenOderTerminal: name, waehrung: row.currency, umsatzCent: 0, gebuehrenCent: 0, anzahl: 0, rueckerstattungenCent: 0, rueckerstattungenAnzahl: 0, nettoVorGebuehrenCent: 0, terminalIds: [] as string[] };
    if (!g.terminalIds.includes(terminal)) g.terminalIds.push(terminal);
    g.gebuehrenCent = add(g.gebuehrenCent, fee);
    if (amount < 0) { g.rueckerstattungenCent = add(g.rueckerstattungenCent, -amount); g.rueckerstattungenAnzahl++; refunds++; }
    else { g.umsatzCent = add(g.umsatzCent, amount); g.anzahl++; approved++; }
    g.nettoVorGebuehrenCent = add(g.nettoVorGebuehrenCent, amount);
    totals.set(k, g);
  }
  const summe: Record<string, number> = {};
  for (const g of totals.values()) summe[g.waehrung] = add(summe[g.waehrung] ?? 0, g.umsatzCent);
  return { von: start, bis: end, transaktionen: list.length, genehmigt: approved, rueckerstattungen: refunds, ausgeschlossen: excluded,
    statusUebersicht: [...statuses.values()], summeCentNachWaehrung: summe,
    proKennzeichen: [...totals.values()].sort((a, b) => a.kennzeichenOderTerminal.localeCompare(b.kennzeichenOderTerminal)) };
}
// Format für die Abrechnung (myposPayload)
function payload(report: any) {
  if (report.proKennzeichen.some((r: any) => r.waehrung !== "EUR")) return { rows: [], multiCurrency: true };
  return { rows: report.proKennzeichen.map((r: any) => ({ name: r.kennzeichenOderTerminal, terminals: r.terminalIds,
    counts: { approved: r.anzahl, refund: r.rueckerstattungenAnzahl }, values: { revenue: r.umsatzCent, fee: r.gebuehrenCent, refund: r.rueckerstattungenCent } })) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const who = await caller(req);
    if (!who) return reply({ status: "error", error: "unauthorized" }, 401);
    let body: any = {};
    try { body = await req.json(); } catch { /* leer */ }

    if (body?.action === "test") {
      // Schrittweise prüfen: Partner-Token, Händler-Sitzung, ein Abruf (heute)
      const steps: Record<string, string> = {};
      try {
        const c = await cfg();
        const token = await bearer(c); steps.partner = "ok"; steps.scope = lastScope;
        await session(c, token); steps.merchant = "ok";
        const today = viennaToday();
        await rows(today, today); steps.data = "ok";
        await admin.rpc("mypos_report", { p_ok: true, p_error: null });
        return reply({ status: "success", steps });
      } catch (e) {
        const m = (e as Error).message;
        await admin.rpc("mypos_report", { p_ok: false, p_error: m });
        return reply({ status: "error", error: m, steps });
      }
    }

    const week = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.week || "")) ? monday(String(body.week))
      : body?.lastWeek ? addDays(monday(viennaToday()), -7) : monday(viennaToday());
    const today = viennaToday();
    if (week > today) return reply({ status: "success", week, final: false, rows: [] });
    const end = addDays(week, 6);

    const { data: saved } = await admin.rpc("mypos_woche_get", { p_week: week });
    if (saved?.final && !body?.refresh) return reply({ status: "success", week, final: true, cached: true, asOf: saved.fetched_at, ...payload(saved.report), report: saved.report });

    try {
      const report = summary(await rows(week, end), week, end);
      const final = today > end && today >= addDays(week, 8);
      await admin.rpc("mypos_woche_save", { p_week: week, p_final: final, p_report: report });
      await admin.rpc("mypos_report", { p_ok: true, p_error: null });
      return reply({ status: "success", week, final, asOf: new Date().toISOString(), ...payload(report), report });
    } catch (e) {
      const msg = (e as Error).message || "error";
      console.error("mypos-umsatz", msg);
      if (!["MYPOS_CREDENTIALS_NOT_CONNECTED", "MYPOS_MERCHANT_NOT_CONNECTED", "MYPOS_IDS_MISSING"].includes(msg)) await admin.rpc("mypos_report", { p_ok: false, p_error: msg });
      if (saved?.report) return reply({ status: "stale", error: msg, week, final: !!saved.final, asOf: saved.fetched_at, ...payload(saved.report), report: saved.report });
      return reply({ status: "error", error: msg, week });
    }
  } catch (err) {
    console.error("mypos-umsatz", err);
    return reply({ status: "error", error: "server", message: (err as Error)?.message || String(err) });
  }
});
