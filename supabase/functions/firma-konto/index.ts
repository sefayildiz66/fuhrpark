// Fuhrpark Pro – Chef-Konto über Einladungslink anlegen bzw. Passwort neu setzen
// Der Link ist einmalig und 14 Tage gültig (nur der Hash liegt in der Datenbank).
// Passwort neu setzen geht nur für ein Konto, das schon Chef genau dieser Firma ist.
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const p = await req.json().catch(() => ({}));
    const token = String(p.token || ""), email = String(p.email || "").trim().toLowerCase(), password = String(p.password || "");
    const { data: info, error } = await admin.rpc("firm_invite_info", { p_token: token, p_email: email || null });
    if (error) throw error;
    if (!info) return json({ error: "invite" });
    if (p.action === "info") return json({ name: info.name });

    if (!/^\S+@\S+\.\S+$/.test(email)) return json({ error: "email" });
    if (password.length < 8) return json({ error: "password" });

    if (info.user_id) {
      if (info.user_firm !== info.firm) return json({ error: "email_taken" });
      const { data: ok, error: e1 } = await admin.rpc("firm_invite_use", { p_token: token, p_user: info.user_id });
      if (e1) throw e1;
      if (!ok) return json({ error: "invite" });
      const { error: e2 } = await admin.auth.admin.updateUserById(info.user_id, { password });
      if (e2) return json({ error: "auth", message: e2.message });
      return json({ ok: true, reset: true });
    }
    const { data: u, error: e3 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (e3 || !u?.user) return json({ error: "auth", message: e3?.message });
    const { data: ok, error: e4 } = await admin.rpc("firm_invite_use", { p_token: token, p_user: u.user.id });
    if (e4 || !ok) {
      await admin.auth.admin.deleteUser(u.user.id);
      if (e4) throw e4;
      return json({ error: "invite" });
    }
    return json({ ok: true });
  } catch (e) {
    console.error("firma-konto", (e as Error)?.message || e);
    return json({ error: "server" });
  }
});
