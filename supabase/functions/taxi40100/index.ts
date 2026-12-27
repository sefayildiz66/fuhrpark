// Taxi 40100: Kartenzahlungen/App und Rechnungsfahrten einer Woche direkt aus dem Unternehmerportal,
// pro Fahrzeug summiert, dazu je Fahrzeug nach Fahrernummer aufgeteilt (nr "" = vom Portal nicht geliefert, alle Fahrten bis 21.12.2026). Login mit Loginname/Losungswort aus dem Supabase Vault.
import { createClient } from "npm:@supabase/supabase-js@2";
import { DOMParser } from "jsr:@b-fuze/deno-dom";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });
const BASE = "https://service.taxi4me.net/4010/unternehmer2.4/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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
const addDays = (day: string, n: number) => {
  const t = new Date(day + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const viennaToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const monday = (day: string) => addDays(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));
const deDate = (s: string) => { const m = s.match(/(\d{2})\.(\d{2})\.(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };

// Zeitbereich-Auswahl im Portal (Wert -> Name), am 15.12.2026 gemessen.
// Quartal/Jahr liefern höchstens 700 Zeilen (ältere werden abgeschnitten) – daher nur Woche und Monat.
const ZB: Record<string, [string, string]> = {
  aktuelleWoche: ["3", "Aktuelle Woche"],
  letzteWoche: ["4", "Letzte Woche"],
  aktuellerMonat: ["5", "Aktueller Monat"],
  letzterMonat: ["6", "Letzter Monat"],
};
// Welche Auswahl deckt die Woche ab? Ältere Wochen als der Vormonat gehen nicht.
function presetsFor(week: string): [string, string][] {
  const today = viennaToday(), cur = monday(today);
  if (week === cur) return [ZB.aktuelleWoche];
  if (week === addDays(cur, -7)) return [ZB.letzteWoche];
  const thisMonth = today.slice(0, 7);
  const t = new Date(today.slice(0, 7) + "-15T12:00:00Z"); t.setUTCMonth(t.getUTCMonth() - 1);
  const lastMonth = t.toISOString().slice(0, 7);
  const out: [string, string][] = [];
  for (const m of new Set([week.slice(0, 7), addDays(week, 6).slice(0, 7)])) {
    if (m === thisMonth) out.push(ZB.aktuellerMonat);
    else if (m === lastMonth) out.push(ZB.letzterMonat);
    else throw new Error("too_old");
  }
  return out;
}

// ---------- Portal-Sitzung ----------
class Portal {
  jar = new Map<string, string>();
  sessionid = "";
  private store(res: Response) {
    const all = (res.headers as any).getSetCookie?.() || [];
    for (const c of all) { const [kv] = c.split(";"); const i = kv.indexOf("="); if (i > 0) this.jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
  }
  private headers(extra: Record<string, string> = {}) {
    const h: Record<string, string> = { "User-Agent": UA, "Referer": BASE + "?sprache=de", "Origin": "https://service.taxi4me.net", "X-Requested-With": "XMLHttpRequest", ...extra };
    if (this.jar.size) h["Cookie"] = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    return h;
  }
  async get(path: string) {
    const res = await fetch(BASE + path, { headers: this.headers(), redirect: "manual" });
    this.store(res); return { status: res.status, text: await res.text() };
  }
  async post(path: string, form: [string, string][]) {
    const body = form.map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
    const res = await fetch(BASE + path, { method: "POST", body, redirect: "manual",
      headers: this.headers({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }) });
    this.store(res); return { status: res.status, text: await res.text() };
  }
  async login(login: string, password: string) {
    const start = await this.get("?sprache=de");
    const doc = new DOMParser().parseFromString(start.text, "text/html");
    const form = doc?.querySelector("#frm_login");
    const hidden: [string, string][] = [];
    form?.querySelectorAll("input[type=hidden]").forEach((e: any) => hidden.push([e.getAttribute("name") || "", e.getAttribute("value") || ""]));
    const fields = new Map(hidden.filter(([k]) => k));
    if (!fields.has("sprache")) fields.set("sprache", "de");
    fields.set("loginname", login); fields.set("losungswort", password); fields.set("automatischanmelden", "1");
    const r = await this.post("login.html", [...fields]);
    const html = r.text;
    const m = html.match(/sessionid\s*["']?\s*[:=,(]\s*["']([A-Za-z0-9_\-]{6,})["']/i) ||
      html.match(/setSessionid\s*\(\s*["']([^"']+)["']/i) ||
      html.match(/name=["']sessionid["'][^>]*value=["']([^"']+)["']/i) ||
      html.match(/sessionid=([A-Za-z0-9_\-]{6,})/i);
    this.sessionid = m?.[1] || "";
    const fehler = new DOMParser().parseFromString(html, "text/html")?.querySelector(".fehler")?.textContent?.trim() || "";
    return { ok: !!this.sessionid && !fehler, fehler, status: r.status, len: html.length, hiddenNames: [...fields.keys()].filter((k) => k !== "losungswort"), cookies: [...this.jar.keys()] };
  }
  async logout() { try { if (this.sessionid) await this.get(`logout.html?&sessionid=${encodeURIComponent(this.sessionid)}`); } catch { /* egal */ } }
}

type Kind = "card" | "invoice";
const LISTS: Record<Kind, { path: string; felder: string[]; time: string; id: string; ok: string[] }> = {
  card: { path: "auswertung/kartenzahlungen/liste.html",
    felder: ["fahrzeug_kennung", "fahrer_displaynummer", "zeitpunkt", "betrag", "kartentyp", "retrievalnummer", "buchungsart_name", "abfahrtsadresse", "zieladresse", "status_name"],
    time: "Zeitpunkt", id: "Retrievalnummer", ok: ["Erfasst", "Exportiert"] },
  invoice: { path: "auswertung/rechnungsfahrten/liste.html",
    felder: ["fahrzeug_kennung", "fahrer_displaynummer", "fahrtbeginn", "fahrtende", "auftragsart_name", "abfahrtsadresse", "zieladresse", "status_name", "verrechnungskunde_name", "schecknummer", "betrag"],
    time: "Fahrtbeginn", id: "Ver.FahrtID", ok: ["Abgeschlossen"] },
};

function listForm(p: Portal, kind: Kind, zb: [string, string]): [string, string][] {
  const f: [string, string][] = [["sessionid", p.sessionid], ["suchen", "1"], ["sortfeld", ""], ["sortdir", ""], ["onlyresult", ""], ["outputformat", ""],
    ["auswertung_zeitbereich", zb[0]], ["auswertung_zeitbereich_name", zb[1]], ["fahrzeug", ""], ["fahrzeug_name", "Alle"], ["fahrer", ""], ["fahrer_name", "Alle"]];
  if (kind === "invoice") f.push(["kunde_name", ""], ["kunde_nr", ""]);
  f.push(["export_felder", "alle"], ["export_felder_name", "alle"], ["feldliste_X_alle_X", "1"]);
  for (const k of LISTS[kind].felder) f.push(["feldliste:" + k, "1"]);
  return f;
}

// HTML-Tabelle -> Zeilen als {Spaltenname: Text}
function parseTable(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const fehler = doc?.querySelector(".fehler")?.textContent?.trim() || "";
  let best: { head: string[]; rows: Record<string, string>[] } = { head: [], rows: [] };
  doc?.querySelectorAll("table").forEach((t: any) => {
    const trs = [...t.querySelectorAll("tr")];
    let head: string[] = [];
    const rows: Record<string, string>[] = [];
    for (const tr of trs) {
      const th = [...tr.querySelectorAll("th")].map((c: any) => c.textContent.replace(/\s+/g, " ").trim());
      if (th.length > 2 && !head.length) { head = th; continue; }
      const td = [...tr.querySelectorAll("td")].map((c: any) => c.textContent.replace(/\s+/g, " ").trim());
      if (head.length && td.length >= head.length && td.some((x) => /\d{2}\.\d{2}\.\d{4}/.test(x))) {
        const o: Record<string, string> = {}; head.forEach((h, i) => (o[h] = td[i])); rows.push(o);
      }
    }
    if (rows.length > best.rows.length || (!best.head.length && head.length)) best = { head, rows };
  });
  return { ...best, fehler };
}
const colOf = (head: string[], name: string) => head.find((h) => h.replace(/[\s▲▼]/g, "").toLowerCase().startsWith(name.replace(/\s/g, "").toLowerCase())) || name;
const cents = (s: string) => {
  const t = (s || "").replace(/[^\d,.\-]/g, "");
  if (!/^-?(\d+|\d{1,3}(\.\d{3})+),\d{2}$/.test(t)) return null;
  return Math.round(Number(t.replace(/\./g, "").replace(",", ".")) * 100);
};

async function fetchKind(p: Portal, kind: Kind, presets: [string, string][], week: string) {
  const def = LISTS[kind];
  const end = addDays(week, 7);
  const seen = new Set<string>();
  const out: { fahrzeug: string; nr: string; cents: number }[] = [];
  const skipped: Record<string, number> = {};
  for (const zb of presets) {
    const r = await p.post(def.path, listForm(p, kind, zb));
    const t = parseTable(r.text);
    if (r.status >= 400 || (!t.head.length && /login|losungswort/i.test(r.text))) throw new Error("session");
    if (t.fehler) throw new Error("portal: " + t.fehler.slice(0, 120));
    const cF = colOf(t.head, "Fahrzeug"), cT = colOf(t.head, def.time), cI = colOf(t.head, def.id), cS = colOf(t.head, "Status"), cB = colOf(t.head, "Betrag"), cN = t.head.includes("Fahrer") ? "Fahrer" : colOf(t.head, "Fahrernummer");
    for (const row of t.rows) {
      const day = deDate(row[cT] || "");
      if (!day || day < week || day >= end) continue;
      const id = (row[cI] || "") + "|" + (row[cT] || "") + "|" + (row[cB] || "") + "|" + (row[cF] || "");
      if (seen.has(id)) continue; seen.add(id);
      const status = row[cS] || "";
      const amount = cents(row[cB]);
      if (!def.ok.includes(status) || amount === null || !row[cF]) { skipped[status || "?"] = (skipped[status || "?"] || 0) + 1; continue; }
      out.push({ fahrzeug: row[cF], nr: (row[cN] || "").replace(/\D/g, "").replace(/^0+$/, ""), cents: amount });
    }
  }
  return { out, skipped };
}

async function loadWeek(week: string) {
  const presets = presetsFor(week);
  const cfg = (await admin.rpc("t40100_cfg_get")).data as any;
  if (!cfg?.login || !cfg?.password) throw new Error("no_login");
  const p = new Portal();
  const li = await p.login(cfg.login, cfg.password);
  if (!li.ok) throw new Error(li.fehler ? "login: " + li.fehler : "login");
  try {
    const vehicles = new Map<string, any>();
    const notes: string[] = [];
    for (const kind of ["card", "invoice"] as Kind[]) {
      const { out, skipped } = await fetchKind(p, kind, presets, week);
      for (const r of out) {
        const v = vehicles.get(r.fahrzeug) || { name: r.fahrzeug, counts: { card: 0, invoice: 0 }, values: { card: 0, invoice: 0 }, fahrer: [] };
        let f = v.fahrer.find((x: any) => x.nr === r.nr);
        if (!f) v.fahrer.push(f = { nr: r.nr, counts: { card: 0, invoice: 0 }, values: { card: 0, invoice: 0 } });
        for (const x of [v, f]) { x.counts[kind]++; x.values[kind] += r.cents; }
        vehicles.set(r.fahrzeug, v);
      }
      const sk = Object.entries(skipped).map(([s, n]) => `${n}× ${s}`).join(", ");
      if (sk) notes.push((kind === "card" ? "Karten/App" : "Rechnungsfahrten") + " nicht gezählt: " + sk);
    }
    const rows = [...vehicles.values()].sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
    return { rows, note: notes.join(" · ") };
  } finally { await p.logout(); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const who = await caller(req);
    if (!who) return reply({ status: "error", error: "unauthorized" }, 401);
    let body: any = {};
    try { body = await req.json(); } catch { /* leer */ }

    // Zugang testen (nach dem Speichern in der App)
    if (body?.action === "test") {
      const cfg = (await admin.rpc("t40100_cfg_get")).data as any;
      if (!cfg?.login) return reply({ status: "error", error: "no_login" });
      const p = new Portal();
      const li = await p.login(cfg.login, cfg.password);
      await p.logout();
      await admin.rpc("t40100_report", { p_ok: li.ok, p_error: li.ok ? null : (li.fehler || "Anmeldung fehlgeschlagen") });
      return reply(li.ok ? { status: "success" } : { status: "error", error: "login", message: li.fehler || "Anmeldung fehlgeschlagen" });
    }

    // Nur intern: Aufbau des Portals prüfen (Zeitbereich-Werte, Spalten)
    if (body?.action === "probe" && who === "full") {
      const cfg = (await admin.rpc("t40100_cfg_get")).data as any;
      if (!cfg?.login) return reply({ status: "error", error: "no_login" });
      const p = new Portal();
      const li = await p.login(cfg.login, cfg.password);
      const res: any = { login: { ...li } };
      if (li.ok) {
        const kind: Kind = body.kind === "invoice" ? "invoice" : "card";
        for (const v of (body.values || ["4"]) as string[]) {
          const r = await p.post(LISTS[kind].path, listForm(p, kind, [String(v), ""]));
          const t = parseTable(r.text);
          const cT = colOf(t.head, LISTS[kind].time);
          const days = t.rows.map((x) => deDate(x[cT] || "")).filter(Boolean).sort();
          res["zb" + v] = { status: r.status, len: r.text.length, head: t.head, rows: t.rows.length, from: days[0], to: days[days.length - 1], fehler: t.fehler,
            sample: body.sample ? t.rows.slice(0, typeof body.sample === "number" ? body.sample : 2) : undefined, raw: body.raw ? r.text.slice(0, 1500) : undefined };
        }
      }
      if (body.rawLogin) res.loginRaw = "(nicht ausgegeben)";
      await p.logout();
      return reply(res);
    }

    const week = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.week || "")) ? monday(String(body.week))
      : body?.lastWeek ? addDays(monday(viennaToday()), -7) : monday(viennaToday());
    const today = viennaToday();
    if (week > today) return reply({ status: "success", week, final: false, rows: [] });

    const { data: saved } = await admin.rpc("t40100_get", { p_week: week });
    if (saved?.final && !body?.refresh) return reply({ status: "success", week, final: true, cached: true, asOf: saved.fetched_at, rows: saved.rows, note: saved.note });

    try {
      const { rows, note } = await loadWeek(week);
      // abgeschlossen ab Dienstag nach der Woche (Nachbuchungen am Montag)
      const final = today >= addDays(week, 8);
      await admin.rpc("t40100_save", { p_week: week, p_final: final, p_rows: rows, p_note: note || null });
      await admin.rpc("t40100_report", { p_ok: true, p_error: null });
      return reply({ status: "success", week, final, asOf: new Date().toISOString(), rows, note });
    } catch (e) {
      const msg = (e as Error).message || "error";
      console.error("taxi40100", msg);
      const error = msg === "no_login" ? "no_login" : msg === "too_old" ? "too_old" : msg.startsWith("login") ? "login" : "portal";
      if (error !== "too_old") await admin.rpc("t40100_report", { p_ok: false, p_error: msg });
      if (saved?.rows) return reply({ status: "stale", error, week, final: !!saved.final, asOf: saved.fetched_at, rows: saved.rows, note: saved.note });
      return reply({ status: "error", error, message: msg, week });
    }
  } catch (err) {
    console.error("taxi40100", err);
    return reply({ status: "error", error: "server", message: (err as Error)?.message || String(err) });
  }
});
