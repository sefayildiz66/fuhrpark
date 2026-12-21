import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function mainFirm(): Promise<string> {
  const { data, error } = await admin.rpc("main_firm");
  if (error || !data) throw new Error("main_firm");
  return String(data);
}

// Wer darf fragen? Fahrer (Ziel-App, Sitzungs-Token -> nur eigene Fahrt), Chef (Fuhrpark-App) oder interne Prüfung
async function caller(req: Request, body: any): Promise<{ kind: "driver"; name: string; firm: string } | { kind: "full"; firm: string } | null> {
  if (body?.token) {
    const { data, error } = await admin.rpc("uber_session", { p_token: String(body.token) });
    if (!error && data?.name && data?.firm) return { kind: "driver", name: String(data.name), firm: String(data.firm) };
    return null;
  }
  const cron = req.headers.get("x-cron-secret");
  if (cron) {
    const { data } = await admin.from("app_secrets").select("value").eq("key", "cron_secret").maybeSingle();
    return data?.value && cron === data.value ? { kind: "full", firm: await mainFirm() } : null;
  }
  const auth = req.headers.get("Authorization") || "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  if (jwt === SERVICE_KEY) return { kind: "full", firm: await mainFirm() };
  try {
    const user = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data } = await user.rpc("my_firm");
    if (typeof data === "string" && data) return { kind: "full", firm: data };
  } catch { /* kein Chef */ }
  return null;
}

// Uber-Verbindung genau der Firma des Aufrufers. Nur die Hauptfirma darf auf das alte Secret UBER_COOKIE zurückfallen.
async function getAccess(firm: string): Promise<{ cookie: string | null; org: string; source: string }> {
  const { data, error } = await admin.rpc("uber_access", { p_firm: firm });
  if (error) throw error;
  if (data?.cookie) return { cookie: String(data.cookie), org: String(data.org || ""), source: "app" };
  if (data?.main === true) return { cookie: Deno.env.get("UBER_COOKIE") || null, org: String(data.org || ""), source: "secret" };
  return { cookie: null, org: "", source: "none" };
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

// Adressen kurz zwischenspeichern, damit nicht jede Aktualisierung neu nachschlägt
const addrCache = new Map<string, { a: string; t: number }>();
async function getAddress(lat: number, lon: number): Promise<string> {
  const k = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const hit = addrCache.get(k);
  if (hit && Date.now() - hit.t < 30 * 60 * 1000) return hit.a;
  const a = await lookupAddress(lat, lon);
  if (addrCache.size > 500) addrCache.clear();
  addrCache.set(k, { a, t: Date.now() });
  return a;
}
async function lookupAddress(lat: number, lon: number): Promise<string> {
  // 1. Oncelik: ArcGIS (Hizli ve sokak/kapi no cok dogru)
  try {
    const res = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&location=${lon},${lat}&langCode=DE`
    );
    if (res.ok) {
      const data = await res.json();
      const a = data?.address;
      if (a) {
        const street = a.Address || a.ShortLabel || "";
        const postal = a.Postal || "";
        const city = a.City || a.Subregion || "";
        const line2 = `${postal} ${city}`.trim();
        if (street && line2) return `${street}, ${line2}`;
        if (a.Match_addr) return a.Match_addr;
      }
    }
  } catch {
    // Yedege gec
  }

  // 2. Yedek: Photon (Komoot / OSM)
  try {
    const res = await fetch(
      `https://photon.komoot.io/reverse?lon=${lon}&lat=${lat}&lang=de`
    );
    if (res.ok) {
      const data = await res.json();
      const p = data?.features?.[0]?.properties;
      if (p) {
        const street = `${p.street || p.name || ""} ${p.housenumber || ""}`.trim();
        const line2 = `${p.postcode || ""} ${p.city || ""}`.trim();
        if (street && line2) return `${street}, ${line2}`;
        if (street) return street;
      }
    }
  } catch {
    // Koordinata don
  }

  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

// Isim karsilastirma: Turkce harfler sadelesir, buyuk/kucuk harf ve ad sirasi onemsiz
const fold = (s: unknown) => String(s ?? "")
  .replace(/[ıİ]/g, "i").replace(/[şŞ]/g, "s").replace(/[ğĞ]/g, "g")
  .replace(/[üÜ]/g, "u").replace(/[öÖ]/g, "o").replace(/[çÇ]/g, "c")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z]+/g, " ").trim();
const tokens = (s: unknown) => fold(s).split(" ").filter((t) => t.length > 1);
function nameMatches(local: string, uber: string) {
  const L = tokens(local), U = tokens(uber);
  if (!L.length || !U.length) return false;
  const common = L.filter((t) => U.includes(t)).length;
  const need = Math.min(2, L.length);
  return common >= need && (common === L.length || U.every((t) => L.includes(t)));
}

// Hat Uber selbst eine Adresse mitgeschickt? (genauer als Nachschlagen über Koordinaten)
function uberText(w: any): string | null {
  const hits: [number, string][] = [];
  const walk = (o: any, depth: number) => {
    if (!o || typeof o !== "object" || depth > 3) return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && v.trim().length > 3 && /[A-Za-zÄÖÜäöüß]/.test(v) && !/^[A-Z_]+$/.test(v)) {
        const prio = /formatted.?address|full.?address/i.test(k) ? 0 : /address/i.test(k) ? 1 : /title|label|description/i.test(k) ? 2 : -1;
        if (prio >= 0) hits.push([prio, v.trim()]);
      } else if (typeof v === "object") walk(v, depth + 1);
    }
  };
  walk(w, 0);
  hits.sort((a, b) => a[0] - b[0]);
  return hits[0]?.[1] || null;
}
// Feldnamen (ohne Inhalte) einmal ins Protokoll schreiben, damit man sieht, was Uber liefert
let shapeLogged = false;
function logShape(w: any) {
  if (shapeLogged || !w) return;
  const shape = (o: any, d = 0): any => o && typeof o === "object" && d < 3
    ? Object.fromEntries(Object.keys(o).map((k) => [k, typeof o[k] === "object" ? shape(o[k], d + 1) : typeof o[k]])) : typeof o;
  console.log("uber_waypoint_fields", JSON.stringify(shape(w)));
  shapeLogged = true;
}
async function place(w: any) {
  if (!w) return { address: null, approx: false };
  logShape(w);
  const t = uberText(w);
  if (t) return { address: t, approx: false };
  return { address: await getAddress(w.latitude, w.longitude), approx: true };
}

const reply = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    let reqBody: any = {};
    try { reqBody = await req.json(); } catch { /* leer */ }
    const who = await caller(req, reqBody);
    if (!who) return reply({ status: "error", error: "unauthorized" }, 401);
    // Fahrer sehen nur ihre eigene Fahrt (Name kommt aus der Datenbank, nicht vom Handy)
    const filterDriverName = who.kind === "driver" ? who.name : String(reqBody?.driverName || "").trim();
    const filterDriverId = who.kind === "full" ? String(reqBody?.driverId || "") : "";

    // Chef prüft eine neue Verbindung, bevor sie gespeichert wird (mode "test"): nur diese Angaben verwenden, nichts speichern
    const { cookie: uberCookie, org, source } = who.kind === "full" && reqBody?.mode === "test"
      ? { cookie: String(reqBody.cookie || "").trim().replace(/^cookie\s*:\s*/i, "").replace(/[\r\n]+/g, ""), org: String(reqBody.org || ""), source: "test" }
      : await getAccess(who.firm);
    if (source === "none") return reply({ status: "error", error: "not_configured" });
    if (!uberCookie) return reply({ status: "error", error: "uber_auth", message: "Kein Uber-Cookie gespeichert" });

    const response = await fetch(
      "https://fleethub.uber.com/api/GetDriverLiveLocation?localeCode=de-DE",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cookie": uberCookie,
          "x-csrf-token": "x",
          "Origin": "https://fleethub.uber.com",
          "Referer": `https://fleethub.uber.com/orgs/${org}/home`,
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({
          orgId: { uuid: { value: org } },
          driverIds: [],
          responseSelector: {
            includeStats: true,
          },
          searchFields: [],
          searchText: "",
        }),
      }
    );

    // Uber'in cevabini kontrol et: cookie gecersizse ya da hata varsa uygulamaya bildir
    const text = await response.text();
    let raw: any = null;
    try { raw = JSON.parse(text); } catch { /* HTML = genelde giris sayfasi */ }
    const authFail = response.status === 401 || response.status === 403 ||
      (!raw && /login|sign in|anmelden|auth/i.test(text));
    if (!response.ok || !raw || !raw.data || raw.error || raw.status === "failure") {
      console.error("uber", response.status, text.slice(0, 300));
      return reply({ status: "error", error: authFail || !raw ? "uber_auth" : "uber_api", http: response.status, source });
    }
    const locations = Array.isArray(raw.data.driverLocations) ? raw.data.driverLocations : [];
    // Uber liefert alle Fahrer der Flotte, auch offline -> nur wirklich online zählen
    const isOnline = (d: any) => d?.driverStatus === "MONITORING_SUPPLY_STATUS_ONLINE" ||
      (!!d?.supplyActivityState && d.supplyActivityState !== "SUPPLY_ACTIVITY_STATE_OFFLINE");

    // Chef-Ansicht: alle Uber-Fahrer, die gerade online sind, mit Status (Ziel nur bei laufender Fahrt)
    if (who.kind === "full" && reqBody?.mode === "live") {
      const drivers = await Promise.all(locations.map(async (d: any) => {
        const wps = d?.waypointsLocation || [];
        const dropoff = wps.find((w: any) => w.checkpointType === "CHECKPOINT_TYPE_DROPOFF");
        const pickup = wps.find((w: any) => w.checkpointType === "CHECKPOINT_TYPE_PICKUP");
        return {
          driverId: d?.driverId?.value || "",
          name: `${d?.driverMetadata?.name?.firstName || ""} ${d?.driverMetadata?.name?.lastName || ""}`.trim(),
          plate: d?.vehicleMetadata?.licensePlate?.number || "",
          activity: d?.supplyActivityState || "",
          status: d?.driverStatus || "",
          online: isOnline(d),
          trip: wps.length > 0,
          to: (await place(dropoff)).address,
          from: (await place(pickup)).address,
        };
      }));
      return reply({ status: "success", source, at: new Date().toISOString(), drivers });
    }

    const activeTrips = [];

    for (const d of locations) {
      const driverId = d?.driverId?.value || "";
      const firstName = d?.driverMetadata?.name?.firstName || "";
      const lastName = d?.driverMetadata?.name?.lastName || "";
      const fullName = `${firstName} ${lastName}`.trim();

      if (filterDriverId && driverId !== filterDriverId) continue;
      if (filterDriverName && !nameMatches(filterDriverName, fullName)) continue;

      const waypoints = d?.waypointsLocation || [];
      if (waypoints.length === 0) continue;

      const pickup = waypoints.find((w: any) => w.checkpointType === "CHECKPOINT_TYPE_PICKUP");
      const dropoff = waypoints.find((w: any) => w.checkpointType === "CHECKPOINT_TYPE_DROPOFF");

      const [pk, dr] = await Promise.all([place(pickup), place(dropoff)]);

      activeTrips.push({
        driverId,
        driverName: fullName,
        plate: d?.vehicleMetadata?.licensePlate?.number || "",
        status: d?.supplyActivityState || d?.driverStatus || "",
        pickup: pickup
          ? {
              address: pk.address,
              approx: pk.approx,
              lat: pickup.latitude,
              lon: pickup.longitude,
              distanceKm: pickup.routedDistanceMeters?.value
                ? Number((pickup.routedDistanceMeters.value / 1000).toFixed(1))
                : null,
            }
          : null,
        dropoff: dropoff
          ? {
              address: dr.address,
              approx: dr.approx,
              lat: dropoff.latitude,
              lon: dropoff.longitude,
              distanceKm: dropoff.routedDistanceMeters?.value
                ? Number((dropoff.routedDistanceMeters.value / 1000).toFixed(1))
                : null,
            }
          : null,
      });
    }

    return new Response(
      JSON.stringify({
        status: "success",
        source,
        online: locations.filter(isOnline).length,
        total: locations.length,
        activeCount: activeTrips.length,
        trips: activeTrips,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("uber-ziel", err);
    return reply({ status: "error", error: "server", message: (err as Error)?.message || String(err) });
  }
});
