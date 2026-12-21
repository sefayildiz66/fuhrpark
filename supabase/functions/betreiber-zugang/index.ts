// Fuhrpark Pro – Betreiber trägt Bolt- oder Uber-Zugang für eine Kundenfirma ein.
// Nur Betreiber (is_platform_admin). Der Zugang wird zuerst geprüft und nur gespeichert, wenn er funktioniert.
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const parse = (t: string): any => { try { return JSON.parse(t); } catch { return null; } };

async function bolt(firm: string, cid: string, secret: string) {
  const r = await fetch("https://oidc.bolt.eu/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cid, client_secret: secret, grant_type: "client_credentials", scope: "fleet-integration:api" }),
  });
  const t = parse(await r.text());
  if (!r.ok || !t?.access_token) return { error: "Bolt hat die Zugangsdaten abgelehnt" };
  const c = await fetch("https://node.bolt.eu/fleet-integration-gateway-v2/fleetIntegration/v2/getCompanies", {
    method: "POST", headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json", Accept: "application/json" },
  });
  const d = parse(await c.text());
  if (d?.code === 498811) return { error: "Dieser Schlüssel ist bei Bolt nicht aktiv oder nur für die alte Schnittstelle. Bitte im Bolt Fleet-Portal unter Einstellungen → API einen neuen erstellen" };
  if (!c.ok || d?.code !== 0) return { error: "Bolt antwortet gerade nicht. Bitte später nochmal versuchen" };
  const list = Array.isArray(d.data?.companies) ? d.data.companies : Array.isArray(d.data) ? d.data : [];
  const co = list.find((x: any) => x.status_code === "active") || list[0];
  if (!co) return { error: "Dieser Zugang hat keine Firma bei Bolt" };
  const name = co.legal_name || `Firma ${co.company_id}`;
  const { error } = await admin.rpc("bolt_cfg_set", { p_firm: firm, p: {
    client_id: cid, client_secret: secret, access_token: t.access_token,
    token_expires_at: new Date(Date.now() + ((Number(t.expires_in) || 600) - 60) * 1000).toISOString(),
    company_id: co.company_id, company_name: name, api_version: "v2",
    online_cache: null, online_cached_at: null, names_cache: null, names_at: null, live: null, live_at: null,
  } });
  if (error) throw error;
  return { ok: true, name };
}

async function uber(firm: string, org: string, raw: string) {
  const cookie = raw.trim().replace(/^cookie\s*:\s*/i, "").replace(/[\r\n]+/g, "");
  if (cookie.length < 20) return { error: "Bitte den ganzen Cookie-Wert einfügen" };
  const r = await fetch("https://fleethub.uber.com/api/GetDriverLiveLocation?localeCode=de-DE", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "Cookie": cookie, "x-csrf-token": "x",
      "Origin": "https://fleethub.uber.com", "Referer": `https://fleethub.uber.com/orgs/${org}/home`,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    body: JSON.stringify({ orgId: { uuid: { value: org } }, driverIds: [], responseSelector: { includeStats: true }, searchFields: [], searchText: "" }),
  });
  const d = parse(await r.text());
  if (r.status === 401 || r.status === 403 || !d) return { error: "Uber hat das Cookie abgelehnt. Bitte den ganzen Wert neu kopieren" };
  if (!r.ok || !d.data || d.error || d.status === "failure") return { error: "Uber antwortet nicht. Bitte die Uber-Adresse prüfen oder später nochmal versuchen" };
  const { error } = await admin.rpc("operator_uber_set", { p_firm: firm, p_cookie: cookie, p_org: org });
  if (error) throw error;
  return { ok: true, total: Array.isArray(d.data.driverLocations) ? d.data.driverLocations.length : 0 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const auth = req.headers.get("Authorization") || "";
    const user = createClient(SB_URL, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: ok, error } = await user.rpc("is_platform_admin");
    if (error || ok !== true) return json({ error: "Keine Berechtigung" }, 403);

    const p = await req.json().catch(() => ({}));
    const { data: f } = await admin.from("firms").select("id,is_main").eq("id", String(p.firm || "")).maybeSingle();
    if (!f || f.is_main) return json({ error: "Firma nicht gefunden" });
    if (p.consent !== true) return json({ error: "Bitte bestätigen, dass die Firma zugestimmt hat" });

    if (p.action === "bolt") {
      const cid = String(p.client_id || "").trim(), sec = String(p.client_secret || "").trim();
      if (!cid || !sec) return json({ error: "Client-ID und Secret ausfüllen" });
      return json(await bolt(f.id, cid, sec));
    }
    if (p.action === "uber") {
      const org = (String(p.org || "").match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i) || [])[0];
      if (!org) return json({ error: "In der Uber-Adresse fehlt die Firmennummer. Bitte die ganze Adresse kopieren" });
      return json(await uber(f.id, org, String(p.cookie || "")));
    }
    return json({ error: "action" }, 400);
  } catch (e) {
    console.error("betreiber-zugang", (e as Error)?.message || e);
    return json({ error: "Serverfehler. Bitte nochmal versuchen" });
  }
});
