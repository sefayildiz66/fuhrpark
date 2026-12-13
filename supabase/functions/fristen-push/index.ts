// YILDIZ TAXI – Fristen-Erinnerung per Push
// Aufruf 1: stündlich vom Cron (Header x-cron-secret) -> sendet zur eingestellten Stunde
// Aufruf 1b: alle 10 Minuten vom Cron mit { mode: "uber" } -> prüft das Uber-Cookie und falsche PIN-Versuche, Push bei Problemen
// Aufruf 2: aus der App (angemeldeter Chef) -> Test / aktuelle Erinnerung sofort
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const APP_URL = "https://sefayildiz66.github.io/fuhrpark/";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const KIND: Record<string, [string, string]> = {
  lenkerauskunft: ["Lenkerauskunft", "beantworten"],
  anonymverfuegung: ["Anonymverfügung", "zahlen"],
  strafverfuegung: ["Strafverfügung", "Einspruch oder zahlen"],
  organstrafverfuegung: ["Organstrafverfügung", "zahlen"],
  rechnung: ["Rechnung", "zahlen"],
  sonstiges: ["Vorgang", "erledigen"],
};

function viennaNow() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: parseInt(g("hour"), 10) % 24 };
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);

// deno-lint-ignore no-explicit-any
async function buildMessage(db: any) {
  const { date } = viennaNow();
  const { data: cases, error } = await db.from("cases")
    .select("id,kind,reference,plate_text,due_at,amount,status")
    .eq("status", "offen").not("due_at", "is", null).order("due_at");
  if (error) throw error;
  // deno-lint-ignore no-explicit-any
  const due = (cases || []).map((c: any) => ({ ...c, d: daysBetween(date, c.due_at) }))
    // deno-lint-ignore no-explicit-any
    .filter((c: any) => c.d <= 3 || c.d === 7);
  if (!due.length) return null;
  // deno-lint-ignore no-explicit-any
  const over = due.filter((c: any) => c.d < 0).length, soon = due.length - over;
  // deno-lint-ignore no-explicit-any
  const lines = due.slice(0, 4).map((c: any) => {
    const [label, act] = KIND[c.kind] || KIND.sonstiges;
    const when = c.d < 0 ? `${-c.d} Tag${c.d === -1 ? "" : "e"} ÜBERFÄLLIG` : c.d === 0 ? "HEUTE letzter Tag" : `noch ${c.d} Tag${c.d === 1 ? "" : "e"}`;
    return `${label} ${c.reference || c.plate_text || ""}: ${when} – ${act}`;
  });
  if (due.length > 4) lines.push(`+ ${due.length - 4} weitere`);
  const title = over
    ? `⚠️ ${over} Frist${over === 1 ? "" : "en"} überfällig${soon ? `, ${soon} bald fällig` : ""}`
    : `⏰ ${soon} Frist${soon === 1 ? " läuft" : "en laufen"} bald ab`;
  return { title, body: lines.join("\n"), url: APP_URL, count: due.length };
}

// deno-lint-ignore no-explicit-any
async function sendAll(db: any, subs: any[], msg: Record<string, unknown>) {
  let sent = 0;
  const errors: string[] = [];
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e) {
      // deno-lint-ignore no-explicit-any
      const code = (e as any)?.statusCode;
      if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      errors.push(`${code || ""} ${(e as Error)?.message || e}`.trim());
    }
  }
  return { sent, devices: subs.length, errors, title: msg.title };
}

// Dauer lesbar machen: "3 Tage 4 Std." / "5 Std." / "40 Min."
function dauer(sec: number | null | undefined) {
  if (!sec || sec < 0) return "";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.round((sec % 3600) / 60);
  if (d) return `${d} Tag${d === 1 ? "" : "e"}${h ? ` ${h} Std.` : ""}`;
  if (h) return `${h} Std.`;
  return `${m} Min.`;
}

// Uber-Cookie prüfen (über die Uber-Ziel-Funktion) und bei Ablauf den Chef benachrichtigen
// deno-lint-ignore no-explicit-any
async function uberWatch(db: any) {
  let state = "other", detail = "";
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/Uber-Ziel`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` }, body: "{}", signal: ctl.signal,
    }).finally(() => clearTimeout(t));
    const j = await r.json().catch(() => null);
    state = j?.status === "success" ? "ok" : j?.error === "uber_auth" ? "auth" : "other";
    detail = j?.error || "";
  } catch (e) { detail = (e as Error)?.message || String(e); }
  const { data: rep, error } = await db.rpc("uber_watch_report", { p_state: state });
  if (error) throw error;
  if (!rep?.send) return { uber: state, detail, sent: 0 };
  const held = dauer(rep.lifetime_sec);
  const msg = {
    title: "🔑 Uber-Cookie abgelaufen",
    body: `Fahrer sehen keine Uber-Ziele mehr.${held ? ` Das Cookie hielt ca. ${held}.` : ""}\nNeues Cookie einfügen: Stammdaten → Bolt-Ziel → Uber-Zugang`,
    url: APP_URL,
  };
  const { data: subs } = await db.from("push_subscriptions").select("*");
  return { uber: state, ...(await sendAll(db, subs || [], msg)) };
}

// Viele falsche PIN-Versuche in der Ziel-App -> Chef warnen
// deno-lint-ignore no-explicit-any
async function pinWatch(db: any) {
  const { data: a, error } = await db.rpc("pin_alert_check");
  if (error) throw error;
  if (!a?.send) return { pin: "ok" };
  const msg = {
    title: "🚨 Falsche PIN-Versuche in der Ziel-App",
    body: `${a.recent} Fehlversuche in 15 Min., ${a.today} in 24 Std.${a.locked ? " Anmeldung ist vorübergehend gesperrt." : ""}\nWenn das kein Fahrer war: PINs in Stammdaten → Bolt-Ziel ändern.`,
    url: APP_URL,
  };
  const { data: subs } = await db.from("push_subscriptions").select("*");
  return { pin: "alert", ...(await sendAll(db, subs || [], msg)) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: sec, error: secErr } = await db.from("app_secrets").select("key,value");
    if (secErr) throw secErr;
    const S = Object.fromEntries((sec || []).map((r: { key: string; value: string }) => [r.key, r.value]));
    webpush.setVapidDetails(S.vapid_subject, S.vapid_public, S.vapid_private);
    const body = await req.json().catch(() => ({}));

    // --- Cron ---
    const cronHeader = req.headers.get("x-cron-secret");
    if (cronHeader) {
      if (cronHeader !== S.cron_secret) return json({ error: "forbidden" }, 403);
      if (body.mode === "uber") {
        const [u, p] = await Promise.allSettled([uberWatch(db), pinWatch(db)]);
        return json({ uber: u.status === "fulfilled" ? u.value : String(u.reason), pin: p.status === "fulfilled" ? p.value : String(p.reason) });
      }
      const { data: st } = await db.from("settings").select("reminder_hour").eq("id", 1).maybeSingle();
      const hour = st?.reminder_hour ?? 8;
      if (!body.force && viennaNow().hour !== hour) return json({ skipped: "not reminder hour", now: viennaNow(), hour });
      const msg = await buildMessage(db);
      if (!msg) return json({ sent: 0, reason: "nothing due" });
      const { data: subs } = await db.from("push_subscriptions").select("*");
      return json(await sendAll(db, subs || [], msg));
    }

    // --- Aus der App ---
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    if (!u?.user) return json({ error: "unauthorized" }, 401);
    const { data: adm } = await db.from("admins").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (!adm) return json({ error: "forbidden" }, 403);
    const { data: subs } = await db.from("push_subscriptions").select("*").eq("user_id", u.user.id);
    const msg = (await buildMessage(db)) || { title: "✅ Erinnerungen sind aktiv", body: "Gerade ist keine Frist knapp. YILDIZ TAXI meldet sich, sobald etwas offen ist.", url: APP_URL };
    return json(await sendAll(db, subs || [], msg));
  } catch (e) {
    return json({ error: (e as Error)?.message || String(e) }, 500);
  }
});
