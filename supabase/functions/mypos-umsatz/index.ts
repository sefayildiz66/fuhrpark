// myPOS-Kartenzahlungen einer Woche direkt über die myPOS Devices API.
// Logik 1:1 aus der Floot-App „Yildiz Taxi · Filo Hesapları“ (myposFetch/myposPages/myposSummary/myposPayload):
// Mo–So (Wien, Kalendertage), nur approved+paid im Umsatz, Gebühren/Rückerstattungen separat,
// abgelehnte/stornierte nur gezählt, unklare Fälle -> Fehler statt geratener Zahl.
import { createClient } from "npm:@supabase/supabase-js@2";
import { request } from "node:https";
import { Buffer } from "node:buffer";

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

// ---------- myPOS API (GET mit Body -> node:https) ----------
function call(url: string, method: string, body: string, headers: Record<string, string>): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) } }, (res: any) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error((url.includes("auth-api") ? "MYPOS_AUTH_HTTP_" : "MYPOS_DATA_HTTP_") + res.statusCode)); return; }
      const chunks: any[] = []; let size = 0;
      res.on("data", (c: any) => { size += c.length; if (size > 5000000) { req.destroy(); reject(new Error("MYPOS_RESPONSE_TOO_LARGE")); return; } chunks.push(c); });
      res.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new Error("MYPOS_INVALID_JSON")); } });
      res.on("error", () => reject(new Error("MYPOS_NETWORK_ERROR")));
    });
    req.setTimeout(45000, () => { req.destroy(); reject(new Error("MYPOS_TIMEOUT")); });
    req.on("error", () => reject(new Error("MYPOS_NETWORK_ERROR")));
    req.end(body);
  });
}
async function auth() {
  const cfg = (await admin.rpc("mypos_cfg_get")).data as any;
  const key = cfg?.client_id?.trim(), secret = cfg?.client_secret?.trim();
  if (!key || !secret) throw new Error("MYPOS_CREDENTIALS_NOT_CONNECTED");
  const a = await call("https://auth-api.mypos.com/oauth/token", "POST", "grant_type=client_credentials&scope=webhooks",
    { Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" });
  if (typeof a.access_token !== "string" || !a.access_token) throw new Error("MYPOS_AUTH_FAILED");
  return { key, token: a.access_token as string };
}
async function rows(from: string, to: string) {
  const { key, token } = await auth();
  const out: any[] = []; let total: number | undefined;
  for (let page = 1; page <= 500; page++) {
    const r = await call("https://devices-api.mypos.com/v1/devices/transactions", "GET", JSON.stringify({ from_date: from, to_date: to, page, page_size: 100 }),
      { Authorization: "Bearer " + token, "API-Key": key, Accept: "application/json", "Content-Type": "application/json", "X-Request-ID": crypto.randomUUID() });
    const batch = r?.transactions, p = r?.pagination;
    if (!Array.isArray(batch) || typeof p?.total !== "number" || !Number.isSafeInteger(p.total) || p.total < 0 || p.page !== page) throw new Error("MYPOS_INVALID_PAGINATION");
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
      try { await auth(); await admin.rpc("mypos_report", { p_ok: true, p_error: null }); return reply({ status: "success" }); }
      catch (e) { const m = (e as Error).message; await admin.rpc("mypos_report", { p_ok: false, p_error: m }); return reply({ status: "error", error: m }); }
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
      if (msg !== "MYPOS_CREDENTIALS_NOT_CONNECTED") await admin.rpc("mypos_report", { p_ok: false, p_error: msg });
      if (saved?.report) return reply({ status: "stale", error: msg, week, final: !!saved.final, asOf: saved.fetched_at, ...payload(saved.report), report: saved.report });
      return reply({ status: "error", error: msg, week });
    }
  } catch (err) {
    console.error("mypos-umsatz", err);
    return reply({ status: "error", error: "server", message: (err as Error)?.message || String(err) });
  }
});
