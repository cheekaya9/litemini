// Edge Function: rep-track
// Background location upload for reps. The Android app holds a random per-device token (only its SHA-256 is stored).
//  - register (needs the rep's login JWT): creates a device token, revoking the rep's older ones
//  - revoke   (login JWT or device token): disables the token(s)  [logout]
//  - upload   (device token): inserts a batch of GPS points into rep_locations
//  - notifications (device token): the rep's shipment notifications newer than `after` (or the latest id with init=true)
//  - call_numbers (device token): last-10-digit phone numbers of the rep's current shipments (the phone only uploads calls to these)
//  - calls (device token): uploads the rep's calls with shipment customers; matched to a shipment and stored in call_logs
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
}


const d10 = (x: unknown) => { const d = String(x ?? "").replace(/\D/g, ""); return d.length > 10 ? d.slice(-10) : d; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const action = String(body.action ?? "");

  // ---- who is calling: login JWT (register/revoke) ----
  async function jwtRep() {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return null;
    const { data, error } = await admin.auth.getUser(jwt);
    if (error || !data?.user) return null;
    const { data: me } = await admin.from("profiles").select("id, username, role, approved").eq("id", data.user.id).maybeSingle();
    return me ?? null;
  }

  if (action === "register") {
    const me = await jwtRep();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "forbidden" }, 403);
    await admin.from("rep_devices").update({ revoked: true }).eq("rep_id", me.id).eq("revoked", false);
    const token = newToken();
    const { error } = await admin.from("rep_devices").insert({ rep_id: me.id, token_hash: await sha256(token) });
    if (error) return json({ error: "failed" }, 500);
    return json({ token });
  }

  if (action === "revoke") {
    const devToken = String(body.token ?? "");
    if (devToken) {
      await admin.from("rep_devices").update({ revoked: true }).eq("token_hash", await sha256(devToken));
      return json({ ok: true });
    }
    const me = await jwtRep();
    if (!me) return json({ error: "forbidden" }, 401);
    await admin.from("rep_devices").update({ revoked: true }).eq("rep_id", me.id).eq("revoked", false);
    return json({ ok: true });
  }

  if (action === "upload") {
    const devToken = String(body.token ?? "");
    if (devToken.length < 32) return json({ error: "unauthorized" }, 401);
    const { data: dev } = await admin.from("rep_devices").select("id, rep_id, revoked").eq("token_hash", await sha256(devToken)).maybeSingle();
    if (!dev || dev.revoked) return json({ error: "unauthorized" }, 401);
    const { data: me } = await admin.from("profiles").select("id, username, role, approved, gps_enabled").eq("id", dev.rep_id).maybeSingle();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "unauthorized" }, 403);
    // GPS مُوقَف من المدير: لا نحفظ أي نقاط ونُعلم التطبيق
    if (me.gps_enabled === false) return json({ ok: true, saved: 0, gps: false });

    const pts = Array.isArray(body.points) ? (body.points as Record<string, unknown>[]).slice(0, 100) : [];
    const now = Date.now();
    const rows: Record<string, unknown>[] = [];
    for (const p of pts) {
      const lat = Number(p.lat), lng = Number(p.lng), t = Number(p.t);
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
      if (!isFinite(t) || t > now + 5 * 60000 || t < now - 24 * 3600000) continue;
      const b = Number(p.b);
      rows.push({
        rep_id: me.id,
        rep_name: me.username,
        lat, lng,
        status: "active",
        battery_level: isFinite(b) && b >= 0 && b <= 100 ? b : null,
        timestamp: new Date(t).toISOString(),
      });
    }
    if (rows.length) {
      const { error } = await admin.from("rep_locations").insert(rows);
      if (error) return json({ error: "failed" }, 500);
    }
    await admin.from("rep_devices").update({ last_seen: new Date().toISOString() }).eq("id", dev.id);
    return json({ ok: true, saved: rows.length, gps: true });
  }

  if (action === "notifications") {
    const devToken = String(body.token ?? "");
    if (devToken.length < 32) return json({ error: "unauthorized" }, 401);
    const { data: dev } = await admin.from("rep_devices").select("id, rep_id, revoked").eq("token_hash", await sha256(devToken)).maybeSingle();
    if (!dev || dev.revoked) return json({ error: "unauthorized" }, 401);
    const { data: me } = await admin.from("profiles").select("id, username, role, approved, gps_enabled").eq("id", dev.rep_id).maybeSingle();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "unauthorized" }, 403);
    await admin.from("rep_devices").update({ last_seen: new Date().toISOString() }).eq("id", dev.id);
    // آخر ظهور للمندوب (يظهر للمدير فقط) حتى لو كانت الشاشة مغلقة
    const gst = String(body.gps_state ?? "");
    await admin.from("user_presence").upsert({ user_id: me.id, last_seen: new Date().toISOString(), ...(["on", "off", "noperm"].includes(gst) ? { gps_state: gst } : {}) });
    if (body.init === true) {
      const { data: m } = await admin.from("rep_notifications").select("id").eq("rep_name", me.username).order("id", { ascending: false }).limit(1);
      return json({ max: (m && m[0] && m[0].id) || 0, gps: me.gps_enabled !== false });
    }
    const after = Number(body.after);
    const { data: rows, error } = await admin.from("rep_notifications")
      .select("id, kind, daily, invoice_code, title, body")
      .eq("rep_name", me.username).gt("id", isFinite(after) ? after : 0)
      .order("id", { ascending: true }).limit(200);
    if (error) return json({ error: "failed" }, 500);
    return json({ rows: rows ?? [], gps: me.gps_enabled !== false });
  }

  if (action === "call_numbers" || action === "calls") {
    const devToken = String(body.token ?? "");
    if (devToken.length < 32) return json({ error: "unauthorized" }, 401);
    const { data: dev } = await admin.from("rep_devices").select("id, rep_id, revoked").eq("token_hash", await sha256(devToken)).maybeSingle();
    if (!dev || dev.revoked) return json({ error: "unauthorized" }, 401);
    const { data: me } = await admin.from("profiles").select("id, username, role, approved").eq("id", dev.rep_id).maybeSingle();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "unauthorized" }, 403);
    await admin.from("rep_devices").update({ last_seen: new Date().toISOString() }).eq("id", dev.id);

    // the rep's shipments of the last 60 days (not archived): phone -> latest shipment
    const since = new Date(Date.now() - 60 * 86400000).toISOString();
    const { data: invs, error: ie } = await admin.from("invoices")
      .select("*")
      .eq("المندوب", me.username).gte("created_at", since).order("created_at", { ascending: false }).limit(3000);
    if (ie) return json({ error: "failed" }, 500);
    const map = new Map<string, { code: string; name: string }>();
    for (const i of (invs ?? []) as Record<string, unknown>[]) {
      if (String(i["ارشيف"] ?? "") === "true") continue;
      for (const k of ["الهاتف", "هاتف بديل"]) {
        const n = d10(i[k]);
        if (n.length >= 7 && !map.has(n)) map.set(n, { code: String(i["كود الشحنة"] ?? ""), name: String(i["اسم العميل"] ?? "") });
      }
    }
    if (action === "call_numbers") return json({ numbers: Array.from(map.keys()) });

    const TYPES = ["incoming", "outgoing", "missed", "rejected"];
    const calls = Array.isArray(body.calls) ? (body.calls as Record<string, unknown>[]).slice(0, 100) : [];
    const now = Date.now();
    const rows: Record<string, unknown>[] = [];
    for (const c of calls) {
      const n = d10(c.number), t = Number(c.t), d = Number(c.d);
      const hit = map.get(n);
      if (!hit) continue; // personal calls are never stored
      const type = String(c.type ?? "");
      if (!TYPES.includes(type)) continue;
      if (!isFinite(t) || t > now + 5 * 60000 || t < now - 30 * 86400000) continue;
      rows.push({
        rep_name: me.username, number: String(c.number ?? "").replace(/[^0-9+]/g, "").slice(0, 30), customer_name: hit.name || null, shipment_code: hit.code || null,
        call_type: type, call_time: new Date(t).toISOString(), duration_sec: isFinite(d) && d >= 0 ? Math.min(Math.round(d), 86400) : 0,
      });
    }
    if (rows.length) {
      const { error } = await admin.from("call_logs").upsert(rows, { onConflict: "rep_name,number,call_time", ignoreDuplicates: true });
      if (error) return json({ error: "failed" }, 500);
    }
    return json({ ok: true, saved: rows.length });
  }

  return json({ error: "unknown action" }, 400);
});
